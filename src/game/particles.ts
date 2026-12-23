/**
 * particles.ts — пул частиц (кружащаяся земля, пыль, искры, дым).
 * Ноль аллокаций в горячем цикле: все частицы предсозданы.
 */

import * as THREE from "three";
import { QUALITY } from "./config";

interface Particle {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
}

export class ParticleSystem {
  readonly points: THREE.Points;
  private particles: Particle[] = [];
  private positions: Float32Array;
  private sizes: Float32Array;
  private cursor = 0;
  private capacity: number;
  private geo: THREE.BufferGeometry;

  constructor(capacity = QUALITY.PARTICLES_HIGH) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) {
      this.particles.push({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        size: 1,
      });
      this.positions[i * 3 + 1] = -999;
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute("size", new THREE.BufferAttribute(this.sizes, 1));

    // мягкая круглая спрайт-точка
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext("2d")!;
    const grad = ctx.createRadialGradient(16, 16, 2, 16, 16, 16);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(canvas);

    const mat = new THREE.PointsMaterial({
      size: 0.35,
      map: tex,
      transparent: true,
      depthWrite: false,
      color: 0x8a6b45,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
  }

  /** Брызги земли при копании */
  burstDirt(origin: THREE.Vector3, count = 10): void {
    for (let i = 0; i < count; i++) {
      const p = this.next();
      if (!p) return;
      p.alive = true;
      p.pos.copy(origin);
      p.pos.x += (Math.random() - 0.5) * 0.5;
      p.pos.z += (Math.random() - 0.5) * 0.5;
      p.vel.set((Math.random() - 0.5) * 2.4, 2.2 + Math.random() * 2.2, (Math.random() - 0.5) * 2.4);
      p.maxLife = 0.7 + Math.random() * 0.4;
      p.life = p.maxLife;
      p.size = 1;
    }
  }

  /** Пыль/дым (строительство, взрыв) */
  burstSmoke(origin: THREE.Vector3, count = 14, spread = 1.6): void {
    for (let i = 0; i < count; i++) {
      const p = this.next();
      if (!p) return;
      p.alive = true;
      p.pos.copy(origin);
      p.pos.x += (Math.random() - 0.5) * spread;
      p.pos.y += Math.random() * 0.5;
      p.pos.z += (Math.random() - 0.5) * spread;
      p.vel.set((Math.random() - 0.5) * 1.2, 1.2 + Math.random() * 1.6, (Math.random() - 0.5) * 1.2);
      p.maxLife = 1.2 + Math.random() * 0.8;
      p.life = p.maxLife;
      p.size = 1.6;
    }
  }

  /** Искры радости (покупка) */
  burstSparkle(origin: THREE.Vector3, count = 12): void {
    for (let i = 0; i < count; i++) {
      const p = this.next();
      if (!p) return;
      p.alive = true;
      p.pos.copy(origin);
      p.vel.set((Math.random() - 0.5) * 3, 2 + Math.random() * 2.5, (Math.random() - 0.5) * 3);
      p.maxLife = 0.8 + Math.random() * 0.4;
      p.life = p.maxLife;
      p.size = 0.8;
    }
  }

  private next(): Particle | null {
    // кольцевой обход — перезаписываем самые старые при переполнении
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    return p;
  }

  update(dt: number): void {
    const pos = this.positions;
    for (let i = 0; i < this.capacity; i++) {
      const p = this.particles[i];
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        pos[i * 3 + 1] = -999;
        continue;
      }
      p.vel.y -= 6.5 * dt; // гравитация
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.02 && p.vel.y < 0) {
        p.pos.y = 0.02;
        p.vel.y *= -0.3;
        p.vel.x *= 0.6;
        p.vel.z *= 0.6;
      }
      pos[i * 3] = p.pos.x;
      pos[i * 3 + 1] = p.pos.y;
      pos[i * 3 + 2] = p.pos.z;
      this.sizes[i] = p.size * (p.life / p.maxLife);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
