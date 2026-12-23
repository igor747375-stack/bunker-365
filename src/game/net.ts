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
import { GAME, inflation } from "./config";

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

/** Цены на текущий день (кэшируются из сети; офлайн — считаем локально) */
export interface PriceList {
  shovel: number;
  bread: number;
  stew: number;
  water: number;
  modules: Record<string, number>;
  inflation: number;
}

function localPrices(day: number): PriceList {
  const price = (base: number) => Math.max(1, Math.ceil(base * inflation(day)));
  return {
    shovel: price(GAME.SHOVEL_COST),
    bread: price(GAME.FOOD.bread.cost),
    stew: price(GAME.FOOD.stew.cost),
    water: price(GAME.FOOD.water.cost),
    modules: {
      concrete: price(GAME.COSTS.concrete),
      roof: price(GAME.COSTS.roof),
      door: price(GAME.COSTS.door),
      generator: price(GAME.COSTS.generator),
      supplies: price(GAME.COSTS.supplies),
    },
    inflation: inflation(day),
  };
}

interface LocalRoom {
  code: string;
  day: number;
  money: number;
  pitDepth: number;
  modules: ModuleId[];
  playerId: number;
}

export class NetSession {
  online = false;
  code = "";
  playerId = 0;
  playerName = "Игрок";
  private local: LocalRoom | null = null;
  prices: PriceList = localPrices(1);
  room: RoomSnapshot = {
    code: "",
    day: 1,
    money: GAME.START_MONEY,
    pitDepth: 0,
    modules: [],
    supplies: 0,
    status: "playing",
  };
  others: PlayerSnapshot[] = [];

  async create(name: string): Promise<NetResult<RoomSnapshot>> {
    const r = await wrap(backend.room.create.mutate({ name }));
    if (!r.ok || !r.data) {
      this.online = false;
      this.local = {
        code: "LOCAL",
        day: 1,
        money: GAME.START_MONEY,
        pitDepth: 0,
        modules: [],
        playerId: 1,
      };
      this.code = "LOCAL";
      this.playerId = 1;
      this.playerName = name;
      this.prices = localPrices(1);
      this.pullLocal();
      return { ok: true, data: this.room };
    }
    this.online = true;
    this.code = r.data.room.code;
    this.playerId = r.data.playerId;
    this.playerName = name;
    this.room = r.data.room;
    void this.refreshPrices();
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
    void this.refreshPrices();
    return { ok: true, data: this.room };
  }

  async poll(): Promise<void> {
    if (!this.online) return;
    const r = await wrap(backend.room.get.query({ code: this.code }));
    if (!r.ok || !r.data) return;
    const prevDay = this.room.day;
    this.room = r.data.room;
    this.others = r.data.players.filter((p) => p.id !== this.playerId);
    if (this.room.day !== prevDay) this.refreshPrices();
  }

  async refreshPrices(): Promise<void> {
    if (!this.online) {
      this.prices = localPrices(this.room.day);
      return;
    }
    const r = await wrap(backend.room.prices.query({ code: this.code }));
    if (r.ok && r.data) {
      this.prices = {
        shovel: r.data.shovel,
        bread: r.data.bread,
        stew: r.data.stew,
        water: r.data.water,
        modules: r.data.modules as Record<string, number>,
        inflation: r.data.inflation,
      };
    }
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

  /** Удар лопатой: meters — глубина снятого слоя (зависит от выносливости) */
  async dig(meters: number): Promise<{ pitDepth: number; pitReady: boolean } | null> {
    if (!this.online) {
      if (!this.local) return null;
      if (!this.local.modules.includes("pit")) {
        this.local.pitDepth = Math.min(3, this.local.pitDepth + meters);
        if (this.local.pitDepth >= 3) this.local.modules.push("pit");
      }
      this.pullLocal();
      return { pitDepth: this.local.pitDepth, pitReady: this.local.modules.includes("pit") };
    }
    const r = await wrap(backend.room.dig.mutate({ playerId: this.playerId, meters }));
    if (!r.ok || !r.data) return null;
    this.room.pitDepth = r.data.pitDepth;
    await this.poll();
    return r.data;
  }

  /** Покупка модуля за общие деньги (цена с инфляцией — на сервере) */
  async buyModule(m: ModuleId): Promise<string | null> {
    if (!this.online) {
      if (!this.local) return "OFFLINE";
      const cost = localPrices(this.local.day).modules[m] ?? 0;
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
    await this.refreshPrices();
    return null;
  }

  /** Покупка еды/воды/лопаты: списание с общей кассы */
  async buyItem(item: "shovel" | "bread" | "stew" | "water"): Promise<string | null> {
    if (!this.online) {
      if (!this.local) return "OFFLINE";
      const cost =
        item === "shovel" ? this.prices.shovel : item === "bread" ? this.prices.bread : item === "stew" ? this.prices.stew : this.prices.water;
      if (this.local.money < cost) return "NO_MONEY";
      this.local.money -= cost;
      this.pullLocal();
      return null;
    }
    const r = await wrap(backend.room.buyItem.mutate({ playerId: this.playerId, item }));
    if (!r.ok) return r.error ?? "ERROR";
    if (r.data) this.room.money = r.data.money;
    return null;
  }

  /** Штраф за подозрительную активность */
  async fine(amount: number): Promise<void> {
    if (!this.online) {
      if (this.local) {
        this.local.money = Math.max(0, this.local.money - amount);
        this.pullLocal();
      }
      return;
    }
    const r = await wrap(backend.room.fine.mutate({ playerId: this.playerId, amount }));
    if (r.ok && r.data) this.room.money = r.data.money;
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
    if (r.ok && r.data) {
      this.room.day = r.data.day;
      this.refreshPrices();
    }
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
      pitDepth: this.local.pitDepth,
      modules: [...this.local.modules],
      supplies: 0,
      status: "playing",
    };
    this.prices = localPrices(this.local.day);
  }
}

export const net = new NetSession();
