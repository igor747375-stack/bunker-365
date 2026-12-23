/**
 * boot.ts — оркестратор игры «БУНКЕР: 365».
 * Цикл: титул → лобби (кооп по коду) → игра ⇄ пауза → финал.
 * Вся игровая логика — здесь и в модулях src/game/*; React-оболочка только монтирует canvas.
 */

import * as THREE from "three";
import { GameLoop } from "./engine";
import { Input } from "./input";
import { AudioSystem } from "./audio";
import { ParticleSystem } from "./particles";
import { World, ZONES, type ZoneSpec } from "./world";
import { LocalPlayer, RemotePlayer } from "./player";
import { GameUI } from "./ui";
import { net } from "./net";
import { GAME } from "./config";
import { MODULE_INFO, type ModuleId } from "@contracts/types";

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
  }
}

type Phase = "title" | "lobby" | "playing" | "paused" | "work" | "shop" | "end";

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
  private player = new LocalPlayer();
  private remotes = new Map<number, RemotePlayer>();
  private phase: Phase = "title";
  private camYaw = 0;
  private camPitch = 0.35;
  private clock = 0;
  private dayProgress = 0.35; // внутри дня: 0..1 (0.3 = утро)
  private day = 1;
  private stamina: number = GAME.MAX_STAMINA;
  private myDigs = 0;
  private myEarned = 0;
  private digCooldown = 0;
  private syncTimer = 0;
  private disposed = false;
  private shake = 0;
  private stepT = 0;
  // мини-игра работы
  private workSeq: string[] = [];
  private workProgress = 0;
  private workTimer = 0;
  private workTotal = 6;
  private pendingDigs = 0;
  private lastDayPush = 0;
  private tmpV = new THREE.Vector3();

  constructor(private canvas: HTMLCanvasElement) {
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, antialias: true });
    } catch {
      // WebGL недоступен — показываем понятное сообщение вместо чёрного экрана
      const overlay = document.getElementById("ui-overlay") ?? this.makeOverlay();
      overlay.innerHTML = `<div class="bk-screen"><h1 class="bk-title">БУНКЕР: 365</h1>
        <p class="bk-sub">Не удалось создать 3D-контекст (WebGL). Откройте игру в современном браузере
        (Chrome, Edge, Firefox, Safari) с включённым аппаратным ускорением.</p></div>`;
      throw new Error("WebGL unavailable");
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = false;

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 500);
    this.scene.fog = new THREE.Fog(0xcfe8f5, 45, 130);
    this.scene.add(this.world.group);
    this.scene.add(this.particles.points);
    this.scene.add(this.player.group);

    this.input = new Input(canvas);
    const overlay = document.getElementById("ui-overlay") ?? this.makeOverlay();
    this.ui = new GameUI(overlay, {
      onSolo: (name) => this.startSolo(name),
      onCreate: (name) => this.createRoom(name),
      onJoin: (code, name) => this.joinRoom(code, name),
      onBuy: (m) => this.buyModule(m),
      onResume: () => this.resume(),
      onQuit: () => this.quitToTitle(),
      onRestart: () => this.restart(),
      onMute: () => this.audio.toggleMute(),
    });
    this.ui.onInteractTouch = () => this.interactPress();
    if (window.matchMedia("(pointer: coarse)").matches) this.ui.showInteractButton(true);

    this.ui.showTitle();
    this.phase = "title";

    window.addEventListener("resize", this.onResize);
    window.__gameProbe = () => ({ x: this.player.pos.x, y: this.player.pos.y, z: this.player.pos.z });

    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      render: () => this.render(),
    });
    this.loop.start();
  }

  private makeOverlay(): HTMLElement {
    const el = document.createElement("div");
    el.id = "ui-overlay";
    this.canvas.parentElement?.appendChild(el);
    return el;
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  };

  // ---------- Запуск сессий ----------
  private async startSolo(name: string): Promise<void> {
    const r = await net.create(name); // при недоступном сервере уйдёт в офлайн-режим
    if (!r.ok) { this.ui.titleError("Не удалось начать игру"); return; }
    await this.spawnPlayer(name, "#ff8833");
    this.beginPlay();
  }

  private async createRoom(name: string): Promise<void> {
    const r = await net.create(name);
    if (!r.ok) { this.ui.titleError("Ошибка создания комнаты"); return; }
    await this.spawnPlayer(name, "#ff8833");
    this.phase = "lobby";
    this.ui.showLobby(net.code);
    this.pollLoop();
  }

  private async joinRoom(code: string, name: string): Promise<void> {
    const r = await net.join(code, name);
    if (!r.ok) {
      this.ui.titleError(r.error === "ROOM_NOT_FOUND" ? "Комната не найдена" : r.error === "ROOM_FULL" ? "Комната заполнена" : "Не удалось войти");
      return;
    }
    this.syncFromNet();
    await this.spawnPlayer(name, "#33aaff");
    this.beginPlay();
  }

  private async spawnPlayer(name: string, color: string): Promise<void> {
    this.day = net.room.day;
    this.dayProgress = 0.3;
    await this.player.init(name, color);
    this.player.pos.set(0, 0, 18);
    this.applyModules(net.room.modules);
    this.ui.setModules(this.world.built);
    window.__GAME_READY__ = true;
  }

  private beginPlay(): void {
    this.phase = "playing";
    this.ui.closeShop();
    this.ui.closeAllScreens();
    this.ui.showHud();
    this.ui.setModules(this.world.built);
    this.audio.sfx("day");
    this.pollLoop();
  }

  /** Периодический опрос комнаты: состояние + позиции друзей */
  private pollLoop(): void {
    if (this.disposed || !net.online) return;
    void (async () => {
      try {
        await net.poll();
        this.syncFromNet();
      } catch { /* сеть молча пропускает тик */ }
      window.setTimeout(() => this.pollLoop(), GAME.SYNC_MS);
    })();
  }

  private syncFromNet(): void {
    if (net.room.day > this.day) {
      this.day = net.room.day;
      this.dayProgress = 0.05;
      this.audio.sfx("day");
      this.ui.toast(`День ${this.day}`);
    }
    if (net.room.status !== "playing" && this.phase !== "end") {
      this.finish(net.room.status === "won");
      return;
    }
    this.applyModules(net.room.modules);
    this.ui.setModules(this.world.built);
    for (const snap of net.others) {
      let rp = this.remotes.get(snap.id);
      if (!rp) {
        const created = new RemotePlayer(snap);
        rp = created;
        this.remotes.set(snap.id, created);
        void created.init().then(() => this.scene.add(created.group));
        if (this.phase === "lobby") this.ui.lobbyFriendJoined(snap.name);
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

  private applyModules(modules: ModuleId[]): void {
    for (const m of modules) this.world.buildModule(m);
  }

  // ---------- Действия ----------
  private zoneNear(): ZoneSpec | null {
    for (const z of ZONES) {
      const dx = this.player.pos.x - z.pos.x;
      const dz = this.player.pos.z - z.pos.z;
      if (dx * dx + dz * dz < z.radius * z.radius) return z;
    }
    return null;
  }

  private interactPress(): void {
    if (this.phase !== "playing") return;
    this.input.actions.add("KeyE");
  }

  private buyModule(m: ModuleId): void {
    void (async () => {
      const err = await net.buyModule(m);
      if (err) {
        this.audio.sfx("error");
        this.ui.toast(err === "NO_MONEY" ? "Не хватает денег!" : err === "NOT_READY" ? "Стройте по порядку!" : "Нельзя построить");
        return;
      }
      this.audio.sfx("buy");
      this.audio.sfx("build");
      const zone = ZONES[0];
      this.particles.burstSmoke(new THREE.Vector3(zone.pos.x, 1, zone.pos.z), 18, 3);
      this.shake = 0.35;
      this.ui.toast(`${MODULE_INFO[m].name} построен!`);
      this.applyModules(net.room.modules);
      this.ui.setModules(this.world.built);
      this.ui.closeShop();
      this.phase = "playing";
    })();
  }

  private openShop(): void {
    this.phase = "shop";
    this.audio.sfx("ui");
    this.ui.showShop(net.room.money, this.world.built, () => {
      this.ui.closeShop();
      this.phase = "playing";
    });
  }

  private startWork(): void {
    if (this.stamina < GAME.WORK_STAMINA) {
      this.audio.sfx("error");
      this.ui.toast("Слишком устал. Поспи в палатке!");
      return;
    }
    this.phase = "work";
    const dirs = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
    this.workSeq = Array.from({ length: 5 }, () => dirs[Math.floor(Math.random() * 4)]);
    this.workProgress = 0;
    this.workTimer = this.workTotal;
    this.audio.sfx("ui");
    this.ui.showWork(
      (dir) => this.workKey(dir),
      () => { this.ui.closeWork(); this.phase = "playing"; }
    );
    this.ui.setWorkKeys(this.workSeq, 0);
  }

  private workKey(dir: string): void {
    if (this.phase !== "work") return;
    const expected = this.workSeq[this.workProgress];
    if (dir === expected) {
      this.audio.sfx("work");
      this.ui.markWorkKey(true, this.workProgress);
      this.workProgress++;
      if (this.workProgress >= this.workSeq.length) {
        this.completeWork(true);
      }
    } else {
      this.audio.sfx("error");
      this.ui.markWorkKey(false, this.workProgress);
      this.workProgress++;
      if (this.workProgress >= this.workSeq.length) this.completeWork(false);
    }
  }

  private completeWork(perfect: boolean): void {
    this.payWork(perfect ? GAME.WORK_PAY : Math.floor(GAME.WORK_PAY / 2));
    this.ui.closeWork();
    this.phase = "playing";
  }

  private payWork(pay: number): void {
    this.stamina = Math.max(0, this.stamina - GAME.WORK_STAMINA);
    this.myEarned += pay;
    void net.earn(pay).then(() => {
      this.audio.sfx("coin");
      this.ui.toast(`+$${pay} за смену`);
    });
  }

  private sleep(): void {
    this.audio.sfx("sleep");
    this.ui.fade(true);
    window.setTimeout(() => {
      this.stamina = GAME.MAX_STAMINA;
      this.ui.fade(false);
      this.ui.toast("Выносливость восстановлена");
    }, 700);
  }

  // ---------- Главный апдейт ----------
  private update(dt: number): void {
    this.clock += dt;

    if (this.phase === "playing") {
      this.dayProgress += dt / GAME.DAY_LENGTH;
      if (this.dayProgress >= 1) {
        this.dayProgress -= 1;
        this.day++;
        this.audio.sfx("day");
        this.ui.toast(`День ${this.day} из ${GAME.FINAL_DAY}`);
        if (net.online && this.day !== this.lastDayPush) {
          this.lastDayPush = this.day;
          void net.pushDay(this.day);
        }
        if (this.day >= GAME.FINAL_DAY) {
          this.asteroidStrike();
        }
      }

      const look = this.input.consumeLook();
      this.camYaw += look.yaw;
      this.camPitch = Math.max(0.08, Math.min(1.1, this.camPitch + look.pitch));
      this.player.update(dt, this.input, this.camYaw);

      if (this.player.anim === "walk") {
        this.stepT += dt;
        if (this.stepT > 0.34) { this.stepT = 0; this.audio.sfx("step"); }
      }

      const zone = this.zoneNear();
      const prompt = this.promptFor(zone);
      this.ui.setPrompt(prompt);
      const interactHeld = this.input.isHeld("KeyE") || this.inputHeld("KeyE");
      if (zone?.id === "pit") {
        if (interactHeld && this.digCooldown <= 0) {
          if (this.stamina >= GAME.DIG_STAMINA) {
            this.doDig();
          } else {
            this.audio.sfx("error");
            this.digCooldown = 1;
            this.ui.toast("Нет сил. Поспи в палатке!");
          }
        }
      }
      if (this.input.consumeAction("KeyE")) {
        if (zone?.id === "truck") this.startWork();
        else if (zone?.id === "shop") this.openShop();
        else if (zone?.id === "tent") this.sleep();
      }

      if (this.player.anim === "idle") {
        this.stamina = Math.min(GAME.MAX_STAMINA, this.stamina + GAME.IDLE_REGEN * dt);
      }
      this.digCooldown -= dt;

      if (this.player.anim === "dig" && this.playerModel()) {
        const mdl = this.playerModel()!;
        mdl.rotation.x = 0.45 + Math.sin(this.clock * 9) * 0.18;
      } else if (this.playerModel() && this.player.anim !== "work") {
        const mdl = this.playerModel()!;
        mdl.rotation.x *= Math.max(0, 1 - dt * 8);
      }

      this.syncTimer -= dt;
      if (this.syncTimer <= 0) {
        this.syncTimer = GAME.SYNC_MS / 1000;
        void net.pushPlayer(
          this.player.pos.x, this.player.pos.y, this.player.pos.z,
          this.player.ry, this.player.anim, this.myDigs, this.myEarned
        );
        if (this.pendingDigs > 0) {
          const n = this.pendingDigs;
          this.pendingDigs = 0;
          for (let i = 0; i < n; i++) void net.dig();
        }
      }
    }

    if (this.phase === "work") {
      this.workTimer -= dt;
      this.ui.setWorkTimer(this.workTimer / this.workTotal);
      for (const d of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
        if (this.input.consumeAction(d)) this.workKey(d);
      }
      if (this.input.consumeAction("Escape")) { this.ui.closeWork(); this.phase = "playing"; }
      if (this.workTimer <= 0 && this.phase === "work") {
        this.ui.closeWork();
        this.phase = "playing";
        if (this.workProgress >= 3) this.payWork(Math.floor(GAME.WORK_PAY / 2));
        else this.ui.toast("Смена провалена — ничего не заработал");
      }
    }

    if (this.input.consumeAction("Space") && this.phase === "title") {
      this.startSolo(this.savedName());
    }

    if (this.input.consumeAction("Escape")) {
      if (this.phase === "playing") this.pause();
      else if (this.phase === "paused") this.resume();
      else if (this.phase === "shop") { this.ui.closeShop(); this.phase = "playing"; }
    }

    for (const rp of this.remotes.values()) rp.update(dt);

    this.particles.update(dt);

    if (this.phase === "playing" || this.phase === "shop" || this.phase === "work") {
      this.ui.setHud(this.day, net.room.money, this.stamina, net.online ? `Комната: ${net.code}` : "", net.online);
    }

    this.shake = Math.max(0, this.shake - dt * 1.4);
  }

  private savedName(): string {
    try { return localStorage.getItem("bunker365.name") ?? "Строитель"; } catch { return "Строитель"; }
  }

  private inputHeld(code: string): boolean {
    return this.input.actions.has(code);
  }

  private playerModel(): THREE.Group | null {
    return this.player.group.children[0] as THREE.Group | undefined ?? null;
  }

  private doDig(): void {
    this.digCooldown = 0.55;
    this.stamina -= GAME.DIG_STAMINA;
    this.myDigs++;
    this.pendingDigs++;
    this.player.setAnim("dig");
    window.setTimeout(() => { if (this.player.anim === "dig") this.player.setAnim("idle"); }, 400);
    this.audio.sfx("dig");
    this.player.toolPos(this.tmpV);
    this.particles.burstDirt(this.tmpV, 12);
    this.shake = Math.max(this.shake, 0.08);
  }

  private promptFor(zone: ZoneSpec | null): string | null {
    if (!zone) return null;
    switch (zone.id) {
      case "pit":
        return this.world.built.has("pit") ? "Зона стройки — покупай модули у прилавка" : "Жми E — копать котлован";
      case "truck": return "E — работать смену (заработать $)";
      case "shop": return "E — магазин стройматериалов";
      case "tent": return "E — поспать (восстановить силы)";
    }
    return null;
  }

  private asteroidStrike(): void {
    if (this.phase === "end") return;
    const allBuilt = ["pit", "concrete", "roof", "door", "generator", "supplies"].every((m) =>
      this.world.built.has(m)
    );
    this.audio.sfx("explosion");
    this.shake = 2.2;
    this.particles.burstSmoke(new THREE.Vector3(0, 6, 0), 60, 10);
    this.ui.fade(true);
    window.setTimeout(() => {
      this.ui.fade(false);
      this.finish(allBuilt);
    }, 2200);
    this.phase = "end";
  }

  private finish(won: boolean): void {
    this.phase = "end";
    this.audio.sfx(won ? "win" : "lose");
    const stats = [{ name: net.playerName, digs: this.myDigs, earned: this.myEarned }];
    void net.finish(won).then((players) => {
      if (players.length > 0) {
        stats.length = 0;
        for (const p of players) stats.push({ name: p.name, digs: p.digs, earned: p.earned });
      }
      this.ui.showEnd(won, stats, net.code, net.online);
    });
    if (!net.online) this.ui.showEnd(won, stats, net.code, false);
  }

  private pause(): void {
    this.phase = "paused";
    this.ui.showPause(this.audio.muted);
  }

  private resume(): void {
    if (this.phase === "lobby") {
      this.beginPlay();
      return;
    }
    this.phase = "playing";
    this.ui.closeShop();
  }

  private quitToTitle(): void {
    this.phase = "title";
    this.ui.showTitle();
    this.ui.hideHud();
  }

  private restart(): void {
    location.reload();
  }

  // ---------- Рендер ----------
  private render(): void {
    const night = this.dayProgress < 0.22 ? (0.22 - this.dayProgress) / 0.12 : this.dayProgress > 0.82 ? (this.dayProgress - 0.82) / 0.12 : 0;
    const nightClamped = Math.max(0, Math.min(1, night));
    this.world.updateSky(nightClamped, Math.min(1, this.dayProgress / 0.82), this.clock);
    this.world.setLampOn(nightClamped > 0.4);
    this.audio.setNight(nightClamped);
    const fogDay = new THREE.Color(0xcfe8f5);
    const fogNight = new THREE.Color(0x0a1020);
    (this.scene.fog as THREE.Fog).color.copy(fogDay.lerp(fogNight, nightClamped));

    const dist = 8.5;
    const px = this.player.pos.x;
    const pz = this.player.pos.z;
    const cx = px + Math.sin(this.camYaw) * Math.cos(this.camPitch) * dist;
    const cz = pz + Math.cos(this.camYaw) * Math.cos(this.camPitch) * dist;
    const cy = 1.2 + Math.sin(this.camPitch) * dist;
    this.camera.position.set(cx, cy, cz);
    const look = this.tmpV.set(px, 1.2, pz);
    if (this.shake > 0) {
      look.x += (Math.random() - 0.5) * this.shake * 0.6;
      look.y += (Math.random() - 0.5) * this.shake * 0.6;
    }
    this.camera.lookAt(look);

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
    window.removeEventListener("resize", this.onResize);
    window.__GAME_READY__ = false;
    window.__gameProbe = undefined;
    this.renderer.dispose();
  }
}
