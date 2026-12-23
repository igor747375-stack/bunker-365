/**
 * player.ts — локальный игрок ОТ ПЕРВОГО ЛИЦА: камера, вид от первого лица,
 * лопата в руках (процедурная модель), коллизии, высота грунта в котловане,
 * шаги и анимация удара лопатой. Аватары друзей — RemotePlayer (интерполяция по сети).
 * Модель персонажа сгенерирована через Tripo API (public/models/worker.glb).
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Input } from "./input";
import type { PlayerSnapshot } from "@contracts/types";
import { GAME } from "./config";
import { ZONES, COLLIDERS } from "./world";

const MODEL_URL = "/models/worker.glb";
const EYE_HEIGHT = 1.62;
const PIT_HALF = 2.3; // половина ширины котлована (как в world.ts)
const BOUND_R = 40;

let cachedModel: Promise<THREE.Group> | null = null;

/** Загрузить GLB один раз, дальше клонируем */
function loadModel(): Promise<THREE.Group> {
  if (!cachedModel) {
    cachedModel = new Promise((resolve) => {
      new GLTFLoader().load(
        MODEL_URL,
        (gltf) => {
          const root = gltf.scene;
          root.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
              o.castShadow = true;
              o.frustumCulled = false;
            }
          });
          resolve(root);
        },
        undefined,
        () => {
          // фолбэк: простой капсульный человечек, если модель не загрузилась
          const g = new THREE.Group();
          const mat = new THREE.MeshStandardMaterial({ color: 0xff8833, roughness: 0.8 });
          const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.9, 4, 10), mat);
          body.position.y = 0.95;
          const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), mat);
          head.position.y = 1.75;
          g.add(body, head);
          resolve(g);
        }
      );
    });
  }
  return cachedModel;
}

export async function createAvatar(tint?: string): Promise<THREE.Group> {
  const proto = await loadModel();
  const avatar = proto.clone(true);
  if (tint) {
    avatar.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.material = (mesh.material as THREE.Material).clone();
        (mesh.material as THREE.MeshStandardMaterial).color.multiply(new THREE.Color(tint).lerp(new THREE.Color(1, 1, 1), 0.7));
      }
    });
  }
  return avatar;
}

/** Имя над головой */
function makeNameLabel(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.font = "bold 36px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  const w = ctx.measureText(text).width + 30;
  ctx.beginPath();
  ctx.roundRect(128 - w / 2, 8, w, 48, 12);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sprite.scale.set(2.2, 0.55, 1);
  sprite.position.y = 2.35;
  return sprite;
}

/** Высота грунта в точке: внутри котлована — −pitDepth, снаружи — 0 */
export function groundYAt(x: number, z: number, pitDepth: number): number {
  const pit = ZONES[0].pos;
  if (Math.abs(x - pit.x) < PIT_HALF && Math.abs(z - pit.z) < PIT_HALF && pitDepth > 0.05) {
    return -Math.min(GAME.PIT_DEPTH, pitDepth);
  }
  return 0;
}

export interface FpOptions {
  /** текущая скорость м/с (boot считает: шаг/бег/усталость) */
  speed: number;
  /** глубина котлована в метрах */
  pitDepth: number;
  /** идёт ли копание (блокирует движение) */
  digging: boolean;
}

/**
 * Локальный игрок от первого лица. Владеет yaw/pitch камеры и позицией ног;
 * каждый кадр записывает их в переданную камеру. Свой аватар не рисуется —
 * вместо него лопата в правой руке (процедурная).
 */
export class LocalPlayer {
  readonly pos = new THREE.Vector3(0, 0, 18);
  yaw = 0; // взгляд вдоль −Z (к центру участка со стартовой точки)
  pitch = 0;
  anim: "idle" | "walk" | "dig" | "work" = "idle";
  onStep: (() => void) | null = null;
  moving = false;
  sprinting = false;

  private camera: THREE.PerspectiveCamera;
  private shovel: THREE.Group;
  private swingT = -1; // таймер анимации удара, -1 = покой
  private bobT = 0;
  private stepAcc = 0;
  private baseFov: number;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.baseFov = camera.fov;
    this.shovel = this.buildShovel();
    this.camera.add(this.shovel);
  }

  /** Процедурная лопата: черенок + металлическое лезвие */
  private buildShovel(): THREE.Group {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a6b45, roughness: 0.85 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9aa2ab, roughness: 0.35, metalness: 0.75 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.85, 8), wood);
    handle.rotation.x = Math.PI / 2 - 0.35;
    handle.position.set(0.28, -0.22, -0.42);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 8), wood);
    grip.rotation.z = Math.PI / 2;
    grip.position.set(0.28, -0.075, -0.185);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.015, 0.26), metal);
    blade.position.set(0.28, -0.375, -0.665);
    blade.rotation.x = -0.35;
    g.add(handle, grip, blade);
    return g;
  }

  /** Запустить анимацию удара лопатой (вызывает boot при каждом качке) */
  playDig(): void {
    this.swingT = 0;
  }

  get swinging(): boolean {
    return this.swingT >= 0;
  }

  update(dt: number, input: Input, opts: FpOptions): void {
    // --- обзор мышью/тачем ---
    const look = input.consumeLook();
    this.yaw += look.yaw;
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch + look.pitch));

    // --- движение ---
    const mx = input.moveX;
    const mz = input.moveZ;
    this.moving = (mx !== 0 || mz !== 0) && !opts.digging;
    if (this.anim !== "dig" && this.anim !== "work") {
      this.anim = this.moving ? "walk" : "idle";
    }
    if (this.moving) {
      const len = Math.hypot(mx, mz) || 1;
      // взгляд камеры: вперёд = (−sin yaw, 0, −cos yaw); вправо = (cos yaw, 0, −sin yaw)
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      const dirX = ((mx / len) * rx + (mz / len) * fx) * opts.speed * dt;
      const dirZ = ((mx / len) * rz + (mz / len) * fz) * opts.speed * dt;
      this.tryMove(dirX, dirZ, opts.pitDepth);
      // шаги по накопленной дистанции
      this.stepAcc += Math.hypot(dirX, dirZ);
      const stride = this.sprinting ? 2.4 : 1.9;
      if (this.stepAcc >= stride) {
        this.stepAcc = 0;
        this.onStep?.();
      }
    }

    // --- высота над грунтом (плавный спуск/подъём в яме) ---
    const targetY = groundYAt(this.pos.x, this.pos.z, opts.pitDepth);
    this.pos.y += (targetY - this.pos.y) * Math.min(1, dt * 9);

    // --- камера: покачивание при ходьбе ---
    this.bobT += dt * (this.moving ? (this.sprinting ? 13 : 9.5) : 2);
    const bobAmp = this.moving ? (this.sprinting ? 0.045 : 0.03) : 0.008;
    const bob = Math.abs(Math.sin(this.bobT)) * bobAmp;
    this.camera.position.set(this.pos.x, this.pos.y + EYE_HEIGHT + bob, this.pos.z);
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    // лёгкий наклон корпуса при беге
    const fovT = this.baseFov + (this.sprinting && this.moving ? 5 : 0);
    this.camera.fov += (fovT - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();

    // --- лопата: покой, покачивание при ходьбе, удар ---
    const s = this.shovel;
    if (this.swingT >= 0) {
      this.swingT += dt;
      const T = 0.5; // полный цикл удара
      const k = this.swingT / T;
      if (k >= 1) {
        this.swingT = -1;
        s.position.set(0, 0, 0);
        s.rotation.set(0, 0, 0);
      } else if (k < 0.45) {
        // замах вверх
        const a = k / 0.45;
        s.position.set(0.02 * a, 0.12 * a, 0.06 * a);
        s.rotation.set(-0.7 * a, 0.15 * a, 0.1 * a);
      } else {
        // резкий удар вниз
        const a = (k - 0.45) / 0.2;
        const e = a < 1 ? a : 1;
        s.position.set(0.02 - 0.05 * e, 0.12 - 0.3 * e, 0.06 - 0.12 * e);
        s.rotation.set(-0.7 + 1.1 * e, 0.15 - 0.15 * e, 0.1 - 0.1 * e);
      }
    } else {
      // лёгкое покачивание в руке
      s.position.y = Math.sin(this.bobT * 0.5) * 0.006;
      s.rotation.z = Math.sin(this.bobT * 0.5) * 0.012;
    }
  }

  /** Перемещение с выталкиванием из коллайдеров и блокировкой обрыва в глубокую яму */
  private tryMove(dx: number, dz: number, pitDepth: number): void {
    const nx = this.pos.x + dx;
    const nz = this.pos.z + dz;
    // границы участка
    const d = Math.hypot(nx, nz);
    if (d > BOUND_R) return;
    // нельзя провалиться в яму глубже 1.2 м с уровня земли (спускайтесь рядом, пока неглубоко)
    const curY = groundYAt(this.pos.x, this.pos.z, pitDepth);
    const newY = groundYAt(nx, nz, pitDepth);
    if (curY === 0 && newY < -1.2) return;
    this.pos.x = nx;
    this.pos.z = nz;
    // выталкивание из круглых коллайдеров объектов
    for (const c of COLLIDERS) {
      const ddx = this.pos.x - c.x;
      const ddz = this.pos.z - c.z;
      const cd = Math.hypot(ddx, ddz);
      const min = c.r + 0.35;
      if (cd < min && cd > 0.0001) {
        this.pos.x = c.x + (ddx / cd) * min;
        this.pos.z = c.z + (ddz / cd) * min;
      }
    }
  }

  /** позиция лезвия лопаты (для частиц земли) */
  toolPos(out: THREE.Vector3): THREE.Vector3 {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    out.set(this.pos.x + fx * 1.1, this.pos.y + 0.35, this.pos.z + fz * 1.1);
    return out;
  }

  setAnim(a: "idle" | "walk" | "dig" | "work"): void {
    this.anim = a;
  }
}

/** Аватар друга: интерполяция к целевой позиции из сети */
export class RemotePlayer {
  readonly group = new THREE.Group();
  id: number;
  name: string;
  private target = new THREE.Vector3();
  private targetRy = 0;
  private bobT = Math.random() * 10;
  private model: THREE.Group | null = null;
  private lastAnim = "idle";
  ready = false;

  constructor(snapshot: PlayerSnapshot) {
    this.id = snapshot.id;
    this.name = snapshot.name;
    this.group.position.set(snapshot.x, snapshot.y, snapshot.z);
    this.target.copy(this.group.position);
    this.targetRy = snapshot.ry;
  }

  async init(): Promise<void> {
    this.model = await createAvatar("#88bbff");
    this.model.add(makeNameLabel(this.name, "#88bbff"));
    this.group.add(this.model);
    this.ready = true;
  }

  applySnapshot(s: PlayerSnapshot): void {
    this.target.set(s.x, s.y, s.z);
    this.targetRy = s.ry;
    this.lastAnim = s.anim;
  }

  update(dt: number): void {
    this.group.position.lerp(this.target, Math.min(1, dt * 8));
    let dr = this.targetRy - this.group.rotation.y;
    while (dr > Math.PI) dr -= Math.PI * 2;
    while (dr < -Math.PI) dr += Math.PI * 2;
    this.group.rotation.y += dr * Math.min(1, dt * 8);
    const moving = this.lastAnim === "walk";
    this.bobT += dt * (moving ? 10 : 2);
    if (this.model) {
      this.model.position.y = moving ? Math.abs(Math.sin(this.bobT)) * 0.08 : Math.sin(this.bobT) * 0.02;
      // анимация копания: наклон вперёд
      const digTarget = this.lastAnim === "dig" ? 0.5 : this.lastAnim === "work" ? 0.25 : 0;
      this.model.rotation.x += (digTarget - this.model.rotation.x) * Math.min(1, dt * 10);
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
  }
}
