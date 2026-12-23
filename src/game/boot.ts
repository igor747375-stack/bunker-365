/**
 * boot.ts — оркестратор хардкор-симулятора «БУНКЕР: 365».
 * Системы: время суток (пауза/1x/4x), голод/жажда/энергия/выносливость,
 * копание в метрах с износом лопаты и подозрением соседей, экономика с инфляцией,
 * рабочие смены, сон, дожди, события, астероид в день 365.
 */

import * as THREE from "three";
import { GameLoop } from "./engine";
import { Input } from "./input";
import { AudioSystem } from "./audio";
import { ParticleSystem } from "./particles";
import { World, ZONES } from "./world";
import { LocalPlayer, RemotePlayer } from "./player";
import { GameUI, type ModuleRow, type HudState } from "./ui";
import { net } from "./net";
import { GAME, hourOf, isNight, isRainDay } from "./config";
import { MODULE_ORDER, MODULE_INFO, type ModuleId } from "@contracts/types";

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number; day: number; hour: number; money: number; pit: number };
    __gameTeleport?: (x: number, z: number) => void;
    __GAME_READY__?: boolean;
  }
}

type Phase = "title" | "playing" | "paused" | "shop" | "work" | "end";

const MODULE_NAMES: Record<ModuleId, string> = {
  pit: "Котлован",
  concrete: "Бетонный корпус",
  roof: "Перекрытие",
  door: "Гермодверь",
  generator: "Генератор",
  supplies: "Запасы",
};

/** События новостей: каждые 2–3 дня что-то происходит в мире */
const NEWS_POOL: { title: string; text: string }[] = [
  { title: "Новости: астероид «Цербер-27»", text: "Астрономы подтвердили: столкновение через год неизбежно. Правительство умалчивает о масштабах. Стройте укрытия." },
  { title: "Соседи шепчутся", text: "За забором заметили, что вы возитесь с землёй. Копайте потише — доносчикам не нужны доказательства." },
  { title: "Цены растут", text: "Паника набирает обороты: бетон и продукты дорожают каждую неделю. Кто откладывал — тот опаздывает." },
  { title: "Черный рынок", text: "Лопаты раскупают с прилавков. Говорят, скоро их вообще не будет." },
  { title: "Погодное предупреждение", text: "Синоптики обещают дожди. Мокрая земля копается тяжелее — и заметнее." },
  { title: "Эвакуация чиновников", text: "Известные люди тихо покидают страну. Обычным людям никто не предложит место в госбункере." },
];

let session: GameSession | null = null;

export function startGame(canvas: HTMLCanvasElement): void {
  stopGame();
  session = new GameSession(canvas);
}

export function stopGame(): void {
  session?.dispose();
  session = null;
}

class GameSession {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private loop: GameLoop;
  private input: Input;
  private audio = new AudioSystem();
  private world = new World();
  private particles = new ParticleSystem();
  private ui: GameUI;
  private player: LocalPlayer;
  private remotes = new Map<number, RemotePlayer>();
  private phase: Phase = "title";
  private clock = 0;

  // --- время ---
  private dayProgress = 0; // 0..1 внутри суток (0 = 06:00)
  private day = 1;
  private timeScaleIdx = 1;
  private lastDayPush = 1;

  // --- выживание ---
  private hunger = 85;
  private thirst = 90;
  private energy = 92;
  private stamina = 100;
  private suspicion = 0;
  private shovelWear = 100;
  private hasShovel = true;
  private digBannedToday = false;
  private nextEventDay = 2;
  private faintTimer = 0;

  // --- стата ---
  private myDigs = 0;
  private myEarned = 0;

  // --- копание ---
  private digCooldown = 0;
  private pendingMeters = 0;

  // --- работа ---
  private workSeq: string[] = [];
  private workDone: boolean[] = [];
  private workProgress = 0;
  private workTimer = 0;
  private workDuration = 24;
  private workHits = 0;

  // --- прочее ---
  private syncTimer = 0;
  private disposed = false;
  private shake = 0;
  private tmpV = new THREE.Vector3();
  private lastHudPrompt = "";

  constructor(private canvas: HTMLCanvasElement) {
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, antialias: true });
    } catch {
      const overlay = document.getElementById("ui-overlay") ?? this.makeOverlay();
      overlay.innerHTML = `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:system-ui;color:#e8e6df;background:radial-gradient(ellipse at 50% 35%,rgba(10,16,26,.9),rgba(4,7,12,.97))"><h1 style="font-size:40px;color:#ffd166">БУНКЕР: 365</h1>
        <p style="max-width:520px;text-align:center;line-height:1.6;color:#9fb3c8">Не удалось создать 3D-контекст (WebGL). Откройте игру в современном браузере с включённым аппаратным ускорением.</p></div>`;
      throw new Error("WebGL unavailable");
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = false;

    this.camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.08, 500);
    this.camera.position.set(0, 1.62, 18);
    this.scene.fog = new THREE.Fog(0xcfe8f5, 45, 130);
    this.scene.add(this.world.group);
    this.scene.add(this.particles.points);
    this.scene.add(this.camera); // лопата привязана к камере

    this.player = new LocalPlayer(this.camera);
    this.player.pos.set(0, 0, 18);
    this.player.yaw = 0;
    this.player.onStep = () => this.audio.sfx("step");

    this.input = new Input(canvas);
    this.ui = new GameUI({
      onCreate: (name) => this.startGameFlow(name, false),
      onJoin: (code, name) => this.joinRoom(code, name),
      onBuyModule: (m) => this.buyModule(m),
      onBuyItem: (id) => this.buyItem(id),
      onResume: () => this.resume(),
      onQuit: () => this.quitToTitle(),
      onTimeScale: (i) => this.setTimeScale(i),
      onSleep: () => this.trySleep(),
      onWorkStart: () => this.startWorkShift(),
      onWorkKey: (k) => this.workKey(k),
      onMute: () => this.toggleMute(),
      onAction: () => this.contextAction(),
      onShopTab: (tab) => this.openShop(tab),
    });
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    this.ui.showAction(coarse, "ДЕЙСТВИЕ");

    // удержание ЛКМ/Пробела для копания
    canvas.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    canvas.addEventListener("contextmenu", this.onCtxMenu);

    this.ui.showTitle();
    this.ui.setMute(this.audio.muted);

    window.addEventListener("resize", this.onResize);
    window.__gameProbe = () => ({
      x: this.player.pos.x, y: this.player.pos.y, z: this.player.pos.z,
      day: this.day, hour: this.hour(), money: net.room.money, pit: net.room.pitDepth,
    });
    // тестовый хук для автоматической проверки (не используется игрой)
    window.__gameTeleport = (x, z) => {
      this.player.pos.set(x, 0, z);
    };

    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      render: () => this.render(),
    });
    this.loop.start();
  }

  private makeOverlay(): HTMLElement {
    const elx = document.createElement("div");
    elx.id = "ui-overlay";
    this.canvas.parentElement?.appendChild(elx);
    return elx;
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  };

  private hour(): number {
    return hourOf(this.dayProgress);
  }

  // ---------- Запуск ----------
  private async startGameFlow(name: string, _coop: boolean): Promise<void> {
    const r = await net.create(name);
    if (!r.ok) { this.ui.showTitle("Не удалось начать игру"); return; }
    this.beginPlay();
  }

  private async joinRoom(code: string, name: string): Promise<void> {
    const r = await net.join(code, name);
    if (!r.ok) {
      this.ui.showTitle(
        r.error === "ROOM_NOT_FOUND" ? "Комната не найдена" :
        r.error === "ROOM_FULL" ? "Там уже двое — мест нет" :
        r.error === "ROOM_FINISHED" ? "Эта история уже закончилась" : "Не удалось войти"
      );
      return;
    }
    this.beginPlay();
  }

  private beginPlay(): void {
    this.day = net.room.day;
    this.dayProgress = 0.02; // 06:30
    this.applyModules(net.room.modules);
    this.world.setPitDepth(net.room.pitDepth);
    this.refreshBuildList();
    this.ui.beginPlay();
    this.ui.toast(net.online
      ? `Комната ${net.code} — позовите друга! До удара ${GAME.FINAL_DAY} дней.`
      : "Сервер недоступен — одиночный режим (прогресс не сохранится между устройствами)");
    this.audio.sfx("day");
    this.phase = "playing";
    window.__GAME_READY__ = true;
    this.pollLoop();
  }

  private pollLoop(): void {
    if (this.disposed || !net.online) return;
    void (async () => {
      try {
        await net.poll();
        this.syncFromNet();
      } catch { /* тик пропущен */ }
      window.setTimeout(() => this.pollLoop(), GAME.SYNC_MS);
    })();
  }

  private syncFromNet(): void {
    if (net.room.day > this.day) {
      this.day = net.room.day;
      this.dayProgress = 0.02;
      this.digBannedToday = false;
      this.audio.sfx("day");
      this.ui.toast(`День ${this.day}. Осталось ${GAME.FINAL_DAY - this.day} дней.`);
      this.maybeEvent();
    }
    if (net.room.status !== "playing" && this.phase !== "end") {
      this.finish(net.room.status === "won");
      return;
    }
    if (net.room.pitDepth !== this.lastPit) {
      this.lastPit = net.room.pitDepth;
      this.world.setPitDepth(net.room.pitDepth);
    }
    this.applyModules(net.room.modules);
    this.refreshBuildList();
    for (const snap of net.others) {
      let rp = this.remotes.get(snap.id);
      if (!rp) {
        const created = new RemotePlayer(snap);
        rp = created;
        this.remotes.set(snap.id, created);
        void created.init().then(() => this.scene.add(created.group));
        this.ui.toast(`${snap.name} присоединился!`);
      }
      rp.applySnapshot(snap);
    }
    for (const [id, rp] of this.remotes) {
      if (!net.others.some((o) => o.id === id)) {
        rp.dispose(this.scene);
        this.remotes.delete(id);
      }
    }
  }

  private lastPit = 0;

  private applyModules(modules: ModuleId[]): void {
    for (const m of modules) this.world.buildModule(m);
  }

  private refreshBuildList(): void {
    const rows = MODULE_ORDER.filter((m) => m !== "pit").map((m) => ({
      name: MODULE_NAMES[m],
      built: net.room.modules.includes(m),
    }));
    this.ui.setBuildList(rows);
  }

  // ---------- Экономика ----------
  private async buyModule(m: ModuleId): Promise<void> {
    const err = await net.buyModule(m);
    if (err) {
      this.audio.sfx("error");
      this.ui.toast(
        err === "NO_MONEY" ? "Не хватает денег — идите на смену!" :
        err === "NOT_READY" ? "Стройте по порядку: сначала котлован." :
        err === "ALREADY_BUILT" ? "Уже построено." : "Ошибка покупки"
      );
      this.openShop("build");
      return;
    }
    this.audio.sfx("buy");
    this.audio.sfx("build");
    const zone = ZONES[0].pos;
    this.particles.burstSmoke(this.tmpV.set(zone.x, 1, zone.z), 18, 3);
    this.shake = 0.35;
    this.ui.toast(`${MODULE_NAMES[m]} — готово! Доставка мгновенная (приценитесь, как повезло).`);
    this.applyModules(net.room.modules);
    this.refreshBuildList();
    if (this.phase === "shop") this.openShop("build");
  }

  private async buyItem(id: "shovel" | "bread" | "stew" | "water"): Promise<void> {
    const err = await net.buyItem(id);
    if (err) {
      this.audio.sfx("error");
      this.ui.toast("Не хватает денег!");
      this.openShop("food");
      return;
    }
    if (id === "shovel") {
      this.hasShovel = true;
      this.shovelWear = 100;
      this.ui.toast("Новая лопата! Острая, как финансовый кризис.");
    } else {
      const f = GAME.FOOD[id];
      this.hunger = Math.min(100, this.hunger + f.hunger);
      this.thirst = Math.min(100, this.thirst + f.thirst);
      this.audio.sfx("coin");
      this.ui.toast(id === "water" ? "Пили. Жизнь налаживается." : "Поели. Силы прибавились.");
    }
    this.audio.sfx("buy");
    if (this.phase === "shop") this.openShop("food");
  }

  // ---------- Экраны ----------
  private openShop(tab: "build" | "food"): void {
    if (this.phase !== "playing" && this.phase !== "shop") return;
    this.phase = "shop";
    this.audio.sfx("ui");
    const prices = net.prices;
    const rows: ModuleRow[] = MODULE_ORDER.filter((m) => m !== "pit").map((m) => {
      const built = net.room.modules.includes(m);
      const idx = MODULE_ORDER.indexOf(m);
      const prevOk = MODULE_ORDER.slice(0, idx).every((p) => net.room.modules.includes(p));
      const cost = prices.modules[m] ?? 0;
      return {
        id: m,
        name: MODULE_NAMES[m],
        desc: MODULE_INFO[m].desc,
        cost,
        built,
        canBuild: !built && prevOk && net.room.money >= cost,
      };
    });
    this.ui.showShop(rows, prices, tab);
  }

  private resume(): void {
    if (this.phase === "shop" || this.phase === "work" || this.phase === "paused") {
      this.ui.closeAllScreens();
      this.phase = "playing";
      this.audio.sfx("ui");
    }
  }

  private pause(): void {
    if (this.phase !== "playing") return;
    this.phase = "paused";
    this.ui.showPause();
  }

  private quitToTitle(): void {
    this.phase = "title";
    this.ui.showTitle();
  }

  private setTimeScale(i: number): void {
    this.timeScaleIdx = i;
    this.audio.sfx("ui");
  }

  private toggleMute(): void {
    const m = this.audio.toggleMute();
    this.ui.setMute(m);
  }

  // ---------- Работа ----------
  private startWorkShift(): void {
    const h = this.hour();
    if (h < GAME.WORK_START_HOUR || h >= GAME.WORK_END_HOUR) {
      this.audio.sfx("error");
      this.ui.toast(`Смены с ${GAME.WORK_START_HOUR}:00 до ${GAME.WORK_END_HOUR}:00. Приходите днём.`);
      return;
    }
    if (this.energy < 20) {
      this.audio.sfx("error");
      this.ui.toast("Вы слишком разбиты. Сначала поспите.");
      return;
    }
    if (this.hunger <= 5 || this.thirst <= 5) {
      this.audio.sfx("error");
      this.ui.toast("Нельзя работать голодным и обезвоженным. Поешьте из рюкзака.");
      return;
    }
    this.phase = "work";
    const keys = ["A", "S", "D", "W"];
    this.workSeq = Array.from({ length: 12 }, () => keys[Math.floor(Math.random() * 4)]);
    this.workDone = this.workSeq.map(() => false);
    this.workProgress = 0;
    this.workHits = 0;
    this.workTimer = this.workDuration;
    this.ui.showWork();
    this.ui.setWorkKeys(this.workSeq, this.workDone, 0);
    this.ui.setWorkKey(this.workSeq[0]);
    this.ui.setWorkTimer(this.workTimer);
  }

  private workKey(k: string): void {
    if (this.phase !== "work") return;
    const expected = this.workSeq[this.workProgress];
    if (k === expected) {
      this.workDone[this.workProgress] = true;
      this.workHits++;
      this.audio.sfx("work");
    } else {
      this.audio.sfx("error");
    }
    this.workProgress++;
    this.ui.setWorkKeys(this.workSeq, this.workDone, this.workProgress);
    if (this.workProgress < this.workSeq.length) {
      this.ui.setWorkKey(this.workSeq[this.workProgress]);
    } else {
      this.completeWork();
    }
  }

  private completeWork(): void {
    const perfect = this.workHits === this.workSeq.length;
    const half = this.workHits >= this.workSeq.length * 0.6;
    const pay = perfect ? GAME.WORK_PAY_PERFECT : half ? Math.floor(GAME.WORK_PAY_PERFECT * 0.6) : Math.floor(GAME.WORK_PAY_PERFECT * 0.25);
    this.energy = Math.max(0, this.energy - GAME.WORK_ENERGY);
    this.hunger = Math.max(0, this.hunger - GAME.WORK_HUNGER);
    this.thirst = Math.max(0, this.thirst - GAME.WORK_THIRST);
    this.stamina = Math.max(0, this.stamina - 18);
    this.myEarned += pay;
    this.ui.closeWork();
    this.phase = "playing";
    void net.earn(pay).then(() => {
      this.audio.sfx("coin");
      this.ui.toast(perfect ? `Идеальная смена! +${pay} ₽` : `Смена окончена: +${pay} ₽`);
    });
    // смена съедает время: переводим часы к 17:00
    this.dayProgress = (GAME.WORK_END_HOUR - 6) / 24;
  }

  // ---------- Сон ----------
  private trySleep(): void {
    const h = this.hour();
    if (!isNight(h) && h < GAME.SLEEP_START_HOUR - 1) {
      this.audio.sfx("error");
      this.ui.toast("Спать можно с 20:00 до 6:00. Ночь — ваше время.");
      return;
    }
    this.audio.sfx("sleep");
    this.ui.fade(true);
    window.setTimeout(() => {
      if (this.disposed) return;
      // качество сна: сытый спит лучше
      const quality = this.hunger > 50 && this.thirst > 40 ? 1 : 0.55;
      this.energy = Math.min(100, 40 + 60 * quality * GAME.SLEEP_ENERGY_FACTOR + (quality === 1 ? 8 : 0));
      this.stamina = 100;
      this.hunger = Math.max(3, this.hunger - 12);
      this.thirst = Math.max(3, this.thirst - 14);
      this.advanceDay();
      this.ui.fade(false);
      this.ui.toast(`День ${this.day}. ${quality === 1 ? "Выспались." : "Спали беспокойно — голод мешал."}`);
    }, 1400);
  }

  // ---------- День/события ----------
  private advanceDay(): void {
    this.day++;
    this.dayProgress = 0.02;
    this.digBannedToday = false;
    this.audio.sfx("day");
    if (net.online && this.day !== this.lastDayPush) {
      this.lastDayPush = this.day;
      void net.pushDay(this.day);
    }
    this.maybeEvent();
    if (this.day >= GAME.FINAL_DAY) this.asteroidStrike();
  }

  private maybeEvent(): void {
    if (this.day < this.nextEventDay || this.day >= GAME.FINAL_DAY - 2) return;
    this.nextEventDay = this.day + 2 + Math.floor(Math.random() * 2);
    const ev = NEWS_POOL[Math.floor(Math.random() * NEWS_POOL.length)];
    this.ui.showEvent(ev.title, ev.text);
    this.audio.sfx("ui");
  }

  // ---------- Копание ----------
  private doDig(): void {
    this.digCooldown = 0.55;
    const meters = 0.035 + (this.stamina / 100) * 0.05; // 0.035–0.085 м за удар
    this.stamina = Math.max(0, this.stamina - GAME.DIG_STAMINA);
    this.thirst = Math.max(0, this.thirst - GAME.DIG_THIRST);
    this.energy = Math.max(0, this.energy - GAME.DIG_ENERGY);
    this.shovelWear = Math.max(0, this.shovelWear - GAME.SHOVEL_WEAR);
    if (this.shovelWear <= GAME.SHOVEL_MIN_WEAR) this.hasShovel = false;
    const h = this.hour();
    const dayTime = h > 6.5 && h < 20.5;
    if (dayTime) this.suspicion = Math.min(100, this.suspicion + GAME.SUSPICION_PER_DIG_DAY);
    this.myDigs++;
    this.pendingMeters += meters;
    this.player.playDig();
    this.player.setAnim("dig");
    this.audio.sfx("dig");
    this.player.toolPos(this.tmpV);
    this.particles.burstDirt(this.tmpV, 12);
    this.shake = Math.max(this.shake, 0.09);
    // подозрение переполнилось → штраф
    if (this.suspicion >= 100) {
      this.suspicion = 40;
      this.digBannedToday = true;
      void net.fine(GAME.FINE_AMOUNT);
      this.audio.sfx("error");
      this.ui.showEvent(
        "Соседи донесли в участковый!",
        `«Гражданин, что вы роете в земле?» Пришлось откупиться: штраф ${GAME.FINE_AMOUNT} ₽. Сегодня копать больше нельзя — понаблюдают.`
      );
    }
  }

  // ---------- Главный цикл ----------
  private update(dt: number): void {
    this.clock += dt;

    // горячие клавиши, работающие всегда
    if (this.input.consumeAction("Digit1")) this.setTimeScale(0);
    if (this.input.consumeAction("Digit2")) this.setTimeScale(1);
    if (this.input.consumeAction("Digit3")) this.setTimeScale(2);
    if (this.input.consumeAction("Escape")) {
      if (this.phase === "playing") this.pause();
      else if (this.phase === "paused" || this.phase === "shop") this.resume();
      else if (this.phase === "work") { this.ui.closeWork(); this.phase = "playing"; this.ui.toast("Смена брошена — не заплатили."); }
    }

    if (this.phase === "title" && this.input.consumeAction("Space")) {
      void this.startGameFlow(this.savedName(), false);
    }

    if (this.phase === "playing") {
      const scale = GAME.TIME_SCALES[this.timeScaleIdx];
      const gdt = dt * scale; // игровое время

      // --- время суток ---
      if (scale > 0) {
        this.dayProgress += gdt / GAME.DAY_LENGTH;
        if (this.dayProgress >= 1) {
          // бодрствовали всю ночь → штраф к энергии
          this.energy = Math.max(5, this.energy - 30);
          this.advanceDay();
          this.ui.toast("Вы не спали всю ночь. Силы на исходе.");
        }
      }

      // --- выживание (тикает в игровом времени) ---
      this.hunger = Math.max(0, this.hunger - GAME.HUNGER_DRAIN * gdt);
      this.thirst = Math.max(0, this.thirst - GAME.THIRST_DRAIN * gdt);
      this.energy = Math.max(0, this.energy - GAME.IDLE_ENERGY_DRAIN * gdt);
      if (this.hunger <= 0 || this.thirst <= 0) {
        this.energy = Math.max(0, this.energy - 1.6 * gdt); // голодание/жажда выжигают силы
      }
      // обморок от нулевой энергии: сон принудительно, день уходит
      if (this.energy <= 0) {
        this.faintTimer += dt;
        if (this.faintTimer > 3 && !isNight(this.hour())) {
          this.faintTimer = 0;
          this.ui.fade(true);
          window.setTimeout(() => {
            if (this.disposed) return;
            this.energy = 35;
            this.stamina = 60;
            this.hunger = Math.max(5, this.hunger - 10);
            this.thirst = Math.max(5, this.thirst - 10);
            this.advanceDay();
            this.ui.fade(false);
            this.ui.toast("Вы отключились от усталости. Проспали сутки.");
          }, 1200);
        }
      } else {
        this.faintTimer = 0;
      }
      // реген выносливости в покое
      if (!this.player.moving && this.hunger > 25 && this.thirst > 20) {
        this.stamina = Math.min(100, this.stamina + GAME.REGEN_STAMINA * gdt);
      }
      // усталость снижает скорость
      const exhausted = this.energy < 15 || this.stamina < 10;

      // --- ввод и движение ---
      const wantSprint = (this.input.isHeld("ShiftLeft") || this.input.isHeld("ShiftRight")) && this.energy > 4 && !exhausted;
      this.player.sprinting = wantSprint && this.player.moving;
      const speed = exhausted ? GAME.WALK_SPEED * 0.55 : wantSprint ? GAME.SPRINT_SPEED : GAME.WALK_SPEED;
      if (this.player.sprinting) this.energy = Math.max(0, this.energy - GAME.SPRINT_ENERGY * dt);

      const digging = this.digCooldown > 0.25; // в размахе лопаты движение заторможено
      this.player.update(dt, this.input, { speed, pitDepth: net.room.pitDepth, digging });

      // --- копание (держать ЛКМ или Пробел) ---
      this.digCooldown -= dt;
      const digHeld = this.spaceDown || this.input.isHeld("Space") || this.mouseDown;
      if (digHeld && this.digCooldown <= 0 && this.canDigHere()) {
        this.doDig();
      }

      // --- контекстное действие E ---
      if (this.input.consumeAction("KeyE")) this.contextAction();

      // --- отправка состояния на сервер ---
      this.syncTimer -= dt;
      if (this.syncTimer <= 0) {
        this.syncTimer = GAME.SYNC_MS / 1000;
        void net.pushPlayer(
          this.player.pos.x, this.player.pos.y, this.player.pos.z,
          this.player.yaw, this.player.anim, this.myDigs, this.myEarned
        );
        if (this.pendingMeters > 0 && net.online) {
          const m = Math.min(0.15, this.pendingMeters);
          this.pendingMeters = 0;
          void net.dig(m).then((r) => {
            if (r) {
              this.world.setPitDepth(r.pitDepth);
              if (r.pitReady && !this.world.built.has("pit")) {
                this.audio.sfx("build");
                this.ui.toast("Котлован готов! 3 метра чистой выемки. Пора за бетоном.");
                this.applyModules(net.room.modules);
                this.refreshBuildList();
              }
            }
          });
        } else if (this.pendingMeters > 0) {
          // офлайн: сразу в локальную комнату
          const m = this.pendingMeters;
          this.pendingMeters = 0;
          void net.dig(m).then((r) => { if (r) this.world.setPitDepth(r.pitDepth); });
        }
      }
    }

    if (this.phase === "shop" && this.input.consumeAction("KeyE")) {
      this.resume();
    }

    if (this.phase === "work") {
      this.workTimer -= dt;
      this.ui.setWorkTimer(this.workTimer);
      for (const k of ["KeyA", "KeyS", "KeyD", "KeyW"]) {
        if (this.input.consumeAction(k)) this.workKey(k.slice(-1));
      }
      if (this.workTimer <= 0 && this.phase === "work") {
        this.completeWork();
      }
    }

    // друзья
    for (const rp of this.remotes.values()) rp.update(dt);

    // частицы
    this.particles.update(dt);

    // HUD
    if (this.phase !== "title" && this.phase !== "end") {
      this.pushHud();
    }

    this.shake = Math.max(0, this.shake - dt * 1.4);
  }

  private mouseDown = false;
  private spaceDown = false;

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = true;
  };
  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = false;
  };
  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === "Space") this.spaceDown = true;
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === "Space") this.spaceDown = false;
  };
  private onCtxMenu = (e: Event): void => e.preventDefault();

  private canDigHere(): boolean {
    const pit = ZONES[0];
    const dx = this.player.pos.x - pit.pos.x;
    const dz = this.player.pos.z - pit.pos.z;
    if (dx * dx + dz * dz > pit.radius * pit.radius) return false;
    if (net.room.modules.includes("pit")) { this.nudge("Котлован готов. Покупайте бетон у прилавка."); return false; }
    if (!this.hasShovel) { this.nudge("Лопата сломана! Купите новую в магазине."); return false; }
    if (this.digBannedToday) { this.nudge("Соседи наблюдают — сегодня копать нельзя."); return false; }
    if (isNight(this.hour())) { this.nudge("Ночью слишком шумно — лопата стукнет, все услышат."); return false; }
    if (this.stamina < GAME.DIG_STAMINA) { this.nudge("Нет сил. Посидите, поешьте или поспите."); return false; }
    if (this.thirst < 8) { this.nudge("Пересохло в горле. Выпейте воды!"); return false; }
    return true;
  }

  private nudge(msg: string): void {
    if (this.lastHudPrompt !== msg) {
      this.lastHudPrompt = msg;
      this.audio.sfx("error");
      this.ui.toast(msg);
    }
  }

  private contextAction(): void {
    if (this.phase === "shop") { this.resume(); return; }
    if (this.phase !== "playing") return;
    const zone = this.zoneNear();
    if (!zone) return;
    if (zone.id === "truck") {
      this.startWorkShift();
    } else if (zone.id === "shop") {
      this.openShop("build");
    } else if (zone.id === "tent") {
      this.trySleep();
    }
  }

  private zoneNear(): (typeof ZONES)[number] | null {
    for (const z of ZONES) {
      const dx = this.player.pos.x - z.pos.x;
      const dz = this.player.pos.z - z.pos.z;
      if (dx * dx + dz * dz < z.radius * z.radius) return z;
    }
    return null;
  }

  private pushHud(): void {
    const zone = this.zoneNear();
    let prompt = "";
    let actionLabel = "ДЕЙСТВИЕ";
    if (this.phase === "playing") {
      if (zone?.id === "pit" && !net.room.modules.includes("pit")) {
        prompt = this.digBannedToday ? "⛔ Соседи следят — сегодня не копать" : "ЛКМ/Пробел — копать землю";
        actionLabel = "КОПАТЬ";
      } else if (zone?.id === "truck") {
        prompt = this.hour() >= GAME.WORK_START_HOUR && this.hour() < GAME.WORK_END_HOUR
          ? "E — выйти на смену (8:00–17:00)"
          : `Фура уходит. Смены с ${GAME.WORK_START_HOUR}:00 до ${GAME.WORK_END_HOUR}:00`;
        actionLabel = "РАБОТА";
      } else if (zone?.id === "shop") {
        prompt = "E — магазин (стройматериалы, еда, лопаты)";
        actionLabel = "МАГАЗИН";
      } else if (zone?.id === "tent") {
        prompt = isNight(this.hour()) ? "E — лечь спать до утра" : "Палатка. Спать можно с 20:00 до 6:00";
        actionLabel = "СПАТЬ";
      }
    }
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    this.ui.showAction(coarse && this.phase === "playing" && !!zone, actionLabel);
    const h = this.hour();
    const s: HudState = {
      day: this.day,
      hour: h,
      money: net.room.money,
      hunger: this.hunger,
      thirst: this.thirst,
      energy: this.energy,
      stamina: this.stamina,
      suspicion: this.suspicion,
      shovelWear: this.shovelWear,
      hasShovel: this.hasShovel,
      rain: isRainDay(this.day),
      timeScaleIdx: this.timeScaleIdx,
      pitDepth: net.room.pitDepth,
      pitReady: net.room.modules.includes("pit"),
      inflation: net.prices.inflation,
      roomCode: net.code,
      online: net.online,
      prompt,
      actionLabel,
      canSleep: isNight(h),
    };
    this.ui.setHud(s);
  }

  // ---------- Финал ----------
  private asteroidStrike(): void {
    if (this.phase === "end") return;
    const allBuilt = MODULE_ORDER.every((m) => net.room.modules.includes(m));
    this.audio.sfx("explosion");
    this.shake = 2.4;
    this.particles.burstSmoke(this.tmpV.set(0, 6, 0), 60, 10);
    this.ui.fade(true);
    window.setTimeout(() => {
      this.ui.fade(false);
      this.finish(allBuilt);
    }, 2400);
    this.phase = "end";
  }

  private finish(won: boolean): void {
    if (this.phase === "end" && this.uiEndShown) return;
    this.phase = "end";
    this.audio.sfx(won ? "win" : "lose");
    const stats =
      `Дней прожито: ${this.day} / ${GAME.FINAL_DAY}<br>` +
      `Котлован: ${net.room.pitDepth.toFixed(2)} м из 3.0 м<br>` +
      `Модулей построено: ${net.room.modules.length} / 6<br>` +
      `Ударов лопатой: ${this.myDigs} · Заработано: ${this.myEarned} ₽<br>` +
      (net.online ? `Комната ${net.code}` : "");
    const show = () => {
      if (this.uiEndShown) return;
      this.uiEndShown = true;
      this.ui.showEnd(won, stats);
    };
    void net.finish(won).then(show);
    if (!net.online) show();
  }

  private uiEndShown = false;

  private savedName(): string {
    try { return localStorage.getItem("bunker365.name") ?? "Строитель"; } catch { return "Строитель"; }
  }

  // ---------- Рендер ----------
  private render(): void {
    const h = this.hour();
    const night = isNight(h) ? 1 : h < 7.5 ? (7.5 - h) / 1.2 : h > 19.5 ? (h - 19.5) / 1.2 : 0;
    const nightClamped = Math.max(0, Math.min(1, night));
    const rain = isRainDay(this.day);
    this.world.updateSky(nightClamped, h, this.clock, rain);
    this.world.setLampOn(nightClamped > 0.35);
    this.audio.setNight(nightClamped);
    const fogDay = new THREE.Color(0xcfe8f5);
    const fogRain = new THREE.Color(0x8a97a5);
    const fogNight = new THREE.Color(0x0a1020);
    const fogC = fogDay.lerp(fogRain, rain ? 0.7 : 0).lerp(fogNight, nightClamped);
    (this.scene.fog as THREE.Fog).color.copy(fogC);

    // тряска камеры
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.25;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.25;
    }

    // пульс кольца разметки
    const ring = this.scene.getObjectByName("pit-ring");
    if (ring) {
      const s = 1 + Math.sin(this.clock * 3) * 0.05;
      ring.scale.set(s, s, 1);
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    this.loop.stop();
    this.input.dispose();
    this.audio.dispose();
    this.particles.dispose();
    this.ui.dispose();
    this.canvas.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    this.canvas.removeEventListener("contextmenu", this.onCtxMenu);
    window.removeEventListener("resize", this.onResize);
    window.__GAME_READY__ = false;
    window.__gameProbe = undefined;
    window.__gameTeleport = undefined;
    this.renderer.dispose();
  }
}
