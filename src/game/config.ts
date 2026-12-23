/**
 * config.ts — global tuning. Input sensitivity and invert switches live here (sync verify-game.mjs when changing the mapping).
 */

export const INPUT_CONFIG = {
  /** Mouse/touch camera sensitivity (radians/pixel). */
  MOUSE_SENS_X: 0.0026,
  MOUSE_SENS_Y: 0.0022,
  /** Camera invert switches: default false = mouse right turns camera right, mouse up looks up (intuitive directions). */
  INVERT_X: false,
  INVERT_Y: false,
} as const;

export const QUALITY = {
  /** Degradation tier for insufficient performance: cut particles and effects instead of dropping frames. */
  PARTICLES_HIGH: 400,
  PARTICLES_LOW: 120,
  /** Auto-degrade when the frame rate stays below this for 2s. */
  DEGRADE_FPS: 45,
} as const;

export const COLORS = {
  background: 0x0b0e12,
} as const;

/** Игровая настройка баланса */
export const GAME = {
  /** Длительность одного игрового дня в секундах */
  DAY_LENGTH: 18,
  /** Дней до удара астероида */
  FINAL_DAY: 365,
  /** Стартовые деньги команды */
  START_MONEY: 120,
  /** Стоимость модулей бункера */
  COSTS: {
    concrete: 800,
    roof: 1500,
    door: 2500,
    generator: 4000,
    supplies: 2000,
  } as Record<string, number>,
  /** Сколько совместных копаний нужно для котлована */
  PIT_DIGS: 25,
  /** Сколько денег за правильно выполненную смену (мини-игра) */
  WORK_PAY: 40,
  /** Максимальная выносливость */
  MAX_STAMINA: 100,
  /** Расход выносливости за удар лопатой */
  DIG_STAMINA: 4,
  /** Расход за смену на работе */
  WORK_STAMINA: 12,
  /** Восстановление за сон */
  SLEEP_STAMINA: 100,
  /** Медленное восстановление в покое, в секунду */
  IDLE_REGEN: 1.5,
  /** Скорость бега игрока, м/с */
  RUN_SPEED: 5.2,
  /** Период синхронизации с сервером, мс */
  SYNC_MS: 600,
} as const;
