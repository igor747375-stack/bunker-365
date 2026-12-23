/**
 * net.ts — сетевой слой кооператива.
 * Онлайн: tRPC-клиент к серверу платформы (комнаты по коду, общая касса, синхронизация позиций).
 * Офлайн: если сервер недоступен — игра работает в одиночном режиме на локальном состоянии.
 */

import { createTRPCClient, httpBatchLink, TRPCClientError } from "@trpc/client";
import superjson from "superjson";
import type { CreateTRPCReact } from "@trpc/react-query";
import { trpc } from "@/providers/trpc";
import type { ModuleId, RoomSnapshot, PlayerSnapshot } from "@contracts/types";
import { GAME } from "./config";

type AppRouter = typeof trpc extends CreateTRPCReact<infer R, any> ? R : never;

export const backend = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      fetch: (input, init) => globalThis.fetch(input, { ...(init ?? {}), credentials: "include" }),
    }),
  ],
});

export interface NetResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

async function wrap<T>(p: Promise<T>): Promise<NetResult<T>> {
  try {
    return { ok: true, data: await p };
  } catch (e) {
    const msg = e instanceof TRPCClientError ? e.message : "NETWORK";
    return { ok: false, error: msg };
  }
}

/** Локальное состояние комнаты для офлайн-режима */
interface LocalRoom {
  code: string;
  day: number;
  money: number;
  digsTotal: number;
  modules: ModuleId[];
  playerId: number;
  nextPid: number;
}

/**
 * NetSession — единая точка доступа к состоянию комнаты.
 * online=true — читает/пишет через сервер; online=false — локальная копия (одиночная игра).
 */
export class NetSession {
  online = false;
  code = "";
  playerId = 0;
  playerName = "Игрок";
  private local: LocalRoom | null = null;
  /** локальная копия состояния (заполняется и из сети, и офлайн) */
  room: RoomSnapshot = {
    code: "",
    day: 1,
    money: GAME.START_MONEY,
    digsTotal: 0,
    modules: [],
    supplies: 0,
    status: "playing",
  };
  /** друзья в комнате (без себя) */
  others: PlayerSnapshot[] = [];

  async create(name: string): Promise<NetResult<RoomSnapshot>> {
    const r = await wrap(backend.room.create.mutate({ name }));
    if (!r.ok || !r.data) {
      // сервер недоступен — создаём офлайн-комнату
      this.online = false;
      this.local = {
        code: "LOCAL",
        day: 1,
        money: GAME.START_MONEY,
        digsTotal: 0,
        modules: [],
        playerId: 1,
        nextPid: 2,
      };
      this.code = "LOCAL";
      this.playerId = 1;
      this.playerName = name;
      this.pullLocal();
      return { ok: true, data: this.room };
    }
    this.online = true;
    this.code = r.data.room.code;
    this.playerId = r.data.playerId;
    this.playerName = name;
    this.room = r.data.room;
    return { ok: true, data: this.room };
  }

  async join(code: string, name: string): Promise<NetResult<RoomSnapshot>> {
    const r = await wrap(backend.room.join.mutate({ code, name }));
    if (!r.ok || !r.data) return { ok: false, error: r.error ?? "JOIN_FAILED" };
    this.online = true;
    this.code = r.data.room.code;
    this.playerId = r.data.playerId;
    this.playerName = name;
    this.room = r.data.room;
    return { ok: true, data: this.room };
  }

  /** Опрос состояния комнаты и списка игроков */
  async poll(): Promise<void> {
    if (!this.online) return;
    const r = await wrap(backend.room.get.query({ code: this.code }));
    if (!r.ok || !r.data) return;
    this.room = r.data.room;
    this.others = r.data.players.filter((p) => p.id !== this.playerId);
  }

  async pushPlayer(x: number, y: number, z: number, ry: number, anim: string, digs: number, earned: number): Promise<void> {
    if (!this.online) return;
    await wrap(
      backend.room.updatePlayer.mutate({ playerId: this.playerId, x, y, z, ry, anim: anim as never, digs, earned })
    );
  }

  async earn(amount: number): Promise<number | null> {
    if (!this.online) {
      if (!this.local) return null;
      this.local.money += amount;
      this.pullLocal();
      return this.room.money;
    }
    const r = await wrap(backend.room.earn.mutate({ playerId: this.playerId, amount }));
    if (!r.ok || r.data === undefined) return null;
    this.room.money = r.data.money;
    return r.data.money;
  }

  async dig(): Promise<{ digsTotal: number; pitReady: boolean } | null> {
    if (!this.online) {
      if (!this.local) return null;
      if (!this.local.modules.includes("pit")) {
        this.local.digsTotal++;
        if (this.local.digsTotal >= GAME.PIT_DIGS) this.local.modules.push("pit");
      }
      this.pullLocal();
      return { digsTotal: this.local.digsTotal, pitReady: this.local.modules.includes("pit") };
    }
    const r = await wrap(backend.room.dig.mutate({ playerId: this.playerId }));
    if (!r.ok || !r.data) return null;
    await this.poll();
    return r.data;
  }

  async buyModule(m: ModuleId): Promise<string | null> {
    // возвращает null при успехе, строку ошибки при неудаче
    if (!this.online) {
      if (!this.local) return "OFFLINE";
      const cost = GAME.COSTS[m] ?? 0;
      if (this.local.modules.includes(m)) return "ALREADY_BUILT";
      const order: ModuleId[] = ["pit", "concrete", "roof", "door", "generator", "supplies"];
      for (let i = 0; i < order.indexOf(m); i++) {
        if (!this.local.modules.includes(order[i])) return "NOT_READY";
      }
      if (this.local.money < cost) return "NO_MONEY";
      this.local.money -= cost;
      this.local.modules.push(m);
      this.pullLocal();
      return null;
    }
    const r = await wrap(backend.room.buyModule.mutate({ playerId: this.playerId, module: m }));
    if (!r.ok) return r.error ?? "ERROR";
    await this.poll();
    return null;
  }

  async pushDay(day: number): Promise<void> {
    if (!this.online) {
      if (this.local) {
        this.local.day = Math.max(this.local.day, day);
        this.pullLocal();
      }
      return;
    }
    const r = await wrap(backend.room.pushDay.mutate({ code: this.code, day }));
    if (r.ok && r.data) this.room.day = r.data.day;
  }

  async finish(survived: boolean): Promise<PlayerSnapshot[]> {
    if (!this.online) return [];
    const r = await wrap(backend.room.finish.mutate({ code: this.code, survived }));
    return r.ok && r.data ? r.data.players : [];
  }

  private pullLocal(): void {
    if (!this.local) return;
    this.room = {
      code: this.local.code,
      day: this.local.day,
      money: this.local.money,
      digsTotal: this.local.digsTotal,
      modules: [...this.local.modules],
      supplies: 0,
      status: "playing",
    };
  }
}

export const net = new NetSession();
