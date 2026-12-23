/**
 * ui.ts — весь DOM-интерфейс игры (титул, лобби, HUD, магазин, мини-игра, пауза, финал).
 * Рисуется поверх canvas в #ui-overlay; обновления идут напрямую в DOM, без React.
 */

import { MODULE_INFO, MODULE_ORDER, type ModuleId } from "@contracts/types";
import { GAME } from "./config";

export interface UiCallbacks {
  onSolo(name: string): void;
  onCreate(name: string): void;
  onJoin(code: string, name: string): void;
  onBuy(module: ModuleId): void;
  onResume(): void;
  onQuit(): void;
  onRestart(): void;
  onMute(): boolean;
}

const CSS = `
#ui-overlay { position:absolute; inset:0; pointer-events:none; font-family: system-ui, -apple-system, sans-serif; overflow:hidden; }
.bk-screen { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; pointer-events:auto; background:rgba(5,8,14,0.82); backdrop-filter: blur(6px); z-index:30; padding:20px; }
.bk-title { font-size: clamp(34px, 7vw, 64px); font-weight:900; color:#ffd166; letter-spacing:2px; text-shadow:0 4px 24px rgba(255,209,102,.35); margin:0; text-align:center; }
.bk-sub { color:#9fb4c7; font-size:clamp(14px,2.4vw,18px); margin:10px 0 26px; text-align:center; max-width:560px; line-height:1.5; }
.bk-row { display:flex; gap:10px; flex-wrap:wrap; justify-content:center; }
.bk-input { background:#101826; border:1px solid #2c3d55; color:#e8f0f8; border-radius:10px; padding:13px 16px; font-size:16px; min-width:200px; outline:none; }
.bk-input:focus { border-color:#ffd166; }
.bk-btn { pointer-events:auto; cursor:pointer; border:none; border-radius:12px; padding:14px 26px; font-size:16px; font-weight:700; color:#08131f; background:#ffd166; min-height:48px; transition:transform .12s ease, background .12s ease; }
.bk-btn:hover { transform:translateY(-2px); background:#ffdd88; }
.bk-btn:active { transform:translateY(0); }
.bk-btn:disabled { opacity:.45; cursor:not-allowed; transform:none; }
.bk-btn.secondary { background:#223349; color:#cfe0f0; }
.bk-btn.secondary:hover { background:#2d4260; }
.bk-btn.danger { background:#a33; color:#fff; }
.bk-panel { background:#0d1520; border:1px solid #223349; border-radius:16px; padding:22px; max-width:520px; width:100%; display:flex; flex-direction:column; gap:12px; }
.bk-label { color:#7d93a8; font-size:13px; text-transform:uppercase; letter-spacing:1px; }
.bk-error { color:#ff7b72; font-size:14px; min-height:18px; text-align:center; }
.bk-code { font-size:40px; font-weight:900; color:#7ee787; letter-spacing:8px; text-align:center; }
.bk-hud { position:absolute; top:calc(10px + env(safe-area-inset-top)); left:calc(12px + env(safe-area-inset-left)); display:flex; flex-direction:column; gap:8px; z-index:10; }
.bk-day { background:rgba(8,14,22,.72); border:1px solid rgba(255,209,102,.4); border-radius:14px; padding:10px 16px; color:#fff; }
.bk-day-num { font-size:30px; font-weight:900; color:#ffd166; line-height:1; }
.bk-day-label { font-size:11px; color:#9fb4c7; letter-spacing:1px; }
.bk-money { background:rgba(8,14,22,.72); border:1px solid rgba(126,231,135,.4); border-radius:14px; padding:8px 16px; color:#7ee787; font-size:22px; font-weight:800; }
.bk-stamina { position:absolute; bottom:calc(18px + env(safe-area-inset-bottom)); left:calc(12px + env(safe-area-inset-left)); width:180px; height:14px; background:rgba(8,14,22,.72); border:1px solid #2c3d55; border-radius:8px; overflow:hidden; z-index:10; }
.bk-stamina-fill { height:100%; background:linear-gradient(90deg,#4cd07d,#a8e063); width:100%; transition:width .2s; }
.bk-prompt { position:absolute; bottom:calc(90px + env(safe-area-inset-bottom)); left:50%; transform:translateX(-50%); background:rgba(8,14,22,.85); border:1px solid #ffd166; color:#ffd166; border-radius:12px; padding:10px 20px; font-size:16px; font-weight:700; z-index:10; white-space:nowrap; }
.bk-room { position:absolute; top:calc(10px + env(safe-area-inset-top)); right:calc(12px + env(safe-area-inset-right)); background:rgba(8,14,22,.72); border:1px solid #2c3d55; border-radius:12px; padding:8px 14px; color:#cfe0f0; font-size:13px; text-align:right; z-index:10; }
.bk-modules { position:absolute; top:calc(10px + env(safe-area-inset-top)); left:50%; transform:translateX(-50%); background:rgba(8,14,22,.72); border:1px solid #2c3d55; border-radius:12px; padding:8px 14px; color:#cfe0f0; font-size:12px; z-index:10; display:flex; gap:10px; }
.bk-mod { display:flex; align-items:center; gap:5px; }
.bk-mod-dot { width:10px; height:10px; border-radius:50%; background:#33475f; }
.bk-mod.done .bk-mod-dot { background:#7ee787; }
.bk-mod span:last-child { color:#7d93a8; }
.bk-interact { position:absolute; bottom:calc(24px + env(safe-area-inset-bottom)); right:calc(20px + env(safe-area-inset-right)); width:84px; height:84px; border-radius:50%; background:rgba(255,209,102,.92); color:#08131f; font-size:32px; font-weight:900; border:none; z-index:12; pointer-events:auto; display:none; }
.bk-toast { position:absolute; top:22%; left:50%; transform:translateX(-50%); background:rgba(8,14,22,.9); border:1px solid #ffd166; color:#ffd166; padding:10px 22px; border-radius:12px; font-size:17px; font-weight:700; z-index:20; opacity:0; transition:opacity .25s; pointer-events:none; }
.bk-fade { position:absolute; inset:0; background:#000; opacity:0; pointer-events:none; transition:opacity .6s; z-index:25; }
.bk-shop-item { display:flex; justify-content:space-between; align-items:center; gap:10px; background:#101826; border:1px solid #223349; border-radius:12px; padding:12px 14px; }
.bk-shop-item.locked { opacity:.5; }
.bk-shop-item.done { opacity:.55; border-color:#2f5d3a; }
.bk-shop-info b { color:#e8f0f8; display:block; font-size:15px; }
.bk-shop-info span { color:#7d93a8; font-size:12px; }
.bk-shop-buy { background:#7ee787; border:none; border-radius:10px; padding:10px 16px; font-weight:800; color:#08131f; cursor:pointer; min-height:44px; }
.bk-shop-buy:disabled { background:#33475f; color:#7d93a8; cursor:not-allowed; }
.bk-work { display:flex; flex-direction:column; align-items:center; gap:18px; }
.bk-work-seq { display:flex; gap:10px; }
.bk-key { width:56px; height:56px; border-radius:12px; background:#101826; border:2px solid #2c3d55; color:#cfe0f0; font-size:24px; font-weight:900; display:flex; align-items:center; justify-content:center; }
.bk-key.ok { border-color:#7ee787; color:#7ee787; }
.bk-key.bad { border-color:#ff7b72; color:#ff7b72; }
.bk-key.now { border-color:#ffd166; color:#ffd166; box-shadow:0 0 14px rgba(255,209,102,.5); }
.bk-work-timer { width:260px; height:10px; background:#101826; border-radius:6px; overflow:hidden; }
.bk-work-timer-fill { height:100%; background:#ffd166; }
.bk-stats { width:100%; border-collapse:collapse; }
.bk-stats td { padding:8px 10px; border-bottom:1px solid #1c2a3d; color:#cfe0f0; font-size:14px; }
.bk-stats td:last-child { text-align:right; color:#ffd166; font-weight:700; }
.bk-hint { color:#5d7190; }
@media (max-width:600px){ .bk-modules { display:none; } }
`;

export class GameUI {
  private root: HTMLElement;
  private cb: UiCallbacks;
  private els: Record<string, HTMLElement> = {};
  private toastTimer = 0;

  constructor(overlay: HTMLElement, callbacks: UiCallbacks) {
    this.root = overlay;
    this.cb = callbacks;
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    this.buildHud();
  }

  private el(tag: string, cls: string, parent: HTMLElement, text = ""): HTMLElement {
    const e = document.createElement(tag);
    e.className = cls;
    if (text) e.textContent = text;
    parent.appendChild(e);
    return e;
  }

  // ---------- Титул / лобби ----------
  showTitle(): void {
    this.clearScreens();
    const s = this.el("div", "bk-screen", this.root);
    this.el("h1", "bk-title", s, "БУНКЕР: 365");
    this.el(
      "p",
      "bk-sub",
      s,
      "Через 365 дней на Землю упадёт астероид. У вас есть лопата, старая работа и участок у леса. Постройте бункер — в одиночку или с другом."
    );
    const panel = this.el("div", "bk-panel", s);
    this.el("div", "bk-label", panel, "Твоё имя");
    const nameInput = this.el("input", "bk-input", panel) as HTMLInputElement;
    nameInput.placeholder = "Строитель";
    nameInput.maxLength = 16;
    nameInput.value = this.getSavedName();
    const err = this.el("div", "bk-error", panel);
    const row1 = this.el("div", "bk-row", panel);
    const solo = this.el("button", "bk-btn", row1, "Одиночная игра") as HTMLButtonElement;
    const create = this.el("button", "bk-btn secondary", row1, "Создать комнату") as HTMLButtonElement;
    const row2 = this.el("div", "bk-row", panel);
    const codeInput = this.el("input", "bk-input", row2) as HTMLInputElement;
    codeInput.placeholder = "Код комнаты";
    codeInput.maxLength = 5;
    codeInput.style.textTransform = "uppercase";
    const join = this.el("button", "bk-btn secondary", row2, "Войти") as HTMLButtonElement;
    this.el("p", "bk-sub", s, "WASD — движение · E — действие · Мышь — камера · Esc — пауза");

    const name = () => nameInput.value.trim() || "Строитель";
    solo.onclick = () => { this.saveName(name()); this.cb.onSolo(name()); };
    create.onclick = () => { this.saveName(name()); this.setBusy(create, true); this.cb.onCreate(name()); };
    join.onclick = () => {
      const code = codeInput.value.trim().toUpperCase();
      if (code.length < 4) { err.textContent = "Введи код комнаты (4–5 символов)"; return; }
      this.saveName(name());
      this.setBusy(join, true);
      this.cb.onJoin(code, name());
    };
  }

  titleError(msg: string): void {
    const err = this.root.querySelector(".bk-error");
    if (err) err.textContent = msg;
    this.root.querySelectorAll(".bk-btn").forEach((b) => this.setBusy(b as HTMLButtonElement, false));
  }

  private getSavedName(): string {
    try { return localStorage.getItem("bunker365.name") ?? ""; } catch { return ""; }
  }
  private saveName(n: string): void {
    try { localStorage.setItem("bunker365.name", n); } catch { /* ignore */ }
  }
  private setBusy(b: HTMLButtonElement, busy: boolean): void {
    b.disabled = busy;
    if (!busy && b.textContent?.includes("…")) b.textContent = b.textContent.replace("…", "");
  }

  showLobby(code: string): void {
    this.clearScreens();
    const s = this.el("div", "bk-screen", this.root);
    this.el("h2", "bk-title", s, "КОМНАТА СОЗДАНА");
    this.el("p", "bk-sub", s, "Скажи другу код — пусть войдёт с главного экрана:");
    this.el("div", "bk-code", s, code);
    const status = this.el("p", "bk-sub", s, "Ждём друга…");
    const row = this.el("div", "bk-row", s);
    const start = this.el("button", "bk-btn", row, "Начать вдвоём / одному") as HTMLButtonElement;
    start.onclick = () => this.cb.onResume();
    this.els.lobbyStatus = status;
  }

  lobbyFriendJoined(name: string): void {
    if (this.els.lobbyStatus) this.els.lobbyStatus.textContent = `${name} в комнате! Можно начинать.`;
  }

  // ---------- HUD ----------
  private buildHud(): void {
    const hud = this.el("div", "bk-hud", this.root);
    const day = this.el("div", "bk-day", hud);
    this.els.dayNum = this.el("div", "bk-day-num", day, "1");
    this.el("div", "bk-day-label", day, "ДЕНЬ / 365");
    this.els.money = this.el("div", "bk-money", hud, "$120");

    const mods = this.el("div", "bk-modules", this.root);
    for (const m of MODULE_ORDER) {
      const item = this.el("div", `bk-mod bk-mod-${m}`, mods);
      this.el("div", "bk-mod-dot", item);
      this.el("span", "", item, MODULE_INFO[m].name);
    }

    this.els.room = this.el("div", "bk-room", this.root, "");
    this.els.stamina = this.el("div", "bk-stamina", this.root);
    this.els.staminaFill = this.el("div", "bk-stamina-fill", this.els.stamina);
    this.els.prompt = this.el("div", "bk-prompt", this.root, "");
    this.els.prompt.style.display = "none";
    this.els.toast = this.el("div", "bk-toast", this.root);
    this.els.fade = this.el("div", "bk-fade", this.root);
    this.els.interact = this.el("button", "bk-interact", this.root, "E") as HTMLButtonElement;
    this.els.interact.addEventListener("touchstart", (e) => { e.preventDefault(); this.onInteractTouch?.(); }, { passive: false });
    this.els.interact.addEventListener("mousedown", () => this.onInteractTouch?.());
    this.hideHud();
  }

  onInteractTouch: (() => void) | null = null;

  showHud(): void {
    (this.root.querySelector(".bk-hud") as HTMLElement)!.style.display = "";
    (this.root.querySelector(".bk-modules") as HTMLElement)!.style.display = "";
    (this.els.stamina as HTMLElement).style.display = "";
    (this.els.room as HTMLElement).style.display = "";
  }
  hideHud(): void {
    (this.root.querySelector(".bk-hud") as HTMLElement)!.style.display = "none";
    (this.root.querySelector(".bk-modules") as HTMLElement)!.style.display = "none";
    (this.els.stamina as HTMLElement).style.display = "none";
    (this.els.room as HTMLElement).style.display = "none";
    (this.els.prompt as HTMLElement).style.display = "none";
  }

  setHud(day: number, money: number, stamina: number, roomLabel: string, online: boolean): void {
    this.els.dayNum.textContent = String(day);
    this.els.money.textContent = `$${money}`;
    (this.els.staminaFill as HTMLElement).style.width = `${Math.max(0, Math.min(100, stamina))}%`;
    this.els.room.innerHTML = online
      ? `${roomLabel}<br><span style="color:#7ee787">● онлайн-кооп</span>`
      : `<span style="color:#ffb04d">● одиночный режим</span>`;
  }

  setModules(built: ReadonlySet<string>): void {
    for (const m of MODULE_ORDER) {
      const item = this.root.querySelector(`.bk-mod-${m}`);
      if (item) item.classList.toggle("done", built.has(m));
    }
  }

  setPrompt(text: string | null): void {
    const p = this.els.prompt as HTMLElement;
    if (text) { p.textContent = text; p.style.display = ""; } else p.style.display = "none";
  }

  showInteractButton(show: boolean): void {
    (this.els.interact as HTMLElement).style.display = show ? "block" : "none";
  }

  toast(text: string): void {
    const t = this.els.toast as HTMLElement;
    t.textContent = text;
    t.style.opacity = "1";
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { t.style.opacity = "0"; }, 1800);
  }

  fade(on: boolean): void {
    (this.els.fade as HTMLElement).style.opacity = on ? "1" : "0";
  }

  // ---------- Магазин ----------
  showShop(money: number, built: ReadonlySet<string>, onClose: () => void): void {
    const existing = this.root.querySelector(".bk-shop");
    if (existing) existing.remove();
    const s = this.el("div", "bk-screen", this.root);
    s.style.background = "rgba(5,8,14,0.7)";
    const panel = this.el("div", "bk-panel", s);
    const head = this.el("div", "", panel);
    head.style.cssText = "display:flex;justify-content:space-between;align-items:center;";
    this.el("h2", "", head, "🏗 Стройматериалы").style.cssText = "margin:0;color:#ffd166;";
    this.el("span", "", head, `Общая касса: $${money}`).style.color = "#7ee787";
    for (const m of MODULE_ORDER) {
      if (m === "pit") continue;
      const info = MODULE_INFO[m];
      const item = this.el("div", `bk-shop-item ${built.has(m) ? "done" : ""}`, panel);
      const wrap = this.el("div", "bk-shop-info", item);
      this.el("b", "", wrap, info.name);
      this.el("span", "", wrap, info.desc);
      const buy = this.el("button", "bk-shop-buy", item, built.has(m) ? "Построено" : `$${info.cost}`) as HTMLButtonElement;
      buy.disabled = built.has(m) || money < info.cost;
      buy.onclick = () => this.cb.onBuy(m);
    }
    const close = this.el("button", "bk-btn secondary", panel, "Закрыть") as HTMLButtonElement;
    close.onclick = onClose;
    this.els.shop = s;
  }

  closeShop(): void {
    this.els.shop?.remove();
    this.els.shop = undefined as never;
  }

  // ---------- Мини-игра: смена на работе ----------
  showWork(onKey: (dir: string) => void, onDone: () => void): void {
    this.clearScreens();
    const s = this.el("div", "bk-screen", this.root);
    s.style.background = "rgba(5,8,14,0.55)";
    const panel = this.el("div", "bk-panel bk-work", s);
    this.el("h2", "", panel, "Смена на работе").style.cssText = "margin:0;color:#ffd166;";
    this.el("p", "bk-sub", panel, "Нажимай стрелки в нужном порядке, пока не кончилось время!");
    const seq = this.el("div", "bk-work-seq", panel);
    const timer = this.el("div", "bk-work-timer", panel);
    const fill = this.el("div", "bk-work-timer-fill", timer);
    this.els.workSeq = seq;
    this.els.workFill = fill;
    this.els.workScreen = s;
    const abort = this.el("button", "bk-btn secondary", panel, "Сбежать с работы") as HTMLButtonElement;
    abort.onclick = onDone;
    this.onWorkKey = onKey;
  }

  onWorkKey: ((dir: string) => void) | null = null;

  setWorkKeys(keys: string[], progress: number): void {
    const seq = this.els.workSeq;
    if (!seq) return;
    seq.innerHTML = "";
    const arrows: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
    keys.forEach((k, i) => {
      const cls = i < progress ? "bk-key ok" : i === progress ? "bk-key now" : "bk-key";
      this.el("div", cls, seq, arrows[k] ?? k);
    });
  }

  markWorkKey(ok: boolean, index: number): void {
    const seq = this.els.workSeq;
    if (!seq) return;
    const keys = seq.children;
    if (keys[index]) {
      keys[index].className = `bk-key ${ok ? "ok" : "bad"}`;
    }
  }

  setWorkTimer(frac: number): void {
    if (this.els.workFill) (this.els.workFill as HTMLElement).style.width = `${Math.max(0, frac * 100)}%`;
  }

  closeWork(): void {
    this.els.workScreen?.remove();
    this.els.workScreen = undefined as never;
    this.onWorkKey = null;
  }

  // ---------- Пауза ----------
  showPause(muted: boolean): void {
    this.clearScreens();
    const s = this.el("div", "bk-screen", this.root);
    this.el("h2", "bk-title", s, "ПАУЗА");
    const row = this.el("div", "bk-row", s);
    const resume = this.el("button", "bk-btn", row, "Продолжить") as HTMLButtonElement;
    const mute = this.el("button", "bk-btn secondary", row, muted ? "🔊 Включить звук" : "🔇 Выключить звук") as HTMLButtonElement;
    const quit = this.el("button", "bk-btn danger", row, "Выйти в меню") as HTMLButtonElement;
    resume.onclick = () => this.cb.onResume();
    mute.onclick = () => { const m = this.cb.onMute(); mute.textContent = m ? "🔊 Включить звук" : "🔇 Выключить звук"; };
    quit.onclick = () => this.cb.onQuit();
  }

  // ---------- Финал ----------
  showEnd(win: boolean, stats: { name: string; digs: number; earned: number }[], roomCode: string, online: boolean): void {
    this.clearScreens();
    this.hideHud();
    const s = this.el("div", "bk-screen", this.root);
    this.el("h1", "bk-title", s, win ? "ВЫ ВЫЖИЛИ" : "КОНЕЦ СВЕТА");
    this.el(
      "p",
      "bk-sub",
      s,
      win
        ? "Астероид ударил, но бункер выстоял. Дверь откроется через 10 лет. Вам есть что вспомнить — и кому сказать спасибо."
        : "Астероид ударил, а бункер не был готов. Ударная волна не оставила шансов. В следующий раз стройте вместе и быстрее."
    );
    const panel = this.el("div", "bk-panel", s);
    const table = this.el("table", "bk-stats", panel);
    for (const st of stats) {
      const tr = this.el("tr", "", table);
      this.el("td", "", tr, st.name);
      this.el("td", "", tr, `копаний: ${st.digs} · заработано: $${st.earned}`);
    }
    if (!online) this.el("p", "bk-sub", panel, "Одиночный режим — прогресс не синхронизировался с сервером.");
    const row = this.el("div", "bk-row", panel);
    const again = this.el("button", "bk-btn", row, "Играть снова") as HTMLButtonElement;
    const menu = this.el("button", "bk-btn secondary", row, "В меню") as HTMLButtonElement;
    again.onclick = () => this.cb.onRestart();
    menu.onclick = () => this.cb.onQuit();
  }

  private clearScreens(): void {
    this.root.querySelectorAll(".bk-screen").forEach((e) => e.remove());
  }

  /** Закрыть все полноэкранные панели (вызывается при переходе в игру) */
  closeAllScreens(): void {
    this.clearScreens();
  }
}
