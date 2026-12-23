/**
 * audio.ts — Web Audio synthesized SFX + adaptive ambience + mute toggle (remembered in localStorage).
 * No audio asset files at all — everything is synthesized at runtime.
 */

export type SfxId =
  | "dig"
  | "coin"
  | "buy"
  | "error"
  | "day"
  | "build"
  | "sleep"
  | "step"
  | "ui"
  | "work"
  | "explosion"
  | "win"
  | "lose";

const MUTE_KEY = "game.muted";

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}
function writeMuted(v: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, v ? "1" : "0");
  } catch {
    // not persisted this session; the in-memory flag still works
  }
}

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambience: { wind: GainNode; crickets: GainNode } | null = null;
  disposed = false;
  muted = false;

  private readonly unlock = () => {
    this.ensureCtx();
    this.startAmbience();
    this.detachUnlock();
  };

  constructor() {
    this.muted = readMuted();
    window.addEventListener("pointerdown", this.unlock, { passive: true });
    window.addEventListener("keydown", this.unlock, { passive: true });
  }

  private detachUnlock(): void {
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
  }

  private ensureCtx(): void {
    if (this.ctx || this.disposed) return;
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    writeMuted(this.muted);
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  /** Короткий тональный блип */
  private blip(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0): void {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  /** Шумовой всплеск (земля, взрыв) */
  private noise(dur: number, vol: number, lowpass: number, delay = 0): void {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = lowpass;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
  }

  sfx(id: SfxId): void {
    if (this.disposed || this.muted) return;
    this.ensureCtx();
    switch (id) {
      case "dig":
        this.noise(0.12, 0.5, 500);
        this.blip(90, 0.1, "triangle", 0.35, 50);
        break;
      case "coin":
        this.blip(880, 0.09, "square", 0.18);
        this.blip(1320, 0.14, "square", 0.14, undefined, 0.07);
        break;
      case "buy":
        this.blip(660, 0.1, "triangle", 0.25);
        this.blip(880, 0.1, "triangle", 0.25, undefined, 0.09);
        this.blip(1100, 0.16, "triangle", 0.25, undefined, 0.18);
        break;
      case "error":
        this.blip(160, 0.2, "sawtooth", 0.22, 110);
        break;
      case "day":
        this.blip(520, 0.12, "sine", 0.2);
        this.blip(780, 0.18, "sine", 0.18, undefined, 0.1);
        break;
      case "build":
        this.noise(0.2, 0.4, 900);
        this.blip(220, 0.18, "square", 0.2, 140);
        break;
      case "sleep":
        this.blip(440, 0.3, "sine", 0.16, 220);
        break;
      case "step":
        this.noise(0.05, 0.12, 700);
        break;
      case "ui":
        this.blip(600, 0.05, "sine", 0.12);
        break;
      case "work":
        this.blip(300, 0.08, "square", 0.16, 260);
        this.noise(0.06, 0.15, 1200, 0.02);
        break;
      case "explosion":
        this.noise(2.2, 0.9, 220);
        this.blip(70, 1.8, "sine", 0.6, 28);
        break;
      case "win":
        [523, 659, 784, 1047].forEach((f, i) => this.blip(f, 0.25, "triangle", 0.22, undefined, i * 0.14));
        break;
      case "lose":
        this.blip(220, 0.8, "sawtooth", 0.22, 80);
        this.blip(165, 1.2, "sawtooth", 0.18, 60, 0.3);
        break;
    }
  }

  /** Фоновый ветер + сверчки (громкость сверчков задаётся ночью) */
  private startAmbience(): void {
    if (!this.ctx || !this.master || this.ambience) return;
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.98 + (Math.random() * 2 - 1) * 0.02; // brown-ish noise
      data[i] = last * 8;
    }
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = "lowpass";
    windFilter.frequency.value = 300;
    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.05;
    windSrc.connect(windFilter).connect(windGain).connect(this.master);
    windSrc.start();

    // сверчки: пульсирующий высокий тон
    const cricketOsc = this.ctx.createOscillator();
    cricketOsc.type = "sine";
    cricketOsc.frequency.value = 4200;
    const cricketLfo = this.ctx.createOscillator();
    cricketLfo.type = "square";
    cricketLfo.frequency.value = 13;
    const cricketLfoGain = this.ctx.createGain();
    cricketLfoGain.gain.value = 0.5;
    const cricketGain = this.ctx.createGain();
    cricketGain.gain.value = 0; // ночью поднимается
    cricketLfo.connect(cricketLfoGain).connect(cricketGain.gain);
    cricketOsc.connect(cricketGain).connect(this.master);
    cricketOsc.start();
    cricketLfo.start();

    this.ambience = { wind: windGain, crickets: cricketGain };
  }

  /** night ∈ [0,1] — громкость ночных звуков */
  setNight(night: number): void {
    if (!this.ctx || !this.ambience) return;
    const t = this.ctx.currentTime;
    this.ambience.crickets.gain.linearRampToValueAtTime(0.02 * night, t + 0.5);
    this.ambience.wind.gain.linearRampToValueAtTime(0.05 - 0.02 * night, t + 0.5);
  }

  dispose(): void {
    this.disposed = true;
    this.detachUnlock();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.master = null;
      this.ambience = null;
    }
  }
}
