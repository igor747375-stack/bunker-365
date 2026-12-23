import { z } from "zod";
import { eq } from "drizzle-orm";
import { createRouter, publicQuery } from "../middleware";
import { getDb } from "../queries/connection";
import { rooms, players } from "../../db/schema";
import type { ModuleId, PlayerAnim, RoomSnapshot, PlayerSnapshot } from "../../contracts/types";

const MODULES: ModuleId[] = ["pit", "concrete", "roof", "door", "generator", "supplies"];
const FINAL_DAY = 365;
export const PIT_DEPTH_REQUIRED = 3.0;

/** Базовые цены — инфляция до ×3 к концу года */
const BASE_COSTS: Record<ModuleId, number> = {
  pit: 0,
  concrete: 900,
  roof: 1700,
  door: 2800,
  generator: 4500,
  supplies: 2200,
};

export function inflation(day: number): number {
  return 1 + (Math.min(Math.max(day, 1), FINAL_DAY) / FINAL_DAY) * 2;
}

export function moduleCost(m: ModuleId, day: number): number {
  return Math.ceil(BASE_COSTS[m] * inflation(day));
}

function genCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function parseModules(json: string): ModuleId[] {
  try {
    return JSON.parse(json) as ModuleId[];
  } catch {
    return [];
  }
}

function toRoomSnapshot(r: typeof rooms.$inferSelect): RoomSnapshot {
  return {
    code: r.code,
    day: r.day,
    money: r.money,
    pitDepth: r.pitDepth,
    modules: parseModules(r.modules),
    supplies: r.supplies,
    status: r.status as RoomSnapshot["status"],
  };
}

function toPlayerSnapshot(p: typeof players.$inferSelect): PlayerSnapshot {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    x: p.x,
    y: p.y,
    z: p.z,
    ry: p.ry,
    anim: p.anim as PlayerAnim,
    digs: p.digs,
    earned: p.earned,
  };
}

export const roomRouter = createRouter({
  create: publicQuery
    .input(z.object({ name: z.string().min(1).max(32) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const code = genCode();
      const color = "#ff8833";
      const room = (
        await db.insert(rooms).values({ code, money: 120 }).$returningId()
      )[0];
      const player = (
        await db.insert(players).values({ roomId: room.id, name: input.name, color }).$returningId()
      )[0];
      const fullRoom = (await db.select().from(rooms).where(eq(rooms.id, room.id)))[0];
      return { room: toRoomSnapshot(fullRoom), playerId: player.id };
    }),

  join: publicQuery
    .input(z.object({ code: z.string().min(4).max(8), name: z.string().min(1).max(32) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const code = input.code.toUpperCase().trim();
      const room = (await db.select().from(rooms).where(eq(rooms.code, code)))[0];
      if (!room) throw new Error("ROOM_NOT_FOUND");
      if (room.status !== "playing") throw new Error("ROOM_FINISHED");
      const count = (
        await db.select().from(players).where(eq(players.roomId, room.id))
      ).length;
      if (count >= 2) throw new Error("ROOM_FULL");
      const color = "#33aaff";
      const player = (
        await db.insert(players).values({ roomId: room.id, name: input.name, color }).$returningId()
      )[0];
      return { room: toRoomSnapshot(room), playerId: player.id };
    }),

  get: publicQuery.input(z.object({ code: z.string() })).query(async ({ input }) => {
    const db = getDb();
    const room = (
      await db.select().from(rooms).where(eq(rooms.code, input.code.toUpperCase().trim()))
    )[0];
    if (!room) throw new Error("ROOM_NOT_FOUND");
    const playersInRoom = await db.select().from(players).where(eq(players.roomId, room.id));
    return {
      room: toRoomSnapshot(room),
      players: playersInRoom.map(toPlayerSnapshot),
    };
  }),

  updatePlayer: publicQuery
    .input(
      z.object({
        playerId: z.number().int(),
        x: z.number(),
        y: z.number(),
        z: z.number(),
        ry: z.number(),
        anim: z.enum(["idle", "walk", "dig", "work"]),
        digs: z.number().int().min(0),
        earned: z.number().int().min(0),
      })
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(players)
        .set({
          x: input.x,
          y: input.y,
          z: input.z,
          ry: input.ry,
          anim: input.anim,
          digs: input.digs,
          earned: input.earned,
          updatedAt: new Date(),
        })
        .where(eq(players.id, input.playerId));
      return { ok: true };
    }),

  earn: publicQuery
    .input(z.object({ playerId: z.number().int(), amount: z.number().int().min(1).max(200) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const me = (await db.select().from(players).where(eq(players.id, input.playerId)))[0];
      if (!me) throw new Error("PLAYER_NOT_FOUND");
      const room = (await db.select().from(rooms).where(eq(rooms.id, me.roomId)))[0];
      if (!room || room.status !== "playing") throw new Error("ROOM_CLOSED");
      await db
        .update(rooms)
        .set({ money: room.money + input.amount })
        .where(eq(rooms.id, room.id));
      await db
        .update(players)
        .set({ earned: me.earned + input.amount })
        .where(eq(players.id, me.id));
      const fresh = (await db.select().from(rooms).where(eq(rooms.id, room.id)))[0];
      return { money: fresh.money };
    }),

  /** Один удар лопатой: meters — сколько метров грунта снято (клиент считает от выносливости) */
  dig: publicQuery
    .input(z.object({ playerId: z.number().int(), meters: z.number().min(0.02).max(0.15) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const me = (await db.select().from(players).where(eq(players.id, input.playerId)))[0];
      if (!me) throw new Error("PLAYER_NOT_FOUND");
      const room = (await db.select().from(rooms).where(eq(rooms.id, me.roomId)))[0];
      if (!room || room.status !== "playing") throw new Error("ROOM_CLOSED");
      const modules = parseModules(room.modules);
      if (modules.includes("pit")) return { pitDepth: PIT_DEPTH_REQUIRED, pitReady: true };
      const pitDepth = Math.min(PIT_DEPTH_REQUIRED, room.pitDepth + input.meters);
      const pitReady = pitDepth >= PIT_DEPTH_REQUIRED;
      if (pitReady && !modules.includes("pit")) modules.push("pit");
      await db
        .update(rooms)
        .set({ pitDepth, modules: JSON.stringify(modules) })
        .where(eq(rooms.id, room.id));
      return { pitDepth, pitReady };
    }),

  /** Покупка модуля с учётом инфляции текущего дня */
  buyModule: publicQuery
    .input(z.object({ playerId: z.number().int(), module: z.enum(MODULES as [ModuleId, ...ModuleId[]]) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const me = (await db.select().from(players).where(eq(players.id, input.playerId)))[0];
      if (!me) throw new Error("PLAYER_NOT_FOUND");
      const room = (await db.select().from(rooms).where(eq(rooms.id, me.roomId)))[0];
      if (!room || room.status !== "playing") throw new Error("ROOM_CLOSED");
      const modules = parseModules(room.modules);
      if (modules.includes(input.module)) throw new Error("ALREADY_BUILT");
      const idx = MODULES.indexOf(input.module);
      for (let i = 0; i < idx; i++) {
        if (!modules.includes(MODULES[i])) throw new Error("NOT_READY");
      }
      const cost = moduleCost(input.module, room.day);
      if (room.money < cost) throw new Error("NO_MONEY");
      modules.push(input.module);
      const supplies = input.module === "supplies" ? room.supplies + 10 : room.supplies;
      await db
        .update(rooms)
        .set({ money: room.money - cost, modules: JSON.stringify(modules), supplies })
        .where(eq(rooms.id, room.id));
      return { money: room.money - cost, modules };
    }),

  /** Покупка товара (еда/вода/лопата): списание с общей кассы по ценам текущего дня */
  buyItem: publicQuery
    .input(
      z.object({
        playerId: z.number().int(),
        item: z.enum(["shovel", "bread", "stew", "water"]),
      })
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const me = (await db.select().from(players).where(eq(players.id, input.playerId)))[0];
      if (!me) throw new Error("PLAYER_NOT_FOUND");
      const room = (await db.select().from(rooms).where(eq(rooms.id, me.roomId)))[0];
      if (!room || room.status !== "playing") throw new Error("ROOM_CLOSED");
      const infl = inflation(room.day);
      const price = (base: number) => Math.max(1, Math.ceil(base * infl));
      const cost = input.item === "shovel" ? price(15) : input.item === "bread" ? price(3) : input.item === "stew" ? price(9) : price(1);
      if (room.money < cost) throw new Error("NO_MONEY");
      await db.update(rooms).set({ money: room.money - cost }).where(eq(rooms.id, room.id));
      return { money: room.money - cost, cost };
    }),

  /** Штраф (подозрительные соседи): списание с общей кассы */
  fine: publicQuery
    .input(z.object({ playerId: z.number().int(), amount: z.number().int().min(1).max(1000) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const me = (await db.select().from(players).where(eq(players.id, input.playerId)))[0];
      if (!me) throw new Error("PLAYER_NOT_FOUND");
      const room = (await db.select().from(rooms).where(eq(rooms.id, me.roomId)))[0];
      if (!room || room.status !== "playing") throw new Error("ROOM_CLOSED");
      const money = Math.max(0, room.money - input.amount);
      await db.update(rooms).set({ money }).where(eq(rooms.id, room.id));
      return { money };
    }),

  /** Цены на товары для магазина (чтобы клиенты считали одинаково) */
  prices: publicQuery.input(z.object({ code: z.string() })).query(async ({ input }) => {
    const db = getDb();
    const room = (
      await db.select().from(rooms).where(eq(rooms.code, input.code.toUpperCase().trim()))
    )[0];
    if (!room) throw new Error("ROOM_NOT_FOUND");
    const infl = inflation(room.day);
    const price = (base: number) => Math.max(1, Math.ceil(base * infl));
    return {
      day: room.day,
      inflation: infl,
      shovel: price(15),
      bread: price(3),
      stew: price(9),
      water: price(1),
      modules: {
        concrete: price(BASE_COSTS.concrete),
        roof: price(BASE_COSTS.roof),
        door: price(BASE_COSTS.door),
        generator: price(BASE_COSTS.generator),
        supplies: price(BASE_COSTS.supplies),
      },
    };
  }),

  pushDay: publicQuery
    .input(z.object({ code: z.string(), day: z.number().int().min(1).max(FINAL_DAY) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const room = (
        await db.select().from(rooms).where(eq(rooms.code, input.code.toUpperCase().trim()))
      )[0];
      if (!room) throw new Error("ROOM_NOT_FOUND");
      if (room.status !== "playing") return { day: room.day, status: room.status };
      const day = Math.max(room.day, input.day);
      if (day !== room.day) {
        await db.update(rooms).set({ day }).where(eq(rooms.id, room.id));
      }
      return { day, status: room.status };
    }),

  finish: publicQuery
    .input(z.object({ code: z.string(), survived: z.boolean() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const room = (
        await db.select().from(rooms).where(eq(rooms.code, input.code.toUpperCase().trim()))
      )[0];
      if (!room) throw new Error("ROOM_NOT_FOUND");
      if (room.status === "playing") {
        await db
          .update(rooms)
          .set({ status: input.survived ? "won" : "lost" })
          .where(eq(rooms.id, room.id));
      }
      const playersInRoom = await db.select().from(players).where(eq(players.roomId, room.id));
      return {
        status: input.survived ? "won" : "lost",
        players: playersInRoom.map(toPlayerSnapshot),
      };
    }),
});

export type RoomRouter = typeof roomRouter;
