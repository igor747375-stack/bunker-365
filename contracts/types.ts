/** Общие типы фронтенд ↔ бэкенд. */

export type ModuleId = "pit" | "concrete" | "roof" | "door" | "generator" | "supplies";

export const MODULE_ORDER: ModuleId[] = ["pit", "concrete", "roof", "door", "generator", "supplies"];

export const MODULE_INFO: Record<ModuleId, { name: string; cost: number; desc: string }> = {
  pit: { name: "Котлован", cost: 0, desc: "Выкопать яму 3 метра глубиной, лопатой, вручную" },
  concrete: { name: "Бетонный корпус", cost: 900, desc: "Стены и пол из бетона" },
  roof: { name: "Перекрытие", cost: 1700, desc: "Железобетонная плита сверху" },
  door: { name: "Гермодверь", cost: 2800, desc: "Титановая дверь с замком" },
  generator: { name: "Генератор", cost: 4500, desc: "Электричество на 10 лет" },
  supplies: { name: "Запасы", cost: 2200, desc: "Еда и вода на годы под землёй" },
};

export type PlayerAnim = "idle" | "walk" | "dig" | "work";

export interface RoomSnapshot {
  code: string;
  day: number;
  /** Общая касса команды */
  money: number;
  /** Глубина котлована в МЕТРАХ (0.0 – 3.0) */
  pitDepth: number;
  modules: ModuleId[];
  supplies: number;
  status: "playing" | "won" | "lost";
}

export interface PlayerSnapshot {
  id: number;
  name: string;
  color: string;
  x: number;
  y: number;
  z: number;
  ry: number;
  anim: PlayerAnim;
  digs: number;
  earned: number;
}
