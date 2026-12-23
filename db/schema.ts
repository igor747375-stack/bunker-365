import {
  mysqlTable,
  serial,
  varchar,
  int,
  bigint,
  float,
  timestamp,
} from "drizzle-orm/mysql-core";

/** Комната кооперативной игры. Код комнаты = 5 символов, друзья вводят его чтобы войти. */
export const rooms = mysqlTable("rooms", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 8 }).notNull().unique(),
  /** Текущий день от 1 до 365 */
  day: int("day").notNull().default(1),
  /** Общая касса комнаты */
  money: int("money").notNull().default(120),
  /** Сколько раз команда всего копала (для открытия котлована) */
  digsTotal: int("digs_total").notNull().default(0),
  /** Купленные модули бункера, JSON массив строк: pit, concrete, roof, door, generator, supplies */
  modules: varchar("modules", { length: 512 }).notNull().default("[]"),
  /** количество закупленной еды */
  supplies: int("supplies").notNull().default(0),
  status: varchar("status", { length: 16 }).notNull().default("playing"), // playing | won | lost
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Игрок в комнате. Позиция синхронизируется для отображения друга в 3D-сцене. */
export const players = mysqlTable("players", {
  id: serial("id").primaryKey(),
  roomId: bigint("room_id", { mode: "number", unsigned: true })
    .notNull()
    .references(() => rooms.id),
  name: varchar("name", { length: 32 }).notNull(),
  color: varchar("color", { length: 9 }).notNull().default("#ff8833"),
  x: float("x").notNull().default(0),
  y: float("y").notNull().default(0),
  z: float("z").notNull().default(18),
  ry: float("ry").notNull().default(0),
  /** состояние анимации: idle | walk | dig | work */
  anim: varchar("anim", { length: 8 }).notNull().default("idle"),
  digs: int("digs").notNull().default(0),
  earned: int("earned").notNull().default(0),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});
