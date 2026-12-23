import { z } from "zod";
import { eq } from "drizzle-orm";
import { createRouter, publicQuery } from "../middleware";
import { getDb } from "../queries/connection";
import { rooms, players } from "../../db/schema";
import type { ModuleId, PlayerAnim, RoomSnapshot, PlayerSnapshot } from "../../contracts/types";

const MODULES: ModuleId[] = ["pit", "concrete", "roof", "door", "generator", "supplies"];
const FINAL_DAY = 365;
const PIT_DIGS_REQUIRED = 25;

function genCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function toRoomSnapshot(r: typeof rooms.$inferSelect): RoomSnapshot {
  let modules: ModuleId[] = [];
  try {
    modules = JSON.parse(r.modules) as ModuleId[];
  } catch {
    modules = [];
  }
  return {
    code: r.code,
    day: r.day,
    money: r.money,
    digsTotal: r.digsTotal,
    modules,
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

  dig: publicQuery
    .input(z.object({ playerId: z.number().int() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const me = (await db.select().from(players).where(eq(players.id, input.playerId)))[0];
      if (!me) throw new Error("PLAYER_NOT_FOUND");
      const room = (await db.select().from(rooms).where(eq(rooms.id, me.roomId)))[0];
      if (!room || room.status !== "playing") throw new Error("ROOM_CLOSED");
      let modules: ModuleId[] = [];
      try {
        modules = JSON.parse(room.modules) as ModuleId[];
      } catch {
        modules = [];
      }
      if (modules.includes("pit")) return { digsTotal: room.digsTotal, pitReady: true };
      const digsTotal = room.digsTotal + 1;
      const pitReady = digsTotal >= PIT_DIGS_REQUIRED;
      if (pitReady && !modules.includes("pit")) modules.push("pit");
      await db
        .update(rooms)
        .set({ digsTotal, modules: JSON.stringify(modules) })
        .where(eq(rooms.id, room.id));
      return { digsTotal, pitReady };
    }),

  buyModule: publicQuery
    .input(z.object({ playerId: z.number().int(), module: z.enum(MODULES as [ModuleId, ...ModuleId[]]) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const me = (await db.select().from(players).where(eq(players.id, input.playerId)))[0];
      if (!me) throw new Error("PLAYER_NOT_FOUND");
      const room = (await db.select().from(rooms).where(eq(rooms.id, me.roomId)))[0];
      if (!room || room.status !== "playing") throw new Error("ROOM_CLOSED");
      let modules: ModuleId[] = [];
      try {
        modules = JSON.parse(room.modules) as ModuleId[];
      } catch {
        modules = [];
      }
      if (modules.includes(input.module)) throw new Error("ALREADY_BUILT");
      const idx = MODULES.indexOf(input.module);
      for (let i = 0; i < idx; i++) {
        if (!modules.includes(MODULES[i])) throw new Error("NOT_READY");
      }
      const costs: Record<ModuleId, number> = {
        pit: 0,
        concrete: 800,
        roof: 1500,
        door: 2500,
        generator: 4000,
        supplies: 2000,
      };
      const cost = costs[input.module];
      if (room.money < cost) throw new Error("NO_MONEY");
      modules.push(input.module);
      const supplies = input.module === "supplies" ? room.supplies + 10 : room.supplies;
      await db
        .update(rooms)
        .set({ money: room.money - cost, modules: JSON.stringify(modules), supplies })
        .where(eq(rooms.id, room.id));
      return { money: room.money - cost, modules };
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
