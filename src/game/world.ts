/**
 * world.ts — сцена мира: участок, небо с циклом дня/ночи, растительность,
 * рабочая зона (грузовик, палатка, магазин) и визуализация этапов строительства бункера.
 * Вся геометрия — параметрическая (примитивы Three.js), без внешних ассетов кроме персонажа.
 */

import * as THREE from "three";
import type { ModuleId } from "@contracts/types";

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

const WORLD_SIZE = 90;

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
  readonly moon: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private bunkerGroup = new THREE.Group();
  private builtModules = new Set<string>();
  private lampLight: THREE.PointLight;
  private lampGlow: THREE.Mesh;
  private antennaLight: THREE.PointLight;

  constructor() {
    // --- Небо: сфера с шейдером градиента по высоте ---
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
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 12), this.skyMat);
    this.group.add(this.skyMesh);

    // --- Звёзды ---
    const starCount = 350;
    const starPos = new Float32Array(starCount * 3);
    const rnd = seededRandom(42);
    for (let i = 0; i < starCount; i++) {
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(rnd() * 0.9); // верхняя часть неба
      const r = 280;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi) + 20;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0 })
    );
    this.group.add(this.stars);

    // --- Свет ---
    this.hemi = new THREE.HemisphereLight(0xbfd9ff, 0x4a5d3a, 0.9);
    this.group.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffeecc, 1.6);
    this.sun.position.set(30, 50, 20);
    this.group.add(this.sun);
    this.moon = new THREE.DirectionalLight(0x8fa8ff, 0);
    this.moon.position.set(-30, 40, -20);
    this.group.add(this.moon);

    // --- Земля ---
    const groundGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 48, 48);
    groundGeo.rotateX(-Math.PI / 2);
    // лёгкий рельеф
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
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 });
    const crownMat = new THREE.MeshStandardMaterial({ color: 0x3f6d33, roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, treeCount);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const p = new THREE.Vector3();
    for (let i = 0; i < treeCount; i++) {
      const angle = rnd() * Math.PI * 2;
      const dist = 22 + rnd() * 18;
      p.set(Math.cos(angle) * dist, 0.8, Math.sin(angle) * dist);
      const s = 0.8 + rnd() * 0.9;
      sc.set(s, s, s);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
      m.compose(p, q, sc);
      trunks.setMatrixAt(i, m);
      p.y = 0.8 + 1.6 * s + 1.4 * s;
      m.compose(p, q, sc);
      crowns.setMatrixAt(i, m);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    this.group.add(trunks, crowns);

    // --- Кусты и камни ---
    const bushGeo = new THREE.IcosahedronGeometry(0.5, 0);
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x557a3d, roughness: 1 });
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, 30);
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

    // --- Гравийная дорожка между зонами ---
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
    this.buildPitMark();

    // --- Бункер (группа этапов) ---
    this.group.add(this.bunkerGroup);

    // Фонарь у бункера
    this.lampLight = new THREE.PointLight(0xffcc66, 0, 14);
    this.lampLight.position.set(ZONES[0].pos.x + 3, 2.6, ZONES[0].pos.z + 3);
    this.group.add(this.lampLight);
    this.lampGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffdd88 })
    );
    this.lampGlow.position.copy(this.lampLight.position);
    this.lampGlow.visible = false;
    this.group.add(this.lampGlow);
    this.antennaLight = new THREE.PointLight(0xff4444, 0, 20);
  }

  // --- Зона работы: грузовик ---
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

  // --- Палатка ---
  private buildTent(): void {
    const g = new THREE.Group();
    const tentGeo = new THREE.CylinderGeometry(0.01, 1.9, 2.2, 4, 1);
    const tent = new THREE.Mesh(
      tentGeo,
      new THREE.MeshStandardMaterial({ color: 0x7a8a5a, roughness: 1, flatShading: true })
    );
    tent.position.y = 1.1;
    tent.rotation.y = Math.PI / 4;
    g.add(tent);
    g.position.copy(ZONES[3].pos);
    this.group.add(g);
  }

  // --- Прилавок магазина ---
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
    // коробки с товаром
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

  // --- Метка котлована: кольцо верёвочек ---
  private buildPitMark(): void {
    const zone = ZONES[0];
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(zone.radius * 0.55, zone.radius * 0.62, 28),
      new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide, transparent: true, opacity: 0.7 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(zone.pos.x, 0.04, zone.pos.z);
    ring.name = "pit-ring";
    this.group.add(ring);
  }

  /** Визуализировать модуль бункера (вызывать по одному разу на модуль) */
  buildModule(module: ModuleId): void {
    if (this.builtModules.has(module)) return;
    this.builtModules.add(module);
    const zone = ZONES[0];
    const cx = zone.pos.x;
    const cz = zone.pos.z;

    if (module === "pit") {
      // котлован: тёмная яма с земляными стенками
      const hole = new THREE.Mesh(
        new THREE.BoxGeometry(4.6, 2.4, 4.6),
        new THREE.MeshStandardMaterial({ color: 0x2e2419, roughness: 1, side: THREE.BackSide })
      );
      hole.position.set(cx, -1.15, cz);
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(3.1, 0.28, 6, 24),
        new THREE.MeshStandardMaterial({ color: 0x7a5c3a, roughness: 1 })
      );
      rim.rotation.x = Math.PI / 2;
      rim.position.set(cx, 0.06, cz);
      this.bunkerGroup.add(hole, rim);
    }
    if (module === "concrete") {
      const mat = new THREE.MeshStandardMaterial({ color: 0x9a9a94, roughness: 0.85 });
      const wallN = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.2, 0.24), mat);
      wallN.position.set(cx, -1.1, cz - 2.1);
      const wallS = wallN.clone();
      wallS.position.z = cz + 2.1;
      const wallW = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.2, 4.4), mat);
      wallW.position.set(cx - 2.1, -1.1, cz);
      const wallE = wallW.clone();
      wallE.position.x = cx + 2.1;
      const floor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.2, 4.4), mat);
      floor.position.set(cx, -2.2, cz);
      this.bunkerGroup.add(wallN, wallS, wallW, wallE, floor);
    }
    if (module === "roof") {
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(5.2, 0.35, 5.2),
        new THREE.MeshStandardMaterial({ color: 0x8b8b85, roughness: 0.9 })
      );
      slab.position.set(cx, 0.28, cz);
      const grass = new THREE.Mesh(
        new THREE.BoxGeometry(5.0, 0.12, 5.0),
        new THREE.MeshStandardMaterial({ color: 0x6d8f4e, roughness: 1 })
      );
      grass.position.set(cx, 0.5, cz);
      this.bunkerGroup.add(slab, grass);
    }
    if (module === "door") {
      // люк со ступеньками
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.3, 1.8),
        new THREE.MeshStandardMaterial({ color: 0x4c5a66, roughness: 0.4, metalness: 0.7 })
      );
      frame.position.set(cx, 0.62, cz + 2.2);
      const hatch = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.14, 1.4),
        new THREE.MeshStandardMaterial({ color: 0x33404d, roughness: 0.35, metalness: 0.8 })
      );
      hatch.position.set(cx, 0.8, cz + 2.2);
      const stepMat = new THREE.MeshStandardMaterial({ color: 0x777771, roughness: 0.9 });
      for (let i = 0; i < 4; i++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 0.5), stepMat);
        step.position.set(cx, -0.1 - i * 0.5, cz + 1.4 - i * 0.5);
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
      // столб фонаря
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.08, 2.6, 6),
        new THREE.MeshStandardMaterial({ color: 0x555555 })
      );
      pole.position.set(cx + 3, 1.3, cz + 3);
      this.bunkerGroup.add(shed, pipe, pole);
      this.lampLight.intensity = 0; // включится ночью (setNight)
      this.lampGlow.visible = true;
    }
    if (module === "supplies") {
      // ящики с запасами + антенна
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
      mast.position.set(cx - 2.4, 1.6 + 0.4, cz - 2.4);
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.1, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xff4444 })
      );
      beacon.position.set(cx - 2.4, 3.3 + 0.4, cz - 2.4);
      this.antennaLight.position.copy(beacon.position);
      this.antennaLight.intensity = 0.6;
      this.bunkerGroup.add(mast, beacon, this.antennaLight);
    }
  }

  /** night ∈ [0,1], dayProgress — позиция солнца внутри дня [0,1] */
  updateSky(night: number, dayProgress: number, t: number): void {
    const dayTop = new THREE.Color(0x3a7bd5);
    const dayBot = new THREE.Color(0xcfe8f5);
    const duskTop = new THREE.Color(0x2a3560);
    const duskBot = new THREE.Color(0xe8926a);
    const nightTop = new THREE.Color(0x070b1a);
    const nightBot = new THREE.Color(0x111a2e);
    const top = dayTop.clone().lerp(duskTop, Math.min(1, night * 2)).lerp(nightTop, Math.max(0, night * 2 - 1));
    const bot = dayBot.clone().lerp(duskBot, Math.min(1, night * 2)).lerp(nightBot, Math.max(0, night * 2 - 1));
    (this.skyMat.uniforms.topColor.value as THREE.Color).copy(top);
    (this.skyMat.uniforms.bottomColor.value as THREE.Color).copy(bot);

    this.sun.intensity = 1.6 * (1 - night);
    this.moon.intensity = 0.35 * night;
    this.hemi.intensity = 0.9 - 0.55 * night;
    (this.stars.material as THREE.PointsMaterial).opacity = Math.max(0, night * 1.2 - 0.25);

    // солнце дуга в течение дня
    const sunAngle = dayProgress * Math.PI;
    this.sun.position.set(Math.cos(sunAngle) * 60, Math.sin(sunAngle) * 50 + 8, 25);
    // мерцание антенны
    if (this.antennaLight.intensity > 0) {
      this.antennaLight.intensity = 0.4 + Math.sin(t * 4) * 0.3;
    }
  }

  setLampOn(on: boolean): void {
    if (this.lampGlow.visible) this.lampLight.intensity = on ? 1.4 : 0;
  }

  get built(): ReadonlySet<string> {
    return this.builtModules;
  }
}
