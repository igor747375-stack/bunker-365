/**
 * ui.ts — весь интерфейс симулятора (DOM поверх canvas, без React-перерисовок).
 * Экраны: титул, HUD (часы/погода/деньги/подозрение/износ/питание), магазин с живыми ценами,
 * рабочая смена, сон, события, пауза, финал. Мобильные кнопки — отдельно.
 */

import type { ModuleId } from "@contracts/types";
import type { PriceList } from "./net";

export interface UiCallbacks {
  onCreate(name: string): void;
  onJoin(code: string, name: string): void;
  onBuyModule(m: ModuleId): void;
  onBuyItem(id: "shovel" | "bread" | "stew" | "water"): void;
  onResume(): void;
  onQuit(): void;
  onTimeScale(idx: number): void;
  onSleep(): void;
  onWorkStart(): void;
  onWorkKey(k: string): void;
  onMute(): void;
  onAction(): void; // контекстная кнопка (E / копать / спать)
  onShopTab(tab: "build" | "food"): void;
}

export interface HudState {
  day: number;
  hour: number; // 0–24
  money: number;
  hunger: number; // 0–100
  thirst: number;
  energy: number;
  stamina: number;
  suspicion: number; // 0–100
  shovelWear: number; // 0–100
  hasShovel: boolean;
  rain: boolean;
  timeScaleIdx: number;
  pitDepth: number;
  pitReady: boolean;
  inflation: number;
  roomCode: string;
  online: boolean;
  prompt: string;
  actionLabel: string;
  canSleep: boolean;
}

export interface ModuleRow {
  id: ModuleId;
  name: string;
  desc: string;
  cost: number;
  built: boolean;
  canBuild: boolean; // очередь соблюдена и есть деньги
}

const css = `
#bk-root{position:absolute;inset:0;pointer-events:none;font-family:system-ui,'Segoe UI',sans-serif;color:#e8e6df;overflow:hidden}
#bk-root *{box-sizing:border-box;user-select:none;-webkit-user-select:none}
.bk-screen{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:auto;background:radial-gradient(ellipse at 50% 35%,rgba(10,16,26,.88),rgba(4,7,12,.96));backdrop-filter:blur(3px)}
.bk-hidden{display:none!important}
.bk-title{font-size:clamp(38px,7vw,72px);font-weight:900;letter-spacing:.06em;color:#ffd166;text-shadow:0 0 34px rgba(255,180,60,.35),0 3px 0 #7a4a12;margin:0}
.bk-sub{font-size:clamp(13px,1.6vw,17px);color:#9fb3c8;margin:10px 0 26px;text-align:center;max-width:640px;line-height:1.55}
.bk-panel{background:rgba(13,20,30,.92);border:1px solid #2a3a4d;border-radius:14px;padding:22px 26px;box-shadow:0 18px 60px rgba(0,0,0,.55);max-width:min(92vw,520px)}
.bk-input{width:100%;padding:11px 13px;margin:6px 0;border-radius:9px;border:1px solid #33465c;background:#0b121c;color:#e8e6df;font-size:15px;outline:none}
.bk-input:focus{border-color:#ffd166}
.bk-btn{pointer-events:auto;cursor:pointer;border:none;border-radius:10px;padding:12px 20px;font-size:15px;font-weight:700;color:#1a1408;background:linear-gradient(180deg,#ffd166,#f0a840);box-shadow:0 4px 0 #a06a1c,0 8px 18px rgba(0,0,0,.4);transition:transform .08s}
.bk-btn:hover{transform:translateY(-1px)}
.bk-btn:active{transform:translateY(2px);box-shadow:0 1px 0 #a06a1c}
.bk-btn:disabled{filter:grayscale(.8) brightness(.7);cursor:not-allowed;transform:none}
.bk-btn2{background:linear-gradient(180deg,#3d526b,#2b3c50);color:#dbe7f3;box-shadow:0 4px 0 #16222f,0 8px 18px rgba(0,0,0,.4)}
.bk-row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:12px}
.bk-hint{font-size:12px;color:#5f7288;margin-top:14px;line-height:1.7;text-align:center}
.bk-err{color:#ff7a7a;font-size:13px;min-height:18px;margin-top:6px;text-align:center}
/* HUD */
#bk-hud{position:absolute;inset:0;pointer-events:none}
.bk-hudbox{position:absolute;background:rgba(8,13,20,.72);border:1px solid rgba(90,120,150,.25);border-radius:10px;padding:8px 12px;backdrop-filter:blur(2px)}
#bk-clock{top:12px;left:12px;font-size:14px;line-height:1.5;min-width:150px}
#bk-clock .bk-day{color:#ffd166;font-weight:800;font-size:16px}
#bk-money{top:12px;right:12px;text-align:right;font-size:15px}
#bk-money .bk-cash{color:#8be28b;font-weight:800;font-size:19px}
#bk-money .bk-inf{color:#c98;color:#c9885f;font-size:11px}
#bk-vitals{bottom:14px;left:12px;width:210px}
.bk-bar{height:9px;border-radius:5px;background:rgba(255,255,255,.1);margin:5px 0 2px;overflow:hidden}
.bk-bar>i{display:block;height:100%;border-radius:5px;transition:width .25s}
.bk-barlbl{display:flex;justify-content:space-between;font-size:10.5px;color:#aebccb;letter-spacing:.04em}
#bk-status{top:12px;left:50%;transform:translateX(-50%);text-align:center;font-size:12.5px;line-height:1.6;min-width:220px}
#bk-status .bk-susp{color:#ffb454}
#bk-prompt{bottom:96px;left:50%;transform:translateX(-50%);text-align:center;font-size:15px;text-shadow:0 2px 6px #000;background:rgba(8,13,20,.6);padding:8px 18px;border-radius:10px}
#bk-timescale{position:absolute;bottom:14px;right:12px;display:flex;gap:6px;pointer-events:auto}
.bk-tbtn{cursor:pointer;width:42px;height:34px;border-radius:8px;border:1px solid #33465c;background:rgba(13,20,30,.85);color:#cfe0ee;font-size:15px}
.bk-tbtn.on{background:#ffd166;color:#1a1408;border-color:#ffd166;font-weight:800}
#bk-mute{position:absolute;top:64px;right:12px;cursor:pointer;width:38px;height:34px;border-radius:8px;border:1px solid #33465c;background:rgba(13,20,30,.85);color:#cfe0ee;font-size:16px;pointer-events:auto}
#bk-action{position:absolute;bottom:110px;right:18px;width:86px;height:86px;border-radius:50%;border:2px solid #ffd166;background:rgba(20,26,16,.8);color:#ffd166;font-size:13px;font-weight:800;pointer-events:auto;display:none}
#bk-toast{position:absolute;top:110px;left:50%;transform:translateX(-50%);background:rgba(15,22,32,.94);border:1px solid #3a4f66;border-left:4px solid #ffd166;border-radius:9px;padding:11px 18px;font-size:14px;max-width:min(90vw,520px);opacity:0;transition:opacity .3s;pointer-events:none}
#bk-event{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(12,18,28,.97);border:1px solid #4a5f78;border-top:4px solid #ff8c42;border-radius:12px;padding:20px 26px;max-width:min(92vw,460px);pointer-events:auto;box-shadow:0 24px 70px rgba(0,0,0,.7)}
#bk-event h3{margin:0 0 8px;color:#ff8c42;font-size:17px}
#bk-event p{margin:0 0 14px;font-size:14px;line-height:1.55;color:#c9d6e2}
/* магазин */
#bk-shop .bk-panel{width:min(94vw,560px);max-height:86vh;overflow:auto}
.bk-tab{display:flex;gap:8px;margin-bottom:14px}
.bk-tab button{flex:1;cursor:pointer;padding:9px;border-radius:8px;border:1px solid #33465c;background:#0e1622;color:#9fb3c8;font-weight:700}
.bk-tab button.on{background:#ffd166;color:#1a1408;border-color:#ffd166}
.bk-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 6px;border-bottom:1px solid rgba(120,150,180,.12)}
.bk-item .nm{font-weight:700;font-size:14.5px}
.bk-item .ds{font-size:12px;color:#8ba0b5;margin-top:2px}
.bk-buy{cursor:pointer;min-width:86px;padding:8px 10px;border-radius:8px;border:none;background:#2e7d4f;color:#eafff2;font-weight:800;font-size:13px}
.bk-buy:disabled{background:#3a4756;color:#7c8b9b;cursor:not-allowed}
.bk-built{color:#8be28b;font-weight:800;font-size:13px}
/* работа */
#bk-work .bk-panel{text-align:center;width:min(92vw,420px)}
#bk-workkey{font-size:64px;font-weight:900;color:#ffd166;margin:12px 0;font-family:monospace}
#bk-worktimer{font-size:13px;color:#9fb3c8;margin-top:8px}
.bk-workkeys{display:flex;gap:10px;justify-content:center;margin-top:10px}
.bk-workkeys span{width:40px;height:40px;display:flex;align-items:center;justify-content:center;border-radius:8px;border:1px solid #33465c;background:#0e1622;font-weight:800}
.bk-workkeys span.hit{background:#2e7d4f;border-color:#2e7d4f;color:#fff}
.bk-workkeys span.miss{background:#7d2e2e;border-color:#7d2e2e;color:#fff}
/* прочее */
#bk-fade{position:absolute;inset:0;background:#000;opacity:0;transition:opacity 1s;pointer-events:none}
#bk-buildlist{position:absolute;top:110px;right:12px;width:210px;font-size:12px}
#bk-buildlist b{color:#ffd166}
#bk-buildlist .done{color:#8be28b}
#bk-endstats{font-size:14px;color:#c9d6e2;line-height:1.9;text-align:center;margin:10px 0 18px}
@media (max-width:640px){
  #bk-vitals{width:150px;bottom:120px}
  #bk-status{top:auto;bottom:210px;font-size:11px}
  #bk-buildlist{display:none}
  #bk-prompt{bottom:210px;font-size:13px}
}
`;

function el(tag: string, cls?: string, parent?: HTMLElement, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

export class GameUI {
  private root: HTMLElement;
  private cb: UiCallbacks;
  private style: HTMLStyleElement;

  // экраны
  private title!: HTMLElement;
  private shop!: HTMLElement;
  private work!: HTMLElement;
  private pause!: HTMLElement;
  private end!: HTMLElement;
  private eventBox!: HTMLElement;
  private hud!: HTMLElement;
  private fadeEl!: HTMLElement;

  // элементы HUD (кэш для дешёвых обновлений)
  private hDay!: HTMLElement; private hTime!: HTMLElement; private hWeather!: HTMLElement;
  private hCash!: HTMLElement; private hInf!: HTMLElement;
  private hBars: Record<string, HTMLElement> = {};
  private hSusp!: HTMLElement; private hWear!: HTMLElement; private hDepth!: HTMLElement;
  private hPrompt!: HTMLElement; private hAction!: HTMLButtonElement;
  private hToast!: HTMLElement; private hBuildList!: HTMLElement;
  private tBtns: HTMLButtonElement[] = [];
  private muteBtn!: HTMLButtonElement;

  // внутреннее состояние экранов
  private lastHudJson = "";
  private toastTimer = 0;
  private nameInput!: HTMLInputElement;
  private codeInput!: HTMLInputElement;
  private errEl!: HTMLElement;
  private shopItems = new Map<string, HTMLElement>();
  private shopTab: "build" | "food" = "build";
  private shopTabBuild!: HTMLButtonElement; private shopTabFood!: HTMLButtonElement;
  private workKeyEl!: HTMLElement; private workTimerEl!: HTMLElement; private workRowEl!: HTMLElement;
  private eventTitle!: HTMLElement; private eventText!: HTMLElement;
  private endTitle!: HTMLElement; private endStats!: HTMLElement;
  private busy = false;

  constructor(cb: UiCallbacks) {
    this.cb = cb;
    this.style = document.createElement("style");
    this.style.textContent = css;
    document.head.appendChild(this.style);
    this.root = document.getElementById("ui-overlay") ?? document.body;
    this.build();
  }

  private build(): void {
    // ---------- ТИТУЛ ----------
    this.title = el("div", "bk-screen", this.root);
    const tpanel = el("div", "bk-panel", this.title);
    el("h1", "bk-title", tpanel, "БУНКЕР: 365");
    el("div", "bk-sub", tpanel,
      "Через год астероид ударит в Землю. У вас есть участок, лопата и 120 ₽. " +
      "Копайте котлован, работайте, следите за голодом, жаждой и подозрением соседей — " +
      "и постройте бункер до дня икс. Кооператив: 1–2 друга по коду комнаты.");
    this.nameInput = el("input", "bk-input", tpanel) as HTMLInputElement;
    this.nameInput.placeholder = "Ваше имя";
    this.nameInput.maxLength = 14;
    this.nameInput.value = "Игорь";
    this.codeInput = el("input", "bk-input", tpanel) as HTMLInputElement;
    this.codeInput.placeholder = "Код комнаты друга (5 символов)";
    this.codeInput.maxLength = 5;
    const trow = el("div", "bk-row", tpanel);
    const bSolo = el("button", "bk-btn", trow, "Одиночная игра") as HTMLButtonElement;
    const bCoop = el("button", "bk-btn bk-btn2", trow, "Кооп: создать комнату") as HTMLButtonElement;
    const bJoin = el("button", "bk-btn2 bk-btn", trow, "Присоединиться") as HTMLButtonElement;
    bJoin.style.background = "linear-gradient(180deg,#3d526b,#2b3c50)";
    bJoin.style.color = "#dbe7f3";
    this.errEl = el("div", "bk-err", tpanel);
    el("div", "bk-hint", tpanel,
      "WASD — движение · мышь — обзор · ЛКМ/Пробел — удар лопатой · Shift — бег · E — действие · 1/2/3 — скорость времени · Esc — пауза");
    bSolo.onclick = () => this.submit(false, false);
    bCoop.onclick = () => this.submit(true, false);
    bJoin.onclick = () => this.submit(true, true);

    // ---------- HUD ----------
    this.hud = el("div", "bk-hidden", this.root);
    this.hud.id = "bk-hud";
    const clock = el("div", "bk-hudbox", this.hud); clock.id = "bk-clock";
    this.hDay = el("div", "bk-day", clock, "День 1");
    this.hTime = el("div", "", clock, "06:00");
    this.hWeather = el("div", "", clock, "");
    const money = el("div", "bk-hudbox", this.hud); money.id = "bk-money";
    this.hCash = el("div", "bk-cash", money, "120 ₽");
    this.hInf = el("div", "bk-inf", money, "инфляция ×1.00");
    const status = el("div", "bk-hudbox", this.hud); status.id = "bk-status";
    this.hSusp = el("div", "bk-susp", status, "");
    this.hWear = el("div", "", status, "");
    this.hDepth = el("div", "", status, "");
    const vitals = el("div", "bk-hudbox", this.hud); vitals.id = "bk-vitals";
    const barDefs: [string, string, string][] = [
      ["hunger", "Сытость", "#e8a33d"], ["thirst", "Жажда", "#4db2e8"],
      ["energy", "Энергия", "#b9e34d"], ["stamina", "Выносливость", "#e87d4d"],
    ];
    for (const [id, label, color] of barDefs) {
      const lbl = el("div", "bk-barlbl", vitals);
      el("span", "", lbl, label);
      const val = el("span", "", lbl, "100");
      const bar = el("div", "bk-bar", vitals);
      const fill = el("i", "", bar);
      fill.style.background = color;
      this.hBars[id] = fill;
      (this.hBars as Record<string, HTMLElement>)[id + "-val"] = val;
      fill.style.width = "100%";
    }
    this.hPrompt = el("div", "bk-hidden", this.hud); this.hPrompt.id = "bk-prompt";
    this.hBuildList = el("div", "bk-hudbox", this.hud); this.hBuildList.id = "bk-buildlist";
    const ts = el("div", "", this.hud); ts.id = "bk-timescale";
    const scaleIcons = ["⏸", "▶", "⏩"];
    scaleIcons.forEach((ic, i) => {
      const b = el("button", "bk-tbtn", ts, ic) as HTMLButtonElement;
      b.onclick = () => this.cb.onTimeScale(i);
      this.tBtns.push(b);
    });
    this.muteBtn = el("button", "", this.hud, "🔊") as HTMLButtonElement;
    this.muteBtn.id = "bk-mute";
    this.muteBtn.onclick = () => this.cb.onMute();
    this.hAction = el("button", "", this.hud, "ДЕЙСТВИЕ") as HTMLButtonElement;
    this.hAction.id = "bk-action";
    this.hAction.onclick = () => this.cb.onAction();
    this.hToast = el("div", "", this.hud); this.hToast.id = "bk-toast";
    this.fadeEl = el("div", "", this.root); this.fadeEl.id = "bk-fade";

    // ---------- МАГАЗИН ----------
    this.shop = el("div", "bk-screen bk-hidden", this.root); this.shop.id = "bk-shop";
    const sp = el("div", "bk-panel", this.shop);
    el("h2", "", sp, "🛒 Магазин у дороги").style.margin = "0 0 4px";
    el("div", "bk-hint", sp, "Цены растут каждый день — инфляция не щадит никого.").style.marginTop = "0";
    const tabs = el("div", "bk-tab", sp);
    this.shopTabBuild = el("button", "", tabs, "🏗 Стройка") as HTMLButtonElement;
    this.shopTabFood = el("button", "", tabs, "🥫 Продукты") as HTMLButtonElement;
    this.shopTabBuild.onclick = () => this.cb.onShopTab("build");
    this.shopTabFood.onclick = () => this.cb.onShopTab("food");
    this.shopList = el("div", "", sp);
    const srow = el("div", "bk-row", sp);
    const sClose = el("button", "bk-btn bk-btn2", srow, "Закрыть (E)") as HTMLButtonElement;
    sClose.onclick = () => this.cb.onResume();

    // ---------- РАБОТА ----------
    this.work = el("div", "bk-screen bk-hidden", this.root); this.work.id = "bk-work";
    const wp = el("div", "bk-panel", this.work);
    el("h2", "", wp, "🔨 Разгрузка фуры").style.margin = "0 0 6px";
    el("div", "bk-hint", wp, "Нажимайте показанную клавишу вовремя. Каждая смена — с 8:00 до 17:00, платят за объём.").style.marginTop = "0";
    this.workKeyEl = el("div", "", wp); this.workKeyEl.id = "bk-workkey";
    this.workRowEl = el("div", "bk-workkeys", wp);
    this.workTimerEl = el("div", "", wp); this.workTimerEl.id = "bk-worktimer";
    const wrow = el("div", "bk-row", wp);
    const wStart = el("button", "bk-btn", wrow, "Начать смену") as HTMLButtonElement;
    wStart.onclick = () => this.cb.onWorkStart();
    const wLeave = el("button", "bk-btn bk-btn2", wrow, "Уйти") as HTMLButtonElement;
    wLeave.onclick = () => this.cb.onResume();

    // ---------- ПАУЗА ----------
    this.pause = el("div", "bk-screen bk-hidden", this.root);
    const pp = el("div", "bk-panel", this.pause);
    el("h2", "", pp, "⏸ Пауза").style.marginTop = "0";
    el("div", "bk-hint", pp,
      "1 — пауза времени · 2 — норма · 3 — ускорение ×4\nЛКМ/Пробел — копать · E — действие · Shift — бег").style.whiteSpace = "pre-line";
    const prow = el("div", "bk-row", pp);
    const pResume = el("button", "bk-btn", prow, "Продолжить") as HTMLButtonElement;
    pResume.onclick = () => this.cb.onResume();
    const pQuit = el("button", "bk-btn bk-btn2", prow, "Выйти в меню") as HTMLButtonElement;
    pQuit.onclick = () => this.cb.onQuit();

    // ---------- СОБЫТИЕ ----------
    this.eventBox = el("div", "bk-hidden", this.root); this.eventBox.id = "bk-event";
    this.eventTitle = el("h3", "", this.eventBox);
    this.eventText = el("p", "", this.eventBox);
    const eOk = el("button", "bk-btn", this.eventBox, "Понятно") as HTMLButtonElement;
    eOk.onclick = () => this.hideEvent();

    // ---------- ФИНАЛ ----------
    this.end = el("div", "bk-screen bk-hidden", this.root);
    const ep = el("div", "bk-panel", this.end);
    this.endTitle = el("h1", "bk-title", ep, "");
    this.endTitle.style.fontSize = "clamp(30px,5vw,52px)";
    this.endStats = el("div", "", ep); this.endStats.id = "bk-endstats";
    const erow = el("div", "bk-row", ep);
    const eAgain = el("button", "bk-btn", erow, "Новая игра") as HTMLButtonElement;
    eAgain.onclick = () => location.reload();
  }

  private shopList: HTMLElement = null as unknown as HTMLElement;

  private submit(coop: boolean, join: boolean): void {
    if (this.busy) return;
    const name = this.nameInput.value.trim() || "Игрок";
    if (join) {
      const code = this.codeInput.value.trim().toUpperCase();
      if (code.length !== 5) {
        this.errEl.textContent = "Код комнаты — 5 символов (пример: K7Q2M)";
        return;
      }
      this.busy = true;
      this.cb.onJoin(code, name);
    } else {
      this.busy = true;
      this.cb.onCreate(name);
    }
  }

  // ---------- показ экранов ----------
  showTitle(err?: string): void {
    this.closeAllScreens();
    this.hud.classList.add("bk-hidden");
    this.title.classList.remove("bk-hidden");
    if (err) this.errEl.textContent = err;
    this.busy = false;
  }

  beginPlay(): void {
    this.closeAllScreens();
    this.title.classList.add("bk-hidden");
    this.hud.classList.remove("bk-hidden");
  }

  closeAllScreens(): void {
    for (const s of [this.shop, this.work, this.pause, this.end]) s.classList.add("bk-hidden");
  }

  showShop(rows: ModuleRow[], prices: PriceList, tab: "build" | "food"): void {
    this.shopTab = tab;
    this.closeAllScreens();
    this.shop.classList.remove("bk-hidden");
    this.shopTabBuild.classList.toggle("on", tab === "build");
    this.shopTabFood.classList.toggle("on", tab === "food");
    this.shopList.innerHTML = "";
    this.shopItems.clear();
    if (tab === "build") {
      for (const r of rows) {
        const row = el("div", "bk-item", this.shopList);
        const left = el("div", "", row);
        el("div", "nm", left, r.name);
        el("div", "ds", left, r.desc);
        const right = el("div", "", row);
        if (r.built) {
          el("div", "bk-built", right, "✓ Построено");
        } else {
          const b = el("button", "bk-buy", right, `${r.cost} ₽`) as HTMLButtonElement;
          b.disabled = !r.canBuild;
          if (!r.canBuild && r.cost > 0) {
            const need = rows.find((x) => !x.built && rows.indexOf(x) < rows.indexOf(r));
            if (need) b.title = `Сначала: ${need.name}`;
          }
          b.onclick = () => this.cb.onBuyModule(r.id);
          this.shopItems.set("m-" + r.id, b);
        }
      }
      // живые цены подсказкой
      const inf = el("div", "bk-hint", this.shopList, `Инфляция сегодня: ×${prices.inflation.toFixed(2)}`);
      inf.style.marginTop = "10px";
    } else {
      const items: { id: "shovel" | "bread" | "stew" | "water"; nm: string; ds: string; cost: number }[] = [
        { id: "shovel", nm: "Лопата", ds: "Новая, острая. Износится при копке.", cost: prices.shovel },
        { id: "bread", nm: "Хлеб", ds: "+35 сытости", cost: prices.bread },
        { id: "stew", nm: "Горячее блюдо", ds: "+75 сытости, +10 жажды", cost: prices.stew },
        { id: "water", nm: "Вода", ds: "+55 жажды", cost: prices.water },
      ];
      for (const it of items) {
        const row = el("div", "bk-item", this.shopList);
        const left = el("div", "", row);
        el("div", "nm", left, it.nm);
        el("div", "ds", left, it.ds);
        const b = el("button", "bk-buy", row, `${it.cost} ₽`) as HTMLButtonElement;
        b.onclick = () => this.cb.onBuyItem(it.id);
        this.shopItems.set("f-" + it.id, b);
      }
    }
  }

  showWork(): void {
    this.closeAllScreens();
    this.work.classList.remove("bk-hidden");
  }

  setWorkKeys(keys: string[], done: boolean[], current: number): void {
    this.workRowEl.innerHTML = "";
    keys.forEach((k, i) => {
      const s = el("span", "", this.workRowEl, k);
      if (done[i]) s.classList.add("hit");
      else if (i === current) s.style.borderColor = "#ffd166";
      else if (done[i] === false && i < current) s.classList.add("miss");
    });
  }

  setWorkKey(k: string): void {
    this.workKeyEl.textContent = k;
  }

  setWorkTimer(s: number): void {
    this.workTimerEl.textContent = `До конца смены: ${Math.max(0, Math.ceil(s))} c`;
  }

  closeWork(): void {
    this.work.classList.add("bk-hidden");
  }

  showPause(): void {
    this.closeAllScreens();
    this.pause.classList.remove("bk-hidden");
  }

  showEvent(title: string, text: string): void {
    this.eventTitle.textContent = title;
    this.eventText.textContent = text;
    this.eventBox.classList.remove("bk-hidden");
  }

  hideEvent(): void {
    this.eventBox.classList.add("bk-hidden");
  }

  get eventOpen(): boolean {
    return !this.eventBox.classList.contains("bk-hidden");
  }

  showEnd(won: boolean, stats: string): void {
    this.closeAllScreens();
    this.end.classList.remove("bk-hidden");
    this.endTitle.textContent = won ? "ВЫ ВЫЖИЛИ" : "КОНЕЦ СВЕТА";
    this.endTitle.style.color = won ? "#8be28b" : "#ff7a5c";
    this.endStats.innerHTML = stats;
  }

  toast(msg: string): void {
    this.hToast.textContent = msg;
    this.hToast.style.opacity = "1";
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.hToast.style.opacity = "0";
    }, 3200);
  }

  fade(on: boolean): void {
    this.fadeEl.style.opacity = on ? "1" : "0";
  }

  setMute(m: boolean): void {
    this.muteBtn.textContent = m ? "🔇" : "🔊";
  }

  /** мобильная контекстная кнопка */
  showAction(show: boolean, label = "ДЕЙСТВИЕ"): void {
    this.hAction.style.display = show ? "block" : "none";
    this.hAction.textContent = label;
  }

  setBuildList(modules: { name: string; built: boolean }[]): void {
    this.hBuildList.innerHTML = "<b>Бункер:</b><br>" + modules
      .map((m) => `<span class="${m.built ? "done" : ""}">${m.built ? "✓" : "○"} ${m.name}</span>`)
      .join("<br>");
  }

  /** пер-кадровое обновление HUD (с кэшем — не трогаем DOM без изменений) */
  setHud(s: HudState): void {
    const json = JSON.stringify(s);
    if (json === this.lastHudJson) return;
    this.lastHudJson = json;
    this.hDay.textContent = `День ${s.day} / 365`;
    const hh = Math.floor(s.hour).toString().padStart(2, "0");
    const mm = Math.floor((s.hour % 1) * 60).toString().padStart(2, "0");
    this.hTime.textContent = `🕐 ${hh}:${mm}${s.rain ? "  🌧 дождь" : ""}${s.canSleep ? "  🌙 можно спать" : ""}`;
    this.hWeather.textContent = s.online ? (s.roomCode ? `Кооп · комната ${s.roomCode}` : "") : "Офлайн-режим";
    this.hCash.textContent = `${Math.floor(s.money)} ₽`;
    this.hInf.textContent = `инфляция ×${s.inflation.toFixed(2)}`;
    const setBar = (id: string, v: number) => {
      const fill = this.hBars[id];
      const val = (this.hBars as Record<string, HTMLElement>)[id + "-val"];
      fill.style.width = `${Math.max(0, Math.min(100, v))}%`;
      val.textContent = `${Math.round(v)}`;
      fill.style.background = v < 20 ? "#e84d4d" : "";
    };
    setBar("hunger", s.hunger);
    setBar("thirst", s.thirst);
    setBar("energy", s.energy);
    setBar("stamina", s.stamina);
    this.hSusp.textContent = s.suspicion >= 70 ? "⚠ СОСЕДИ ПОДОЗРЕВАЮТ" : s.suspicion >= 30 ? "👁 Соседи заинтересовались" : "";
    this.hSusp.style.color = s.suspicion >= 70 ? "#ff7a5c" : "#ffb454";
    this.hWear.textContent = s.hasShovel ? `🛠 Лопата: ${Math.round(s.shovelWear)}%` : "🛠 Нет лопаты!";
    this.hDepth.textContent = s.pitReady ? "⛏ Котлован готов" : `⛏ Котлован: ${s.pitDepth.toFixed(2)} м / 3.0 м`;
    this.tBtns.forEach((b, i) => b.classList.toggle("on", i === s.timeScaleIdx));
    if (s.prompt) {
      this.hPrompt.classList.remove("bk-hidden");
      this.hPrompt.textContent = s.prompt;
    } else {
      this.hPrompt.classList.add("bk-hidden");
    }
  }

  dispose(): void {
    this.style.remove();
    this.root.innerHTML = "";
  }
}
