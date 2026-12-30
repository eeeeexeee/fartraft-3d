import * as THREE from 'three';
import type { CourseData, NetworkRaftSnapshot, PlayerState, RaftState, Seat } from '../types';
import { AudioManager } from './audio';
import { PHYSICS, PLAYER_COLORS, SEATS } from './constants';
import { buildCourse } from './courses';
import { buildCourseWorld, createRaftRig, setCharacterColor, type RaftRig, type WorldRefs } from './models';
import { ParticleSystem } from './particles';
import {
  createInitialPlayers,
  createInitialRaft,
  getSeatOutwardWorldDir,
  getSeatWorldPos,
  stepSimulation,
  triggerSeatFart,
  triggerSeatSlap,
} from './physics';

export interface EngineCallbacks {
  onHudTick: (raft: RaftState, players: Record<Seat, PlayerState>, course: CourseData) => void;
  onNetTick?: (raft: RaftState, players: Record<Seat, PlayerState>, course: CourseData) => void;
  onFinish: (time: number, raft: RaftState, players: Record<Seat, PlayerState>) => void;
  onSink: (distance: number, raft: RaftState, players: Record<Seat, PlayerState>) => void;
  onFxBroadcast?: (fx: {
    type: 'fart' | 'sputter' | 'slap' | 'hit';
    seat?: Seat;
    x: number;
    y: number;
    z: number;
    dirX?: number;
    dirZ?: number;
    power?: number;
    colorHex?: string;
  }) => void;
}

/**
 * Owns the Three.js scene, renderer, chase camera, water ripple animation,
 * particle system, and fixed-timestep 60 FPS loop (plus guest prediction & extrapolation).
 */
export class GameEngine {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raftRig: RaftRig;
  private particles: ParticleSystem;
  private world: WorldRefs;

  public course: CourseData;
  public raft: RaftState;
  public players: Record<Seat, PlayerState>;
  public audio: AudioManager;

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private accumulator = 0;
  private waterTime = 0;
  private hudTimer = 0;
  private shakeIntensity = 0;
  private runningMode: 'preview' | 'host' | 'guest' = 'preview';
  private guestLocalSeat: Seat = 'S';
  private localHighlightSeat: Seat | null = null;
  private expectedRaceId = 0;
  private suppressSelfFartUntil = 0;
  private suppressSelfSlapUntil = 0;

  private camPos = new THREE.Vector3(0, 9.8, 12.2);
  private camLook = new THREE.Vector3(0, 0.2, -5.0);
  private targetSnapshot: NetworkRaftSnapshot | null = null;
  private lastSnapshotReceivedMs = 0;
  private lastAppliedFxSeq = -1;

  constructor(private readonly container: HTMLElement, private readonly callbacks: EngineCallbacks) {
    this.audio = new AudioManager();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    // Bright daylight stylized sky & river mist
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x88dcfa);
    this.scene.fog = new THREE.FogExp2(0x9be2f7, 0.0115);

    this.camera = new THREE.PerspectiveCamera(
      52,
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
      0.5,
      210,
    );
    this.camera.position.copy(this.camPos);

    // Lighting rig: warm sunlight + sky/river hemisphere bounce
    const hemi = new THREE.HemisphereLight(0xd9f7ff, 0x3f8f4f, 0.92);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4d6, 1.45);
    sun.position.set(18, 32, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 90;
    const d = 24;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    this.scene.add(sun);

    this.particles = new ParticleSystem(150);
    this.scene.add(this.particles.group);

    this.raftRig = createRaftRig();
    this.scene.add(this.raftRig.root);

    this.course = buildCourse(0);
    this.world = buildCourseWorld(this.course);
    this.scene.add(this.world.group);

    this.raft = createInitialRaft(this.course);
    this.players = createInitialPlayers();
    this.syncCharacterColors();

    window.addEventListener('resize', this.handleResize);
    this.startLoop();
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    // Slightly widen FOV on narrow portrait screens so banks & gates stay visible
    this.camera.fov = w < h ? 62 : 50;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  public loadCourse(courseId: number, seedOverride?: number): void {
    this.scene.remove(this.world.group);
    this.course = buildCourse(courseId, seedOverride);
    this.world = buildCourseWorld(this.course);
    this.scene.add(this.world.group);
    this.particles.clear();
  }

  public setMode(mode: 'preview' | 'host' | 'guest'): void {
    this.runningMode = mode;
    if (mode !== 'guest') {
      this.targetSnapshot = null;
    }
  }

  public setLocalHighlightSeat(seat: Seat | null): void {
    this.localHighlightSeat = seat;
  }

  public setExpectedRaceId(raceId: number): void {
    this.expectedRaceId = raceId;
    this.targetSnapshot = null;
    this.lastAppliedFxSeq = -1;
  }

  public resetRace(courseId: number, seedOverride?: number, playerOverrides?: Partial<Record<Seat, Partial<PlayerState>>>): void {
    this.loadCourse(courseId, seedOverride);
    this.raft = createInitialRaft(this.course);
    this.players = createInitialPlayers();

    if (playerOverrides) {
      for (const seat of SEATS) {
        if (playerOverrides[seat]) {
          Object.assign(this.players[seat], playerOverrides[seat]);
        }
      }
    }

    this.syncCharacterColors();
    this.shakeIntensity = 0;
    this.targetSnapshot = null;
    this.lastSnapshotReceivedMs = 0;
    this.lastAppliedFxSeq = -1;
    this.suppressSelfFartUntil = 0;
    this.suppressSelfSlapUntil = 0;
    this.camPos.set(this.raft.x, 9.8, this.raft.z + 12.2);
    this.camLook.set(this.raft.x, 0.2, this.raft.z - 5.2);
    this.callbacks.onHudTick(this.raft, this.players, this.course);
  }

  public syncCharacterColors(): void {
    for (const seat of SEATS) {
      setCharacterColor(this.raftRig.characters[seat], this.players[seat].color);
    }
  }

  public setCharging(seat: Seat, charging: boolean): void {
    const p = this.players[seat];
    if (!p) return;
    if (charging && (p.sputterLockout > 0 || p.slapDisable > 0)) {
      p.isCharging = false;
      p.chargeLevel = 0;
      return;
    }
    p.isCharging = charging;
    if (!charging) {
      p.chargeLevel = 0;
    }
  }

  public fireFart(seat: Seat, chargeLevel: number): 'fart' | 'sputter' | 'blocked' {
    this.audio.unlock();
    const res = triggerSeatFart(this.raft, this.players, seat, chargeLevel, {
      onFart: (_s, power, pos, dir, colorHex) => {
        this.particles.emitFart(pos, dir, colorHex, power);
        this.raftRig.characters[seat].squash = 1.0 + power * 0.55;
        this.audio.play(power > 0.45 ? 'fart_long' : 'fart_short', 0.72 + power * 0.35);
        if (power > 0.55) {
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.26 + power * 0.34);
        }
        this.callbacks.onFxBroadcast?.({
          type: 'fart',
          seat,
          x: pos[0],
          y: pos[1],
          z: pos[2],
          dirX: dir[0],
          dirZ: dir[1],
          power,
          colorHex,
        });
      },
      onSputter: (_s, pos, dir) => {
        this.particles.emitSputter(pos, dir);
        this.raftRig.characters[seat].wiggle = 1.0;
        this.audio.play('sputter', 0.9);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.42);
        this.callbacks.onFxBroadcast?.({
          type: 'sputter',
          seat,
          x: pos[0],
          y: pos[1],
          z: pos[2],
          dirX: dir[0],
          dirZ: dir[1],
        });
      },
    });
    return res;
  }

  public fireSlap(attackerSeat: Seat, preferredTarget?: Seat | null): Seat | null {
    this.audio.unlock();
    return triggerSeatSlap(this.raft, this.players, attackerSeat, preferredTarget, {
      onSlap: (_a, target, pos) => {
        this.particles.emitSlap(pos);
        this.raftRig.characters[target].wiggle = 1.4;
        this.audio.play('slap', 0.95);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.32);
        this.callbacks.onFxBroadcast?.({
          type: 'slap',
          seat: target,
          x: pos[0],
          y: pos[1],
          z: pos[2],
        });
      },
    });
  }

  public setGuestLocalSeat(seat: Seat): void {
    this.guestLocalSeat = seat;
  }

  /** Instant 0ms local visual/audio feedback when a guest releases a fart. */
  public predictGuestFart(seat: Seat, chargeLevelRaw: number): 'fart' | 'sputter' | 'blocked' {
    this.audio.unlock();
    const p = this.players[seat];
    if (!p || this.raft.status !== 'playing') return 'blocked';
    if (p.sputterLockout > 0 || p.slapDisable > 0) return 'blocked';

    const charge = Math.max(0, Math.min(1, chargeLevelRaw));
    const pos = getSeatWorldPos(this.raft, seat);
    const dir = getSeatOutwardWorldDir(this.raft, seat);

    p.isCharging = false;
    p.chargeLevel = 0;
    this.suppressSelfFartUntil = performance.now() + 900;

    if (p.gas < 4) {
      p.gas = 0;
      p.sputterLockout = PHYSICS.SPUTTER_LOCKOUT_SEC;
      this.particles.emitSputter(pos, dir);
      this.raftRig.characters[seat].wiggle = 1.0;
      this.audio.play('sputter', 0.9);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.42);
      return 'sputter';
    }

    const desiredCost = PHYSICS.GAS_TAP_COST + charge * (PHYSICS.GAS_MAX_COST - PHYSICS.GAS_TAP_COST);
    p.gas = Math.max(0, p.gas - desiredCost);
    const colorHex = PLAYER_COLORS[p.color].cloudHex;
    this.particles.emitFart(pos, dir, colorHex, charge);
    this.raftRig.characters[seat].squash = 1.0 + charge * 0.55;
    this.audio.play(charge > 0.45 ? 'fart_long' : 'fart_short', 0.72 + charge * 0.35);
    if (charge > 0.55) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.26 + charge * 0.34);
    }
    return 'fart';
  }

  /** Instant 0ms local visual/audio feedback when a guest slaps a teammate. */
  public predictGuestSlap(attackerSeat: Seat, targetSeat: Seat): void {
    this.audio.unlock();
    const attacker = this.players[attackerSeat];
    if (!attacker || attacker.slapCooldown > 0 || this.raft.status !== 'playing') return;
    attacker.slapCooldown = PHYSICS.SLAP_COOLDOWN_SEC;
    this.suppressSelfSlapUntil = performance.now() + 900;
    const pos = getSeatWorldPos(this.raft, targetSeat);
    this.particles.emitSlap(pos);
    this.raftRig.characters[targetSeat].wiggle = 1.4;
    this.audio.play('slap', 0.95);
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.32);
  }

  private playRemoteFx(fx: NonNullable<NetworkRaftSnapshot['fx']>): void {
    const now = performance.now();
    // Skip echoing back an event this guest already predicted locally in 0ms
    if (this.runningMode === 'guest' && fx.seat === this.guestLocalSeat) {
      if ((fx.type === 'fart' || fx.type === 'sputter') && now < this.suppressSelfFartUntil) {
        return;
      }
      if (fx.type === 'slap' && now < this.suppressSelfSlapUntil) {
        return;
      }
    }

    if (fx.type === 'fart') {
      this.particles.emitFart([fx.x, fx.y, fx.z], [fx.dirX ?? 0, fx.dirZ ?? 1], fx.colorHex ?? '#84f56a', fx.power ?? 0.3);
      if (fx.seat) this.raftRig.characters[fx.seat].squash = 1.0 + (fx.power ?? 0.3) * 0.5;
      this.audio.play((fx.power ?? 0) > 0.45 ? 'fart_long' : 'fart_short', 0.78);
      if ((fx.power ?? 0) > 0.55) this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
    } else if (fx.type === 'sputter') {
      this.particles.emitSputter([fx.x, fx.y, fx.z], [fx.dirX ?? 0, fx.dirZ ?? 1]);
      if (fx.seat) this.raftRig.characters[fx.seat].wiggle = 1.0;
      this.audio.play('sputter', 0.9);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.4);
    } else if (fx.type === 'slap') {
      this.particles.emitSlap([fx.x, fx.y, fx.z]);
      if (fx.seat) this.raftRig.characters[fx.seat].wiggle = 1.4;
      this.audio.play('slap', 0.95);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.3);
    } else if (fx.type === 'hit') {
      this.particles.emitSplash([fx.x, fx.y, fx.z], 1.15);
      this.audio.play('splash', 0.9);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.55);
    }
  }

  public applyNetworkSnapshot(snap: NetworkRaftSnapshot): void {
    // Ignore stale snapshots left over from a previous race on Play Again
    if (this.expectedRaceId > 0 && snap.raceId !== undefined && snap.raceId !== this.expectedRaceId) {
      return;
    }
    this.targetSnapshot = snap;
    this.lastSnapshotReceivedMs = performance.now();

    const list = snap.fxList && snap.fxList.length > 0 ? snap.fxList : snap.fx ? [snap.fx] : [];
    for (const fx of list) {
      if (fx.seq > this.lastAppliedFxSeq) {
        this.lastAppliedFxSeq = fx.seq;
        this.playRemoteFx(fx);
      }
    }
  }

  private startLoop(): void {
    this.lastFrameMs = performance.now();
    const tick = (nowMs: number) => {
      this.rafId = requestAnimationFrame(tick);
      const rawDt = Math.min(PHYSICS.MAX_FRAME_DT, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      this.waterTime += rawDt;

      if (this.runningMode === 'host') {
        this.accumulator += rawDt;
        while (this.accumulator >= PHYSICS.FIXED_DT) {
          stepSimulation(this.raft, this.players, this.course, PHYSICS.FIXED_DT, {
            onImpact: (pos, intensity, damaged) => {
              this.particles.emitSplash(pos, intensity);
              this.audio.play('splash', Math.min(1, 0.45 + intensity * 0.45));
              this.shakeIntensity = Math.max(this.shakeIntensity, damaged ? 0.62 : 0.25);
              if (damaged) {
                this.callbacks.onFxBroadcast?.({ type: 'hit', x: pos[0], y: pos[1], z: pos[2] });
              }
            },
            onFinish: (time) => {
              this.audio.playVictory();
              this.callbacks.onFinish(time, this.raft, this.players);
            },
            onSink: (distance) => {
              this.audio.play('splash', 1.0);
              this.shakeIntensity = 0.85;
              this.callbacks.onSink(distance, this.raft, this.players);
            },
          });
          this.accumulator -= PHYSICS.FIXED_DT;
        }
        // Flush network state immediately on FX events or at NET_BROADCAST_HZ without waiting for HUD tick
        this.callbacks.onNetTick?.(this.raft, this.players, this.course);
      } else if (this.runningMode === 'guest' && this.targetSnapshot) {
        const s = this.targetSnapshot;
        // Dead-reckoning extrapolation up to 180ms ahead using host velocity so guests don't trail behind
        const extrapSec = Math.min(0.18, Math.max(0, (nowMs - this.lastSnapshotReceivedMs) / 1000));
        const targetX = s.x + s.vx * extrapSec;
        const targetZ = s.z + s.vz * extrapSec;
        const targetYaw = s.yaw + s.yawVelocity * extrapSec;

        const alpha = 1 - Math.exp(-18 * rawDt);
        this.raft.x += (targetX - this.raft.x) * alpha;
        this.raft.y += (s.y - this.raft.y) * alpha;
        this.raft.z += (targetZ - this.raft.z) * alpha;
        this.raft.vx = s.vx;
        this.raft.vz = s.vz;
        // Shortest-angle yaw lerp
        let dyaw = targetYaw - this.raft.yaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        this.raft.yaw += dyaw * alpha;
        this.raft.pitch += (s.pitch - this.raft.pitch) * alpha;
        this.raft.roll += (s.roll - this.raft.roll) * alpha;
        this.raft.yawVelocity = s.yawVelocity;
        this.raft.hp = s.hp;
        this.raft.elapsedTime = s.elapsedTime + extrapSec;
        this.raft.damageFlash = s.damageFlash;
        this.raft.wiggleTimer = s.wiggleTimer;
        this.raft.sinkProgress = s.sinkProgress;
        this.raft.distanceTraveled = Math.max(this.raft.distanceTraveled, Math.max(0, -this.raft.z));

        // Advance guest's own local charge meter & cooldowns smoothly at 60 FPS
        const localP = this.players[this.guestLocalSeat];
        if (localP && s.status === 'playing') {
          localP.slapCooldown = Math.max(0, localP.slapCooldown - rawDt);
          localP.slapDisable = Math.max(0, localP.slapDisable - rawDt);
          if (localP.sputterLockout > 0) {
            localP.sputterLockout = Math.max(0, localP.sputterLockout - rawDt);
          } else if (localP.isCharging && localP.slapDisable <= 0) {
            localP.chargeLevel = Math.min(1, localP.chargeLevel + rawDt / PHYSICS.CHARGE_TIME_SEC);
          } else {
            localP.gas = Math.min(PHYSICS.GAS_MAX, localP.gas + PHYSICS.GAS_RECHARGE_PER_SEC * rawDt);
          }
        }

        const prevStatus = this.raft.status;
        this.raft.status = s.status;
        if (prevStatus === 'playing' && s.status === 'finished') {
          this.audio.playVictory();
          this.callbacks.onFinish(s.elapsedTime, this.raft, this.players);
        } else if (prevStatus === 'playing' && s.status === 'sunk') {
          this.audio.play('splash', 1.0);
          this.callbacks.onSink(this.raft.distanceTraveled, this.raft, this.players);
        }

        // Sync moving logs deterministically using host elapsedTime + extrapSec
        for (const log of this.course.logs) {
          log.currentX = log.baseX + Math.sin(this.raft.elapsedTime * log.speed + log.phase) * log.amplitude;
        }
      } else {
        // Live animated preview cruise for Home & Lobby background
        const cruiseZ = -((this.waterTime * 2.2) % (this.course.preset.courseLength * 0.55));
        this.raft.z = cruiseZ;
        this.raft.x = this.course.getCenterX(cruiseZ) + Math.sin(this.waterTime * 0.85) * 1.6;
        this.raft.y = -0.06 + Math.sin(this.waterTime * 2.8) * 0.06;
        this.raft.yaw = Math.sin(this.waterTime * 0.65) * 0.35;
        this.raft.pitch = Math.cos(this.waterTime * 2.1) * 0.05;
        this.raft.roll = Math.sin(this.waterTime * 1.9) * 0.07;
        for (const log of this.course.logs) {
          log.currentX = log.baseX + Math.sin(this.waterTime * log.speed + log.phase) * log.amplitude;
        }
      }

      this.updateVisuals(rawDt);
      this.renderer.render(this.scene, this.camera);

      this.hudTimer += rawDt;
      if (this.hudTimer >= 0.05) {
        this.hudTimer = 0;
        this.callbacks.onHudTick(this.raft, this.players, this.course);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private updateVisuals(dt: number): void {
    // 1. Update raft transform & damage red flash
    this.raftRig.root.position.set(this.raft.x, this.raft.y, this.raft.z);
    this.raftRig.raftBody.rotation.order = 'YXZ';
    this.raftRig.raftBody.rotation.set(this.raft.pitch, this.raft.yaw, this.raft.roll);

    const flash = this.raft.damageFlash;
    for (const mat of this.raftRig.woodMats) {
      mat.emissive.setHex(flash > 0.02 ? 0xff2211 : 0x000000);
      mat.emissiveIntensity = flash * 0.85;
    }

    // 2. Animate characters (squash-stretch burst, charge swell, slap wiggle, dangling legs)
    for (const seat of SEATS) {
      const rig = this.raftRig.characters[seat];
      const p = this.players[seat];
      rig.root.visible = p.connected || this.runningMode === 'preview';

      rig.squash = Math.max(0, rig.squash - dt * 3.4);
      rig.wiggle = Math.max(0, rig.wiggle - dt * 2.5);

      const charge = p.isCharging ? p.chargeLevel : 0;
      const tremor = charge > 0.25 ? Math.sin(this.waterTime * 48) * charge * 0.05 : 0;

      const scaleY = 1 - rig.squash * 0.28 + charge * 0.14;
      const scaleXZ = 1 + rig.squash * 0.24 + charge * 0.2;
      rig.bodyPivot.scale.set(scaleXZ, Math.max(0.62, scaleY), scaleXZ);

      const slapRot = (p.slapDisable > 0 || rig.wiggle > 0.05) ? Math.sin(this.waterTime * 34) * 0.34 : 0;
      rig.bodyPivot.rotation.set(tremor, 0, slapRot);

      // Cute charge puff behind butt
      if (charge > 0.05) {
        rig.chargeGlow.scale.setScalar(0.5 + charge * 1.45);
        rig.chargeGlowMat.opacity = 0.22 + charge * 0.52;
      } else {
        rig.chargeGlowMat.opacity = 0;
      }

      // Stun stars when slapped or sputtered
      const stunned = p.slapDisable > 0 || p.sputterLockout > 0;
      rig.stunStars.visible = stunned;
      if (stunned) {
        rig.stunStars.rotation.y += dt * 7.0;
      }

      // Highlight local player clearly with pulsing ring + floating YOU chevron
      const isMe = this.runningMode !== 'preview' && this.localHighlightSeat === seat && p.connected;
      rig.youRing.visible = isMe;
      rig.youMarker.visible = isMe;
      if (isMe) {
        const pulse = 1 + Math.sin(this.waterTime * 6.0) * 0.12;
        rig.youRing.scale.setScalar(pulse);
        rig.youRingMat.color.setHex(Math.sin(this.waterTime * 6.0) > 0 ? 0xffe047 : 0xffffff);
        rig.youMarker.position.y = 1.66 + Math.sin(this.waterTime * 4.8) * 0.1;
      }

      // Kicking feet
      const kick = Math.sin(this.waterTime * (4.5 + Math.hypot(this.raft.vx, this.raft.vz) * 0.5) + seat.charCodeAt(0)) * 0.26;
      rig.leftLeg.rotation.x = -0.55 + kick;
      rig.rightLeg.rotation.x = -0.55 - kick;
    }

    // 3. Emit trailing foam wake
    const speed = Math.hypot(this.raft.vx, this.raft.vz);
    this.particles.emitWake(this.raft.x, this.raft.z, speed);
    this.particles.update(dt);

    // 4. Animate scrolling river water vertex ripples
    const pos = this.world.waterGeo.attributes.position as THREE.BufferAttribute;
    const t = this.waterTime * 3.1;
    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      // Only ripple verts near the camera for ultra-smooth mobile 60 FPS
      if (Math.abs(wz - (this.raft.z - 10)) < 68) {
        const y = Math.sin(wx * 0.42 + t * 0.7) * 0.08 + Math.cos(wz * 0.32 + t) * 0.11;
        pos.setY(i, y);
      }
    }
    pos.needsUpdate = true;

    // Scrolling foam lines downriver
    for (const streak of this.world.foamStreaks) {
      streak.position.z -= dt * (this.course.preset.currentSpeed * 1.45);
      if (streak.position.z < this.raft.z - 75) {
        streak.position.z = this.raft.z + 32;
      } else if (streak.position.z > this.raft.z + 34) {
        streak.position.z = this.raft.z - 70;
      }
      const lane = (streak.userData.laneOffset as number) ?? 0;
      streak.position.x = this.course.getCenterX(streak.position.z) + lane * this.course.preset.riverHalfWidth * 1.65;
    }

    // Moving hazard logs
    for (let i = 0; i < this.course.logs.length; i++) {
      const log = this.course.logs[i];
      const mesh = this.world.movingLogMeshes[i];
      if (mesh) {
        mesh.position.x = log.currentX;
        mesh.position.y = 0.04 + Math.sin(this.waterTime * 3.2 + log.phase) * 0.05;
        mesh.rotation.x = this.waterTime * 0.6;
      }
    }

    // 5. Angled 3D chase/isometric camera with dynamic tilt, lag & shake
    const isPreview = this.runningMode === 'preview';
    const desiredCamX = isPreview
      ? this.raft.x + Math.sin(this.waterTime * 0.32) * 5.2
      : this.raft.x * 0.84 + this.raft.vx * 0.14;
    const desiredCamY = isPreview ? 8.2 : 10.4;
    const desiredCamZ = this.raft.z + (isPreview ? 11.2 : 13.0);
    const desiredLookX = this.raft.x * 0.92;
    const desiredLookZ = this.raft.z - (isPreview ? 3.5 : 5.4);

    const lag = 1 - Math.exp(-5.4 * dt);
    this.camPos.x += (desiredCamX - this.camPos.x) * lag;
    this.camPos.y += (desiredCamY - this.camPos.y) * lag;
    this.camPos.z += (desiredCamZ - this.camPos.z) * lag;

    this.camLook.x += (desiredLookX - this.camLook.x) * (lag * 1.2);
    this.camLook.z += (desiredLookZ - this.camLook.z) * (lag * 1.2);

    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.4);
    const sx = (Math.random() - 0.5) * this.shakeIntensity * 0.9;
    const sy = (Math.random() - 0.5) * this.shakeIntensity * 0.9;

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook.x, this.camLook.y, this.camLook.z);
    // Subtle dynamic roll following lateral drift
    this.camera.rotation.z += Math.max(-0.045, Math.min(0.045, -this.raft.vx * 0.004));
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }
}
