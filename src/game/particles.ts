import * as THREE from 'three';

interface ParticleItem {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  active: boolean;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  startScale: number;
  endScale: number;
}

/**
 * Pooled volumetric low-poly cloud/droplet particle system.
 * Powers colored fart plumes, brown sputter clouds, white water splashes, and slap stars.
 */
export class ParticleSystem {
  public readonly group = new THREE.Group();
  private pool: ParticleItem[] = [];
  private sphereGeo = new THREE.IcosahedronGeometry(0.42, 1);
  private dropletGeo = new THREE.OctahedronGeometry(0.24, 0);

  constructor(private readonly maxParticles = 140) {
    for (let i = 0; i < this.maxParticles; i++) {
      const material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.78,
        metalness: 0.0,
        flatShading: true,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(this.sphereGeo, material);
      mesh.visible = false;
      this.group.add(mesh);
      this.pool.push({
        mesh,
        material,
        active: false,
        age: 0,
        life: 0.6,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        drag: 1,
        startScale: 0.3,
        endScale: 1.5,
      });
    }
  }

  private spawnOne(opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    color: number;
    startScale: number;
    endScale: number;
    gravity?: number;
    drag?: number;
    droplet?: boolean;
  }): void {
    const item = this.pool.find((p) => !p.active);
    if (!item) return;

    item.active = true;
    item.age = 0;
    item.life = opts.life;
    item.vx = opts.vx;
    item.vy = opts.vy;
    item.vz = opts.vz;
    item.gravity = opts.gravity ?? 0;
    item.drag = opts.drag ?? 1.8;
    item.startScale = opts.startScale;
    item.endScale = opts.endScale;

    item.mesh.geometry = opts.droplet ? this.dropletGeo : this.sphereGeo;
    item.material.color.setHex(opts.color);
    item.material.opacity = 0.94;
    item.mesh.position.set(opts.x, opts.y, opts.z);
    item.mesh.scale.setScalar(opts.startScale);
    item.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    item.mesh.visible = true;
  }

  public emitFart(pos: [number, number, number], dir: [number, number], colorHex: string, power: number): void {
    const color = new THREE.Color(colorHex).getHex();
    const count = Math.round(9 + power * 10);
    const baseSpeed = 4.6 + power * 6.8;

    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.1;
      const sc = Math.cos(spread);
      const ss = Math.sin(spread);
      const dx = dir[0] * sc - dir[1] * ss;
      const dz = dir[0] * ss + dir[1] * sc;
      const speed = baseSpeed * (0.45 + Math.random() * 0.85);
      this.spawnOne({
        x: pos[0] + dir[0] * 0.35 + (Math.random() - 0.5) * 0.35,
        y: pos[1] + 0.1 + (Math.random() - 0.5) * 0.25,
        z: pos[2] + dir[1] * 0.35 + (Math.random() - 0.5) * 0.35,
        vx: dx * speed,
        vy: 0.7 + Math.random() * 2.2,
        vz: dz * speed,
        life: 0.5 + power * 0.42 + Math.random() * 0.25,
        color,
        startScale: 0.44 + Math.random() * 0.25,
        endScale: 1.45 + power * 1.55 + Math.random() * 0.4,
        gravity: -1.4, // gentle buoyancy lift
        drag: 2.3,
      });
    }
  }

  public emitSputter(pos: [number, number, number], dir: [number, number]): void {
    const brownColors = [0x6e421f, 0x8a5324, 0x523015];
    for (let i = 0; i < 12; i++) {
      const spread = (Math.random() - 0.5) * 1.5;
      const speed = 1.6 + Math.random() * 3.1;
      const dx = dir[0] * Math.cos(spread) - dir[1] * Math.sin(spread);
      const dz = dir[0] * Math.sin(spread) + dir[1] * Math.cos(spread);
      this.spawnOne({
        x: pos[0] + (Math.random() - 0.5) * 0.35,
        y: pos[1] + 0.15,
        z: pos[2] + (Math.random() - 0.5) * 0.35,
        vx: dx * speed,
        vy: 1.3 + Math.random() * 2.3,
        vz: dz * speed,
        life: 0.65 + Math.random() * 0.4,
        color: brownColors[i % brownColors.length],
        startScale: 0.3,
        endScale: 1.35 + Math.random() * 0.4,
        gravity: 2.2,
        drag: 2.6,
      });
    }
  }

  public emitSplash(pos: [number, number, number], intensity = 1.0): void {
    const count = Math.round(10 + intensity * 8);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (2.2 + Math.random() * 4.5) * (0.7 + intensity * 0.5);
      this.spawnOne({
        x: pos[0] + Math.cos(angle) * 0.3,
        y: pos[1] + 0.15,
        z: pos[2] + Math.sin(angle) * 0.3,
        vx: Math.cos(angle) * speed,
        vy: (3.2 + Math.random() * 4.2) * (0.75 + intensity * 0.35),
        vz: Math.sin(angle) * speed,
        life: 0.45 + Math.random() * 0.35,
        color: i % 3 === 0 ? 0xcff7ff : 0xffffff,
        startScale: 0.65 + Math.random() * 0.6,
        endScale: 0.15,
        gravity: 13.5,
        drag: 0.8,
        droplet: true,
      });
    }
  }

  public emitSlap(pos: [number, number, number]): void {
    const colors = [0xffe047, 0xff6b6b, 0xffffff];
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + Math.random() * 0.3;
      const speed = 2.5 + Math.random() * 2.5;
      this.spawnOne({
        x: pos[0],
        y: pos[1] + 0.8,
        z: pos[2],
        vx: Math.cos(angle) * speed,
        vy: 2.2 + Math.random() * 1.8,
        vz: Math.sin(angle) * speed,
        life: 0.38 + Math.random() * 0.18,
        color: colors[i % colors.length],
        startScale: 0.85,
        endScale: 0.1,
        gravity: 5.5,
        drag: 2.2,
        droplet: true,
      });
    }
  }

  public emitWake(x: number, z: number, speed: number): void {
    if (speed < 1.2 || Math.random() > Math.min(0.85, speed * 0.1)) return;
    this.spawnOne({
      x: x + (Math.random() - 0.5) * 2.4,
      y: 0.02,
      z: z + 1.1 + (Math.random() - 0.5) * 0.8,
      vx: (Math.random() - 0.5) * 0.6,
      vy: 0.35 + Math.random() * 0.4,
      vz: 0.6 + Math.random() * 0.8,
      life: 0.42 + Math.random() * 0.2,
      color: 0xe8fbff,
      startScale: 0.42,
      endScale: 0.9,
      gravity: 1.4,
      drag: 1.5,
    });
  }

  public update(dt: number): void {
    for (const p of this.pool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      const t = p.age / p.life;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp;
      p.vz *= damp;
      p.vy = (p.vy - p.gravity * dt);

      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += dt * 1.6;
      p.mesh.rotation.y += dt * 2.2;

      const scale = p.startScale + (p.endScale - p.startScale) * (1 - (1 - t) * (1 - t));
      p.mesh.scale.setScalar(Math.max(0.01, scale));
      p.material.opacity = Math.max(0, (1 - t) * (1 - t * 0.35));
    }
  }

  public clear(): void {
    for (const p of this.pool) {
      p.active = false;
      p.mesh.visible = false;
    }
  }
}
