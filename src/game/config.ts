/**
 * config.ts — настройки хардкор-симулятора «БУНКЕР: 365».
 * Все константы баланса — здесь.
 */

export const INPUT_CONFIG = {
  MOUSE_SENS_X: 0.0024,
  MOUSE_SENS_Y: 0.002,
  INVERT_X: false,
  INVERT_Y: false,
} as const;

/** Игровая настройка баланса — реалистичный темп */
export const GAME = {
  /** Длительность игровых суток, секунды. 365 дней ≈ сутки реального времени.
   *  Скорость времени можно менять: пауза / 1x / 4x. */
  DAY_LENGTH: 240,
  FINAL_DAY: 365,

  START_MONEY: 120,

  /** Скорость ходьбы и бега, м/с */
  WALK_SPEED: 2.1,
  SPRINT_SPEED: 4.2,
  /** Расход энергии при беге, в секунду */
  SPRINT_ENERGY: 2.2,
  WALK_ENERGY: 0.22,

  /** Глубина котлована, метры. Каждый удар лопатой — 0.04–0.10 м. */
  PIT_DEPTH: 3.0,
  /** Износ лопаты за удар */
  SHOVEL_WEAR: 1.1,
  SHOVEL_COST: 15,
  SHOVEL_MIN_WEAR: 8,

  /** Копание: затраты за удар */
  DIG_STAMINA: 6,
  DIG_THIRST: 0.9,
  DIG_ENERGY: 0.7,
  /** Подозрение соседей за удар ДНЁМ (между 6:30 и 20:30) */
  SUSPICION_PER_DIG_DAY: 2.6,
  /** Штраф при подозрении 100 */
  FINE_AMOUNT: 150,

  /** Смена на работе: оплата и затраты */
  WORK_PAY_PERFECT: 45,
  WORK_ENERGY: 22,
  WORK_HUNGER: 12,
  WORK_THIRST: 18,
  /** Работа с 8:00 до 17:00 */
  WORK_START_HOUR: 8,
  WORK_END_HOUR: 17,

  /** Выживание: расход в единицах в секунду (на весь игровой день DAY_LENGTH) */
  HUNGER_DRAIN: 100 / 240, // полный желудок с утра до вечера
  THIRST_DRAIN: 130 / 240,
  IDLE_ENERGY_DRAIN: 0.1,
  REGEN_STAMINA: 2.0, // в покое, если не голоден и не хочет пить

  /** Еда и вода (цены с учётом инфляции умножаются) */
  FOOD: {
    bread: { cost: 3, hunger: 35, thirst: 0 },
    stew: { cost: 9, hunger: 75, thirst: 10 },
    water: { cost: 1, hunger: 0, thirst: 55 },
  },

  /** Сон: с 20:00 до 6:00; качество сна зависит от сытости */
  SLEEP_START_HOUR: 20,
  SLEEP_END_HOUR: 6,
  SLEEP_ENERGY_FACTOR: 0.85, // максимум 85% энергии, если сыт

  /** Модули бункера: базовые цены (инфляция ×3 к 365 дню) */
  COSTS: {
    concrete: 900,
    roof: 1700,
    door: 2800,
    generator: 4500,
    supplies: 2200,
  } as Record<string, number>,

  /** Индексы времени */
  TIME_SCALES: [0, 1, 4] as const,

  SYNC_MS: 700,
} as const;

/** Индекс инфляции к данному дню: 1.0 → 3.0 */
export function inflation(day: number): number {
  return 1 + (Math.min(day, 365) / 365) * 2;
}

/** Час суток (0–24) по прогрессу дня. День начинается в 6:00. */
export function hourOf(t: number): number {
  return (6 + t * 24) % 24;
}

export function isNight(hour: number): boolean {
  return hour < 6.3 || hour > 20.3;
}

/** Дождь: детерминированный по номеру дня (кооп-игроки видят одинаковую погоду) */
export function isRainDay(day: number): boolean {
  return (day * 7919 + 17) % 5 === 0;
}

/** Качество частиц */
export const QUALITY = {
  PARTICLES_HIGH: 420,
  PARTICLES_LOW: 160,
} as const;
