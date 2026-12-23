/**
 * player.ts — локальный игрок (управление + модель рабочего) и аватары друзей (интерполяция по сети).
 * Модель персонажа сгенерирована через Tripo API (public/models/worker.glb).
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Input } from "./input";
import type { PlayerSnapshot } from "@contracts/types";
import { GAME } from "./config";

const MODEL_URL = "/models/worker.glb";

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

export class LocalPlayer {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3(0, 0, 18);
  ry = 0;
  anim: "idle" | "walk" | "dig" | "work" = "idle";
  private model: THREE.Group | null = null;
  private bobT = 0;
  ready = false;

  async init(name: string, color: string): Promise<void> {
    this.model = await createAvatar();
    this.model.add(makeNameLabel(name, color));
    this.group.add(this.model);
    this.ready = true;
  }

  update(dt: number, input: Input, camYaw: number): void {
    if (!this.ready) return;
    const mx = input.moveX;
    const mz = input.moveZ;
    const moving = mx !== 0 || mz !== 0;
    if (this.anim !== "dig" && this.anim !== "work") {
      this.anim = moving ? "walk" : "idle";
    }
    if (moving) {
      // движение относительно направления камеры: W — взгляд камеры, D — вправо от камеры
      const len = Math.hypot(mx, mz) || 1;
      const dirX = (mx / len) * Math.cos(camYaw) - (mz / len) * Math.sin(camYaw);
      const dirZ = -(mx / len) * Math.sin(camYaw) - (mz / len) * Math.cos(camYaw);
      this.pos.x += dirX * GAME.RUN_SPEED * dt;
      this.pos.z += dirZ * GAME.RUN_SPEED * dt;
      // границы участка
      const d = Math.hypot(this.pos.x, this.pos.z);
      const maxR = 40;
      if (d > maxR) {
        this.pos.x *= maxR / d;
        this.pos.z *= maxR / d;
      }
      this.ry = Math.atan2(dirX, dirZ);
    }
    // простая «прыгающая» походка
    this.bobT += dt * (moving ? 10 : 2);
    const bob = moving ? Math.abs(Math.sin(this.bobT)) * 0.08 : Math.sin(this.bobT) * 0.02;
    this.group.position.set(this.pos.x, bob, this.pos.z);
    this.group.rotation.y = this.ry;
  }

  /** Задать анимацию принудительно (копание/работа), сбрасывается при движении */
  setAnim(a: "idle" | "walk" | "dig" | "work"): void {
    this.anim = a;
  }

  /** позиция лопаты (для частиц земли) */
  toolPos(out: THREE.Vector3): THREE.Vector3 {
    out.set(this.pos.x + Math.sin(this.ry) * 0.8, 0.5, this.pos.z + Math.cos(this.ry) * 0.8);
    return out;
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
