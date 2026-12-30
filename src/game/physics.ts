import type { CourseData, PlayerState, RaftState, Seat, SimEventCallback } from '../types';
import { PHYSICS, PLAYER_COLORS, SEAT_DEFS, SEATS } from './constants';

export function createInitialRaft(course: CourseData): RaftState {
  return {
    x: course.getCenterX(0),
    y: -0.08,
    z: 0,
    vx: 0,
    vz: -0.8,
    yaw: 0,
    yawVelocity: 0,
    pitch: 0,
    roll: 0,
    pitchVelocity: 0,
    rollVelocity: 0,
    hp: PHYSICS.MAX_HP,
    maxHp: PHYSICS.MAX_HP,
    damageFlash: 0,
    invulnTimer: 0,
    wiggleTimer: 0,
    elapsedTime: 0,
    distanceTraveled: 0,
    status: 'playing',
    sinkProgress: 0,
  };
}

export function createInitialPlayers(customNames?: Partial<Record<Seat, string>>): Record<Seat, PlayerState> {
  const players = {} as Record<Seat, PlayerState>;
  for (const seat of SEATS) {
    const def = SEAT_DEFS[seat];
    players[seat] = {
      seat,
      id: `local-${seat}`,
      name: customNames?.[seat] ?? PLAYER_COLORS[def.defaultColor].label,
      color: def.defaultColor,
      isHost: seat === 'S',
      isBot: false,
      connected: true,
      gas: PHYSICS.GAS_MAX,
      isCharging: false,
      chargeLevel: 0,
      sputterLockout: 0,
      slapDisable: 0,
      slapCooldown: 0,
      slapsGiven: 0,
      slapsTaken: 0,
      fartsFired: 0,
      lastBurstSeq: 0,
      lastSlapSeq: 0,
    };
  }
  return players;
}

/** Rotate local raft point/vector by yaw around +Y (right-handed). */
export function rotateByYaw(lx: number, lz: number, yaw: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [lx * c + lz * s, -lx * s + lz * c];
}

export function getSeatWorldPos(raft: RaftState, seat: Seat): [number, number, number] {
  const def = SEAT_DEFS[seat];
  const [rx, rz] = rotateByYaw(def.localX, def.localZ, raft.yaw);
  return [raft.x + rx, raft.y + 0.55, raft.z + rz];
}

export function getSeatOutwardWorldDir(raft: RaftState, seat: Seat): [number, number] {
  const def = SEAT_DEFS[seat];
  return rotateByYaw(def.outwardX, def.outwardZ, raft.yaw);
}

/**
 * Triggers a fart burst (or sputter penalty when at 0% gas) for a given seat.
 * Applies horizontal thrust impulse opposite the facing edge, yaw torque (tau = r x F),
 * and pitch/roll lean so the raft visibly kicks away from the blast.
 */
export function triggerSeatFart(
  raft: RaftState,
  players: Record<Seat, PlayerState>,
  seat: Seat,
  chargeLevelRaw: number,
  callbacks?: Partial<SimEventCallback>,
): 'fart' | 'sputter' | 'blocked' {
  if (raft.status !== 'playing') return 'blocked';
  const player = players[seat];
  if (!player) return 'blocked';
  if (player.sputterLockout > 0 || player.slapDisable > 0) return 'blocked';

  const charge = Math.max(0, Math.min(1, chargeLevelRaw));
  const worldPos = getSeatWorldPos(raft, seat);
  const worldDir = getSeatOutwardWorldDir(raft, seat);

  // Attempting to fire on an empty gas tank triggers the sputter penalty
  if (player.gas < 4) {
    player.gas = 0;
    player.isCharging = false;
    player.chargeLevel = 0;
    player.sputterLockout = PHYSICS.SPUTTER_LOCKOUT_SEC;
    raft.wiggleTimer = Math.max(raft.wiggleTimer, 0.35);
    raft.pitchVelocity += (Math.random() - 0.5) * 2.1;
    raft.rollVelocity += (Math.random() - 0.5) * 2.1;
    callbacks?.onSputter?.(seat, worldPos, worldDir);
    return 'sputter';
  }

  const desiredCost = PHYSICS.GAS_TAP_COST + charge * (PHYSICS.GAS_MAX_COST - PHYSICS.GAS_TAP_COST);
  const actualScale = Math.min(1, player.gas / desiredCost);
  player.gas = Math.max(0, player.gas - desiredCost);
  player.isCharging = false;
  player.chargeLevel = 0;
  player.fartsFired += 1;

  const effectiveCharge = charge * actualScale;
  const def = SEAT_DEFS[seat];
  const thrustMag = (PHYSICS.MIN_THRUST + effectiveCharge * (PHYSICS.MAX_THRUST - PHYSICS.MIN_THRUST)) * (0.55 + 0.45 * actualScale);

  // Slight organic sway so even straight thrusts wiggle the raft playfully
  const swayAngle = Math.sin(raft.elapsedTime * 3.7 + seat.charCodeAt(0)) * 0.12;
  const sc = Math.cos(swayAngle);
  const ss = Math.sin(swayAngle);
  const localFx = (def.thrustX * sc + def.thrustZ * ss) * thrustMag;
  const localFz = (-def.thrustX * ss + def.thrustZ * sc) * thrustMag;

  const [worldFx, worldFz] = rotateByYaw(localFx, localFz, raft.yaw);

  // Linear impulse
  raft.vx += worldFx / PHYSICS.RAFT_MASS;
  raft.vz += worldFz / PHYSICS.RAFT_MASS;

  // Yaw torque around +Y: tau_y = (r x F)_y = r_z * F_x - r_x * F_z
  const torqueY = (def.localZ * localFx - def.localX * localFz) * PHYSICS.TORQUE_SCALE;
  raft.yawVelocity += torqueY / PHYSICS.RAFT_INERTIA;

  // Brief pitch/roll lean so the raft physically dips opposite the blast
  raft.pitchVelocity += -def.thrustZ * PHYSICS.TILT_IMPULSE * (0.65 + effectiveCharge * 1.1) * 10;
  raft.rollVelocity += def.thrustX * PHYSICS.TILT_IMPULSE * (0.65 + effectiveCharge * 1.1) * 10;

  // Clamp velocity safety bounds
  const speed = Math.hypot(raft.vx, raft.vz);
  if (speed > PHYSICS.MAX_SPEED) {
    const s = PHYSICS.MAX_SPEED / speed;
    raft.vx *= s;
    raft.vz *= s;
  }
  raft.yawVelocity = Math.max(-PHYSICS.MAX_YAW_VEL, Math.min(PHYSICS.MAX_YAW_VEL, raft.yawVelocity));

  const colorHex = PLAYER_COLORS[player.color].cloudHex;
  callbacks?.onFart?.(seat, effectiveCharge, worldPos, worldDir, colorHex);
  return 'fart';
}

export function triggerSeatSlap(
  raft: RaftState,
  players: Record<Seat, PlayerState>,
  attackerSeat: Seat,
  preferredTarget?: Seat | null,
  callbacks?: Partial<SimEventCallback>,
): Seat | null {
  if (raft.status !== 'playing') return null;
  const attacker = players[attackerSeat];
  if (!attacker || attacker.slapCooldown > 0) return null;

  const adjacent = SEAT_DEFS[attackerSeat].adjacent;
  let targetSeat: Seat | null = null;

  if (preferredTarget && adjacent.includes(preferredTarget) && players[preferredTarget]?.connected) {
    targetSeat = preferredTarget;
  } else {
    // Pick the connected adjacent teammate with the highest gas (most chaotic slap!)
    const candidates = adjacent.filter((s) => players[s]?.connected);
    if (candidates.length > 0) {
      candidates.sort((a, b) => players[b].gas - players[a].gas);
      targetSeat = candidates[0];
    } else {
      targetSeat = adjacent[0];
    }
  }

  const target = players[targetSeat];
  if (!target) return null;

  attacker.slapCooldown = PHYSICS.SLAP_COOLDOWN_SEC;
  attacker.slapsGiven += 1;

  target.slapDisable = PHYSICS.SLAP_DISABLE_SEC;
  target.isCharging = false;
  target.chargeLevel = 0;
  target.slapsTaken += 1;

  // Playful wiggle & angular kick
  raft.wiggleTimer = 0.55;
  raft.yawVelocity += (targetSeat === 'E' || targetSeat === 'N' ? 1 : -1) * 1.45;
  raft.rollVelocity += (Math.random() < 0.5 ? -1 : 1) * 4.2;
  raft.pitchVelocity += (Math.random() < 0.5 ? -1 : 1) * 2.8;

  const pos = getSeatWorldPos(raft, targetSeat);
  callbacks?.onSlap?.(attackerSeat, targetSeat, pos);
  return targetSeat;
}

function applyImpact(
  raft: RaftState,
  nx: number,
  nz: number,
  penetration: number,
  restitution: number,
  callbacks?: Partial<SimEventCallback>,
  overrideVelX = 0,
): void {
  raft.x += nx * penetration;
  raft.z += nz * penetration;

  const relVx = raft.vx - overrideVelX;
  const relVz = raft.vz;
  const vn = relVx * nx + relVz * nz;

  if (vn < 0) {
    const impulse = -(1 + restitution) * vn;
    raft.vx += nx * impulse;
    raft.vz += nz * impulse;

    // Subtle spin on glancing hits
    raft.yawVelocity += (Math.random() - 0.5) * Math.min(2.2, Math.abs(vn) * 0.3);
    raft.pitchVelocity += nz * Math.min(4.5, Math.abs(vn) * 0.9);
    raft.rollVelocity += -nx * Math.min(4.5, Math.abs(vn) * 0.9);

    const impactSpeed = Math.abs(vn);
    if (impactSpeed >= PHYSICS.MIN_DAMAGE_SPEED) {
      const canDamage = raft.invulnTimer <= 0 && raft.status === 'playing';
      if (canDamage) {
        raft.hp = Math.max(0, raft.hp - 1);
        raft.damageFlash = 1.0;
        raft.invulnTimer = PHYSICS.DAMAGE_INVULN_SEC;
        if (raft.hp <= 0) {
          raft.status = 'sunk';
          callbacks?.onSink?.(raft.distanceTraveled);
        }
      }
      const contactPos: [number, number, number] = [
        raft.x - nx * PHYSICS.RAFT_RADIUS * 0.85,
        0.15,
        raft.z - nz * PHYSICS.RAFT_RADIUS * 0.85,
      ];
      callbacks?.onImpact?.(contactPos, Math.min(1.5, impactSpeed / 6), canDamage);
    }
  }
}

/**
 * Advances the fixed-timestep 60 FPS raft simulation by `dt` seconds.
 */
export function stepSimulation(
  raft: RaftState,
  players: Record<Seat, PlayerState>,
  course: CourseData,
  dt: number,
  callbacks?: Partial<SimEventCallback>,
): void {
  // Decay visual timers even after end state
  raft.damageFlash = Math.max(0, raft.damageFlash - dt * 2.4);
  raft.invulnTimer = Math.max(0, raft.invulnTimer - dt);
  raft.wiggleTimer = Math.max(0, raft.wiggleTimer - dt);

  // Update moving floating logs deterministically from elapsedTime
  const logTime = raft.elapsedTime;
  for (const log of course.logs) {
    log.currentX = log.baseX + Math.sin(logTime * log.speed + log.phase) * log.amplitude;
  }

  if (raft.status === 'sunk') {
    raft.sinkProgress = Math.min(1, raft.sinkProgress + dt * 0.55);
    raft.y = -0.08 - raft.sinkProgress * 2.8;
    raft.pitch += (0.28 - raft.pitch) * dt * 2.0;
    raft.roll += (0.34 - raft.roll) * dt * 2.0;
    raft.vx *= Math.exp(-3.2 * dt);
    raft.vz *= Math.exp(-3.2 * dt);
    raft.x += raft.vx * dt;
    raft.z += raft.vz * dt;
    return;
  }

  if (raft.status === 'finished') {
    raft.vx *= Math.exp(-2.2 * dt);
    raft.vz *= Math.exp(-1.5 * dt);
    raft.x += raft.vx * dt;
    raft.z += raft.vz * dt;
    raft.yawVelocity *= Math.exp(-2.5 * dt);
    raft.yaw += raft.yawVelocity * dt;
    raft.pitch *= Math.exp(-3 * dt);
    raft.roll *= Math.exp(-3 * dt);
    return;
  }

  raft.elapsedTime += dt;

  // Update player meters & timers
  for (const seat of SEATS) {
    const p = players[seat];
    p.slapCooldown = Math.max(0, p.slapCooldown - dt);
    p.slapDisable = Math.max(0, p.slapDisable - dt);

    if (p.sputterLockout > 0) {
      p.sputterLockout = Math.max(0, p.sputterLockout - dt);
    } else if (p.isCharging && p.slapDisable <= 0) {
      p.chargeLevel = Math.min(1, p.chargeLevel + dt / PHYSICS.CHARGE_TIME_SEC);
      // Slight gas bleed while holding max charge builds tension without starving the player
      if (p.gas > 0) {
        p.gas = Math.max(0, p.gas - dt * 2.5);
      }
    } else {
      p.gas = Math.min(PHYSICS.GAS_MAX, p.gas + PHYSICS.GAS_RECHARGE_PER_SEC * dt);
    }
  }

  // Gentle forward river current following the river centerline tangent
  const centerHere = course.getCenterX(raft.z);
  const centerAhead = course.getCenterX(raft.z - 2.0);
  const tangentX = centerAhead - centerHere;
  const tangentZ = -2.0;
  const tLen = Math.hypot(tangentX, tangentZ) || 1;
  const currVx = (tangentX / tLen) * course.preset.currentSpeed;
  const currVz = (tangentZ / tLen) * course.preset.currentSpeed;

  // Pull raft smoothly toward river current velocity with water linear damping
  const damp = Math.exp(-PHYSICS.LINEAR_DAMPING * dt);
  raft.vx = currVx + (raft.vx - currVx) * damp;
  raft.vz = currVz + (raft.vz - currVz) * damp;

  // Angular damping
  raft.yawVelocity *= Math.exp(-PHYSICS.ANGULAR_DAMPING * dt);

  // Integrate horizontal pose
  raft.x += raft.vx * dt;
  raft.z += raft.vz * dt;
  raft.yaw += raft.yawVelocity * dt;

  // Buoyancy spring-damper for pitch & roll + playful wiggle oscillation on slap
  const wiggle = raft.wiggleTimer > 0 ? Math.sin(raft.elapsedTime * 38) * raft.wiggleTimer * 0.22 : 0;
  const pitchAcc = -PHYSICS.TILT_SPRING * raft.pitch - PHYSICS.TILT_DAMPING * raft.pitchVelocity;
  const rollAcc = -PHYSICS.TILT_SPRING * raft.roll - PHYSICS.TILT_DAMPING * raft.rollVelocity;
  raft.pitchVelocity += pitchAcc * dt;
  raft.rollVelocity += rollAcc * dt;
  raft.pitch = Math.max(-0.42, Math.min(0.42, raft.pitch + raft.pitchVelocity * dt + wiggle * 0.35));
  raft.roll = Math.max(-0.42, Math.min(0.42, raft.roll + raft.rollVelocity * dt + wiggle));

  // Subtle vertical bobbing on the river surface
  raft.y = -0.09 + Math.sin(raft.elapsedTime * 2.9 + raft.z * 0.14) * 0.055;

  // Clamp start boundary so players can't reverse endlessly up-river
  if (raft.z > 6) {
    raft.z = 6;
    if (raft.vz > 0) raft.vz = -raft.vz * 0.4;
  }

  // Track best forward distance
  raft.distanceTraveled = Math.max(raft.distanceTraveled, Math.max(0, -raft.z));

  // --- Collision: River Banks ---
  const centerX = course.getCenterX(raft.z);
  const maxBankOffset = course.preset.riverHalfWidth - PHYSICS.RAFT_RADIUS;
  const dxBank = raft.x - centerX;
  if (dxBank > maxBankOffset) {
    applyImpact(raft, -1, 0, dxBank - maxBankOffset, PHYSICS.BANK_RESTITUTION, callbacks);
  } else if (dxBank < -maxBankOffset) {
    applyImpact(raft, 1, 0, -maxBankOffset - dxBank, PHYSICS.BANK_RESTITUTION, callbacks);
  }

  // --- Collision: Jagged Rocks ---
  for (const rock of course.rocks) {
    const dx = raft.x - rock.x;
    const dz = raft.z - rock.z;
    const minDist = PHYSICS.RAFT_RADIUS + rock.radius * 0.86;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      const dist = Math.sqrt(distSq) || 0.001;
      applyImpact(raft, dx / dist, dz / dist, minDist - dist, PHYSICS.ROCK_RESTITUTION, callbacks);
    }
  }

  // --- Collision: Wooden Gate Posts ---
  for (const gate of course.gates) {
    if (Math.abs(raft.z - gate.z) > PHYSICS.RAFT_RADIUS + gate.postRadius + 1.2) continue;
    for (const side of [-1, 1]) {
      const postX = gate.x + side * gate.halfWidth;
      const dx = raft.x - postX;
      const dz = raft.z - gate.z;
      const minDist = PHYSICS.RAFT_RADIUS + gate.postRadius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq) || 0.001;
        applyImpact(raft, dx / dist, dz / dist, minDist - dist, PHYSICS.ROCK_RESTITUTION, callbacks);
      }
    }
  }

  // --- Collision: Moving Hazard Logs (capsule vs circle) ---
  for (const log of course.logs) {
    if (Math.abs(raft.z - log.z) > PHYSICS.RAFT_RADIUS + log.radius + 0.8) continue;
    const closestX = Math.max(log.currentX - log.halfLength, Math.min(log.currentX + log.halfLength, raft.x));
    const dx = raft.x - closestX;
    const dz = raft.z - log.z;
    const minDist = PHYSICS.RAFT_RADIUS + log.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist) {
      const dist = Math.sqrt(distSq) || 0.001;
      const logVx = Math.cos(logTime * log.speed + log.phase) * log.amplitude * log.speed;
      applyImpact(raft, dx / dist, dz / dist, minDist - dist, PHYSICS.LOG_RESTITUTION, callbacks, logVx);
    }
  }

  // --- Finish Line ---
  if (raft.z <= -course.preset.courseLength) {
    raft.status = 'finished';
    raft.distanceTraveled = course.preset.courseLength;
    callbacks?.onFinish?.(raft.elapsedTime);
  }
}
