/**
 * world.ts — мир симулятора: участок, небо (солнце, луна, звёзды, облака, дождь),
 * котлован растёт в МЕТРАХ, этапы строительства бункера, коллизии объектов.
 * Вся геометрия параметрическая (Three.js), без внешних ассетов кроме персонажей.
 */

import * as THREE from "three";
import type { ModuleId } from "@contracts/types";
import { GAME } from "./config";

export interface ZoneSpec {
  id: "pit" | "truck" | "shop" | "tent";
  pos: THREE.Vector3;
  radius: number;
}

export const ZONES: ZoneSpec[] = [
  { id: "pit", pos: new THREE.Vector3(-6, 0, -6), radius: 3.4 },
  { id: "truck", pos: new THREE.Vector3(12, 0, 6), radius: 3.2 },
  { id: "shop", pos: new THREE.Vector3(6, 0, -13), radius: 3.0 },
  { id: "tent", pos: new THREE.Vector3(-13, 0, 8), radius: 2.8 },
];

/** Круглые коллайдеры статичных объектов */
export const COLLIDERS: { x: number; z: number; r: number }[] = [
  { x: ZONES[1].pos.x, z: ZONES[1].pos.z, r: 2.4 }, // грузовик
  { x: ZONES[2].pos.x, z: ZONES[2].pos.z, r: 1.6 }, // прилавок
  { x: ZONES[3].pos.x, z: ZONES[3].pos.z, r: 1.8 }, // палатка
];

const WORLD_SIZE = 90;
const PIT_R = 2.3; // половина ширины котлована

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class World {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  private skyMat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private sunDisc: THREE.Sprite;
  private moonDisc: THREE.Sprite;
  private clouds: THREE.Group;
  private cloudSpeeds: number[] = [];
  private rain: THREE.Points;
  private rainVel: Float32Array;
  private bunkerGroup = new THREE.Group();
  private builtModules = new Set<string>();
  private lampLight: THREE.PointLight;
  // части котлована (масштабируются по глубине)
  private pitHole: THREE.Mesh;
  private pitMound: THREE.Mesh;
  private soilPile: THREE.Mesh;
  private concreteWalls = new THREE.Group();
  private antennaLight: THREE.PointLight;

  constructor() {
    // --- Небо ---
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x3a7bd5) },
        bottomColor: { value: new THREE.Color(0xcfe8f5) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          float t = clamp(h * 1.6 + 0.25, 0.0, 1.0);
          gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
        }`,
    });
    this.group.add(new THREE.Mesh(new THREE.SphereGeometry(300, 24, 12), this.skyMat));

    // --- Звёзды ---
    const starCount = 400;
    const starPos = new Float32Array(starCount * 3);
    const rnd = seededRandom(42);
    for (let i = 0; i < starCount; i++) {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(rnd() * 0.9);
      const r = 280;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi) + 20;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xffffff, size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0 })
    );
    this.group.add(this.stars);

    // --- Диски солнца и луны ---
    const makeDisc = (color: string, scale: number) => {
      const c = document.createElement("canvas");
      c.width = 64; c.height = 64;
      const ctx = c.getContext("2d")!;
      const g = ctx.createRadialGradient(32, 32, 6, 32, 32, 32);
      g.addColorStop(0, color);
      g.addColorStop(0.6, color);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
      sp.scale.set(scale, scale, 1);
      return sp;
    };
    this.sunDisc = makeDisc("rgba(255,236,180,1)", 42);
    this.moonDisc = makeDisc("rgba(205,215,255,0.9)", 26);
    this.moonDisc.material.opacity = 0;
    this.group.add(this.sunDisc, this.moonDisc);

    // --- Облака ---
    this.clouds = new THREE.Group();
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, roughness: 1 });
    for (let i = 0; i < 7; i++) {
      const puff = new THREE.Group();
      const n = 3 + Math.floor(rnd() * 3);
      for (let j = 0; j < n; j++) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(3 + rnd() * 3.5, 8, 6), cloudMat);
        s.scale.y = 0.35;
        s.position.set(j * 4 - n * 2 + rnd() * 2, rnd() * 1.5, rnd() * 3);
        puff.add(s);
      }
      puff.position.set((rnd() - 0.5) * 220, 34 + rnd() * 16, (rnd() - 0.5) * 220);
      this.clouds.add(puff);
      this.cloudSpeeds.push(0.4 + rnd() * 0.8);
    }
    this.group.add(this.clouds);

    // --- Дождь ---
    const RAIN_N = 900;
    this.rainVel = new Float32Array(RAIN_N);
    const rainPos = new Float32Array(RAIN_N * 3);
    for (let i = 0; i < RAIN_N; i++) {
      rainPos[i * 3] = (rnd() - 0.5) * 70;
      rainPos[i * 3 + 1] = rnd() * 24;
      rainPos[i * 3 + 2] = (rnd() - 0.5) * 70;
      this.rainVel[i] = 16 + rnd() * 8;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
    this.rain = new THREE.Points(
      rainGeo,
      new THREE.PointsMaterial({ color: 0xaac4dd, size: 0.09, transparent: true, opacity: 0.55 })
    );
    this.rain.visible = false;
    this.group.add(this.rain);

    // --- Свет ---
    this.hemi = new THREE.HemisphereLight(0xbfd9ff, 0x4a5d3a, 0.9);
    this.group.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffeecc, 1.6);
    this.sun.position.set(30, 50, 20);
    this.group.add(this.sun);

    // --- Земля ---
    const groundGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 48, 48);
    groundGeo.rotateX(-Math.PI / 2);
    const posAttr = groundGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const d = Math.sqrt(x * x + z * z);
      if (d > 8) {
        posAttr.setY(i, Math.sin(x * 0.15) * Math.cos(z * 0.17) * 0.5 * Math.min(1, (d - 8) / 10));
      }
    }
    groundGeo.computeVertexNormals();
    const ground = new THREE.Mesh(
      groundGeo,
      new THREE.MeshStandardMaterial({ color: 0x6d8f4e, roughness: 1, metalness: 0 })
    );
    this.group.add(ground);

    // --- Деревья (инстансинг) ---
    const treeCount = 46;
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1.6, 6);
    const crownGeo = new THREE.ConeGeometry(1.25, 3.2, 7);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 }), treeCount);
    const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0x3f6d33, roughness: 1 }), treeCount);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const p = new THREE.Vector3();
    for (let i = 0; i < treeCount; i++) {
      const angle = rnd() * Math.PI * 2;
      const dist = 24 + rnd() * 18;
      const tx = Math.cos(angle) * dist;
      const tz = Math.sin(angle) * dist;
      p.set(tx, 0.8, tz);
      const s = 0.8 + rnd() * 0.9;
      sc.set(s, s, s);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
      m.compose(p, q, sc);
      trunks.setMatrixAt(i, m);
      p.y = 0.8 + 1.6 * s + 1.4 * s;
      m.compose(p, q, sc);
      crowns.setMatrixAt(i, m);
      COLLIDERS.push({ x: tx, z: tz, r: 0.5 });
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    this.group.add(trunks, crowns);

    // --- Кусты ---
    const bushes = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.5, 0),
      new THREE.MeshStandardMaterial({ color: 0x557a3d, roughness: 1 }),
      30
    );
    for (let i = 0; i < 30; i++) {
      const angle = rnd() * Math.PI * 2;
      const dist = 10 + rnd() * 26;
      p.set(Math.cos(angle) * dist, 0.25, Math.sin(angle) * dist);
      const s = 0.5 + rnd() * 0.8;
      sc.set(s, s * 0.7, s);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
      m.compose(p, q, sc);
      bushes.setMatrixAt(i, m);
    }
    bushes.instanceMatrix.needsUpdate = true;
    this.group.add(bushes);

    // --- Площадки зон ---
    const pathMat = new THREE.MeshStandardMaterial({ color: 0x9c8a6d, roughness: 1 });
    for (const zone of ZONES) {
      const pad = new THREE.Mesh(new THREE.CircleGeometry(zone.radius * 0.8, 20), pathMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(zone.pos.x, 0.02, zone.pos.z);
      this.group.add(pad);
    }

    this.buildTruck();
    this.buildTent();
    this.buildShop();

    // --- Котлован (растёт по глубине) ---
    const zone = ZONES[0];
    this.pitHole = new THREE.Mesh(
      new THREE.BoxGeometry(PIT_R * 2, 1, PIT_R * 2),
      new THREE.MeshStandardMaterial({ color: 0x241a10, roughness: 1, side: THREE.BackSide })
    );
    this.pitHole.position.set(zone.pos.x, -0.01, zone.pos.z);
    this.pitHole.scale.y = 0.02;
    this.group.add(this.pitHole);
    // ступенчатые стенки земли
    this.soilPile = new THREE.Mesh(
      new THREE.CylinderGeometry(2.9, 3.4, 1, 12, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x6b5233, roughness: 1, side: THREE.DoubleSide })
    );
    this.soilPile.position.set(zone.pos.x, -0.01, zone.pos.z);
    this.soilPile.scale.y = 0.02;
    this.group.add(this.soilPile);
    // насыпь рядом (куда девается земля)
    this.pitMound = new THREE.Mesh(
      new THREE.ConeGeometry(2.2, 1, 10),
      new THREE.MeshStandardMaterial({ color: 0x5d4629, roughness: 1 })
    );
    this.pitMound.position.set(zone.pos.x + 5.5, 0.0, zone.pos.z + 1.5);
    this.pitMound.scale.set(0.4, 0.02, 0.4);
    this.group.add(this.pitMound);
    // кольцо разметки
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(PIT_R + 0.05, PIT_R + 0.18, 28),
      new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide, transparent: true, opacity: 0.6 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(zone.pos.x, 0.04, zone.pos.z);
    ring.name = "pit-ring";
    this.group.add(ring);

    // --- Бункер ---
    this.group.add(this.bunkerGroup);
    this.group.add(this.concreteWalls);

    this.lampLight = new THREE.PointLight(0xffcc66, 0, 14);
    this.lampLight.position.set(zone.pos.x + 3, 2.6, zone.pos.z + 3);
    this.group.add(this.lampLight);
    this.antennaLight = new THREE.PointLight(0xff4444, 0, 20);
  }

  private buildTruck(): void {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xc75b39, roughness: 0.6, metalness: 0.3 });
    const cabMat = new THREE.MeshStandardMaterial({ color: 0xd9d3c8, roughness: 0.5, metalness: 0.2 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.1, 1.8), bodyMat);
    body.position.y = 0.95;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.2, 1.8), cabMat);
    cab.position.set(2.1, 1.25, 0);
    const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 10);
    wheelGeo.rotateX(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.9 });
    for (const wx of [-1.2, 1.4]) {
      for (const wz of [-0.95, 0.95]) {
        const w = new THREE.Mesh(wheelGeo, wheelMat);
        w.position.set(wx, 0.42, wz);
        g.add(w);
      }
    }
    g.add(body, cab);
    g.position.copy(ZONES[1].pos);
    g.rotation.y = -0.5;
    this.group.add(g);
  }

  private buildTent(): void {
    const g = new THREE.Group();
    const tent = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 1.9, 2.2, 4, 1),
      new THREE.MeshStandardMaterial({ color: 0x7a8a5a, roughness: 1, flatShading: true })
    );
    tent.position.y = 1.1;
    tent.rotation.y = Math.PI / 4;
    g.add(tent);
    g.position.copy(ZONES[3].pos);
    this.group.add(g);
  }

  private buildShop(): void {
    const g = new THREE.Group();
    const stand = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 1.1, 1.2),
      new THREE.MeshStandardMaterial({ color: 0x8a6b45, roughness: 0.9 })
    );
    stand.position.y = 0.55;
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(3.0, 0.12, 1.8),
      new THREE.MeshStandardMaterial({ color: 0xc75b39, roughness: 0.8 })
    );
    roof.position.y = 2.3;
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.3, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x555555 });
    for (const px of [-1.3, 1.3]) {
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(px, 1.15, 0.7);
      g.add(pole);
    }
    const crateMat = new THREE.MeshStandardMaterial({ color: 0xb09468, roughness: 1 });
    for (let i = 0; i < 3; i++) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.5), crateMat);
      crate.position.set(-0.8 + i * 0.8, 1.3, 0);
      g.add(crate);
    }
    g.add(stand, roof);
    g.position.copy(ZONES[2].pos);
    g.rotation.y = 0.9;
    this.group.add(g);
  }

  /** Установить глубину котлована в метрах (0–3) */
  setPitDepth(depth: number): void {
    const d = Math.max(0.02, Math.min(GAME.PIT_DEPTH, depth));
    this.pitHole.scale.y = d;
    this.pitHole.position.y = -d / 2;
    this.soilPile.scale.y = d;
    this.soilPile.position.y = -d / 2;
    const grow = Math.min(1, depth / GAME.PIT_DEPTH);
    this.pitMound.scale.set(0.4 + grow * 0.8, 0.02 + grow * 1.1, 0.4 + grow * 0.8);
    this.pitMound.position.y = (0.02 + grow * 1.1) / 2;
    // кольцо разметки исчезает по мере копки
    const ring = this.group.getObjectByName("pit-ring");
    if (ring) ring.visible = depth < 2.6;
  }

  /** Визуализация модуля бункера */
  buildModule(module: ModuleId): void {
    if (this.builtModules.has(module)) return;
    this.builtModules.add(module);
    const zone = ZONES[0];
    const cx = zone.pos.x;
    const cz = zone.pos.z;
    const D = GAME.PIT_DEPTH;

    if (module === "pit") {
      this.setPitDepth(D);
    }
    if (module === "concrete") {
      // стены внутри ямы — от дна до поверхности
      const mat = new THREE.MeshStandardMaterial({ color: 0x9a9a94, roughness: 0.85 });
      const wallN = new THREE.Mesh(new THREE.BoxGeometry(PIT_R * 2, D, 0.24), mat);
      wallN.position.set(cx, -D / 2, cz - PIT_R + 0.12);
      const wallS = wallN.clone();
      wallS.position.z = cz + PIT_R - 0.12;
      const wallW = new THREE.Mesh(new THREE.BoxGeometry(0.24, D, PIT_R * 2), mat);
      wallW.position.set(cx - PIT_R + 0.12, -D / 2, cz);
      const wallE = wallW.clone();
      wallE.position.x = cx + PIT_R - 0.12;
      const floor = new THREE.Mesh(new THREE.BoxGeometry(PIT_R * 2, 0.2, PIT_R * 2), mat);
      floor.position.set(cx, -D - 0.1, cz);
      this.concreteWalls.add(wallN, wallS, wallW, wallE, floor);
    }
    if (module === "roof") {
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(PIT_R * 2 + 0.8, 0.35, PIT_R * 2 + 0.8),
        new THREE.MeshStandardMaterial({ color: 0x8b8b85, roughness: 0.9 })
      );
      slab.position.set(cx, 0.22, cz);
      const grass = new THREE.Mesh(
        new THREE.BoxGeometry(PIT_R * 2 + 0.6, 0.12, PIT_R * 2 + 0.6),
        new THREE.MeshStandardMaterial({ color: 0x6d8f4e, roughness: 1 })
      );
      grass.position.set(cx, 0.44, cz);
      this.bunkerGroup.add(slab, grass);
    }
    if (module === "door") {
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.3, 1.8),
        new THREE.MeshStandardMaterial({ color: 0x4c5a66, roughness: 0.4, metalness: 0.7 })
      );
      frame.position.set(cx, 0.55, cz + PIT_R + 0.2);
      const hatch = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.14, 1.4),
        new THREE.MeshStandardMaterial({ color: 0x33404d, roughness: 0.35, metalness: 0.8 })
      );
      hatch.position.set(cx, 0.73, cz + PIT_R + 0.2);
      const stepMat = new THREE.MeshStandardMaterial({ color: 0x777771, roughness: 0.9 });
      for (let i = 0; i < 6; i++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 0.42), stepMat);
        step.position.set(cx, 0.35 - i * 0.52, cz + PIT_R - 0.35 - i * 0.42);
        this.bunkerGroup.add(step);
      }
      this.bunkerGroup.add(frame, hatch);
    }
    if (module === "generator") {
      const shed = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 1.2, 1.2),
        new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.5, metalness: 0.4 })
      );
      shed.position.set(cx + 3.6, 0.6, cz - 1);
      const pipe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.09, 0.9, 6),
        new THREE.MeshStandardMaterial({ color: 0x444444, metalness: 0.8, roughness: 0.4 })
      );
      pipe.position.set(cx + 3.6, 1.6, cz - 1.4);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.08, 2.6, 6),
        new THREE.MeshStandardMaterial({ color: 0x555555 })
      );
      pole.position.set(cx + 3, 1.3, cz + 3);
      this.bunkerGroup.add(shed, pipe, pole);
      this.lampLight.intensity = 0;
    }
    if (module === "supplies") {
      const crateMat = new THREE.MeshStandardMaterial({ color: 0xa8845c, roughness: 1 });
      for (let i = 0; i < 6; i++) {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55, 0.7), crateMat);
        crate.position.set(cx - 3.4 + (i % 3) * 0.8, 0.3 + Math.floor(i / 3) * 0.58, cz + 2.6);
        crate.rotation.y = (i * 0.7) % 0.5;
        this.bunkerGroup.add(crate);
      }
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.06, 3.2, 6),
        new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.7, roughness: 0.4 })
      );
      mast.position.set(cx - 2.4, 2.0, cz - 2.4);
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.1, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xff4444 })
      );
      beacon.position.set(cx - 2.4, 3.7, cz - 2.4);
      this.antennaLight.position.copy(beacon.position);
      this.antennaLight.intensity = 0.6;
      this.bunkerGroup.add(mast, beacon, this.antennaLight);
    }
  }

  /** night ∈ [0,1]; hour — час суток; rain — идёт ли дождь */
  updateSky(night: number, hour: number, t: number, rain: boolean): void {
    const dayTop = new THREE.Color(0x3a7bd5);
    const dayBot = new THREE.Color(0xcfe8f5);
    const duskTop = new THREE.Color(0x2a3560);
    const duskBot = new THREE.Color(0xe8926a);
    const nightTop = new THREE.Color(0x070b1a);
    const nightBot = new THREE.Color(0x111a2e);
    const top = dayTop.clone().lerp(duskTop, Math.min(1, night * 2)).lerp(nightTop, Math.max(0, night * 2 - 1));
    const bot = dayBot.clone().lerp(duskBot, Math.min(1, night * 2)).lerp(nightBot, Math.max(0, night * 2 - 1));
    if (rain) {
      top.lerp(new THREE.Color(0x4a5566), 0.5);
      bot.lerp(new THREE.Color(0x6a7686), 0.5);
    }
    (this.skyMat.uniforms.topColor.value as THREE.Color).copy(top);
    (this.skyMat.uniforms.bottomColor.value as THREE.Color).copy(bot);

    const daylight = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
    this.sun.intensity = (1.6 - 1.1 * (rain ? 0.6 : 0)) * daylight * (1 - night * 0.4);
    this.hemi.intensity = 0.9 - 0.55 * night - (rain ? 0.2 : 0);
    (this.stars.material as THREE.PointsMaterial).opacity = Math.max(0, night * 1.2 - 0.25);

    // Солнце по дуге 6:00 → 18:00
    const sunA = ((hour - 6) / 12) * Math.PI;
    const sx = Math.cos(sunA) * 140;
    const sy = Math.sin(sunA) * 100;
    this.sun.position.set(sx, Math.max(4, sy), 40);
    this.sunDisc.position.set(sx * 1.6, Math.max(6, sy * 1.6), 60);
    this.sunDisc.material.opacity = Math.max(0, daylight) * (1 - night);
    this.sunDisc.material.rotation = 0;
    // Луна противофазно
    const moonA = sunA + Math.PI;
    this.moonDisc.position.set(Math.cos(moonA) * 150, Math.max(6, Math.sin(moonA) * 100), -60);
    this.moonDisc.material.opacity = night * 0.9;

    // Облака дрейфуют
    this.clouds.children.forEach((c, i) => {
      c.position.x += this.cloudSpeeds[i] * 0.016;
      if (c.position.x > 140) c.position.x = -140;
    });

    // Дождь
    if (rain) {
      this.rain.visible = true;
      const pos = this.rain.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) - this.rainVel[i] * 0.016;
        if (y < 0) y = 20 + Math.random() * 4;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    } else {
      this.rain.visible = false;
    }

    if (this.antennaLight.intensity > 0) {
      this.antennaLight.intensity = 0.4 + Math.sin(t * 4) * 0.3;
    }
  }

  setLampOn(on: boolean): void {
    this.lampLight.intensity = on ? 1.4 : 0;
  }

  get built(): ReadonlySet<string> {
    return this.builtModules;
  }
}
