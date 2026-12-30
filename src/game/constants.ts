import type { CoursePreset, PlayerColorDef, PlayerColorKey, Seat, SeatDef } from '../types';

export const PLAYER_COLORS: Record<PlayerColorKey, PlayerColorDef> = {
  green: {
    key: 'green',
    label: 'Sprout',
    hex: '#3ad16f',
    num: 0x3ad16f,
    cloudHex: '#84f56a',
    cloudNum: 0x84f56a,
    darkHex: '#1c7c3e',
  },
  purple: {
    key: 'purple',
    label: 'Plum',
    hex: '#9d6bff',
    num: 0x9d6bff,
    cloudHex: '#c89eff',
    cloudNum: 0xc89eff,
    darkHex: '#5933a8',
  },
  yellow: {
    key: 'yellow',
    label: 'Bean',
    hex: '#ffd23f',
    num: 0xffd23f,
    cloudHex: '#fff08a',
    cloudNum: 0xfff08a,
    darkHex: '#a37c0d',
  },
  pink: {
    key: 'pink',
    label: 'Peach',
    hex: '#ff6ca8',
    num: 0xff6ca8,
    cloudHex: '#ffb0d0',
    cloudNum: 0xffb0d0,
    darkHex: '#a82a60',
  },
};

export const COLOR_ORDER: PlayerColorKey[] = ['green', 'purple', 'yellow', 'pink'];

export const SEATS: Seat[] = ['N', 'E', 'S', 'W'];

/**
 * Local seat definitions on the raft (forward downriver is -Z).
 * Subtle lateral offsets create non-zero lever arms (tau = r x F)
 * so every off-center fart imparts hilarious yaw torque & tilt.
 */
export const SEAT_DEFS: Record<Seat, SeatDef> = {
  N: {
    seat: 'N',
    label: 'North',
    directionLabel: 'Brake / Back',
    defaultColor: 'green',
    localX: 0.34,
    localZ: -1.45,
    outwardX: 0,
    outwardZ: -1,
    thrustX: 0,
    thrustZ: 1,
    yawOffset: 0,
    adjacent: ['E', 'W'],
  },
  E: {
    seat: 'E',
    label: 'East',
    directionLabel: 'Push Left',
    defaultColor: 'purple',
    localX: 1.42,
    localZ: 0.32,
    outwardX: 1,
    outwardZ: 0,
    thrustX: -1,
    thrustZ: 0,
    yawOffset: -Math.PI / 2,
    adjacent: ['S', 'N'],
  },
  S: {
    seat: 'S',
    label: 'South',
    directionLabel: 'Boost Fwd',
    defaultColor: 'yellow',
    localX: -0.34,
    localZ: 1.45,
    outwardX: 0,
    outwardZ: 1,
    thrustX: 0,
    thrustZ: -1,
    yawOffset: Math.PI,
    adjacent: ['W', 'E'],
  },
  W: {
    seat: 'W',
    label: 'West',
    directionLabel: 'Push Right',
    defaultColor: 'pink',
    localX: -1.42,
    localZ: -0.32,
    outwardX: -1,
    outwardZ: 0,
    thrustX: 1,
    thrustZ: 0,
    yawOffset: Math.PI / 2,
    adjacent: ['N', 'S'],
  },
};

export const PHYSICS = {
  FIXED_DT: 1 / 60,
  MAX_FRAME_DT: 0.05,
  RAFT_RADIUS: 1.78,
  RAFT_MASS: 1.0,
  RAFT_INERTIA: 1.9,
  /** Base horizontal impulse magnitude for quick tap and max hold */
  MIN_THRUST: 6.4,
  MAX_THRUST: 16.2,
  /** Additional rotational torque factor from τ = r × F */
  TORQUE_SCALE: 0.62,
  /** Pitch & roll lean factor driven by thrust */
  TILT_IMPULSE: 0.24,
  /** Water damping coefficients */
  LINEAR_DAMPING: 1.65,
  ANGULAR_DAMPING: 2.85,
  /** Buoyancy spring restoration for pitch/roll */
  TILT_SPRING: 22.0,
  TILT_DAMPING: 5.2,
  /** Max linear speed safety clamp */
  MAX_SPEED: 20.0,
  MAX_YAW_VEL: 5.0,
  /** Gas economy */
  GAS_MAX: 100,
  GAS_RECHARGE_PER_SEC: 25,
  GAS_TAP_COST: 22,
  GAS_MAX_COST: 58,
  CHARGE_TIME_SEC: 1.05,
  SPUTTER_LOCKOUT_SEC: 1.5,
  SLAP_COOLDOWN_SEC: 3.0,
  SLAP_DISABLE_SEC: 1.0,
  /** Impact handling */
  DAMAGE_INVULN_SEC: 1.15,
  MIN_DAMAGE_SPEED: 1.8,
  MAX_HP: 4,
  BANK_RESTITUTION: 0.55,
  ROCK_RESTITUTION: 0.65,
  LOG_RESTITUTION: 0.5,
} as const;

export const COURSE_PRESETS: CoursePreset[] = [
  {
    id: 0,
    name: 'Sunlit Creek',
    subtitle: 'Wide banks, gentle bends & starter boulders',
    seed: 1042,
    riverHalfWidth: 11.5,
    courseLength: 230,
    currentSpeed: 2.15,
    rockCount: 16,
    gateCount: 4,
    logCount: 3,
    difficulty: 'Chill',
  },
  {
    id: 1,
    name: 'Boulder Rapids',
    subtitle: 'Slalom rocks, drifting logs & faster current',
    seed: 2088,
    riverHalfWidth: 10.2,
    courseLength: 270,
    currentSpeed: 2.85,
    rockCount: 25,
    gateCount: 6,
    logCount: 6,
    difficulty: 'Rowdy',
  },
  {
    id: 2,
    name: 'Narrow Gorge',
    subtitle: 'Tight wooden gates & crisscrossing log chaos',
    seed: 3177,
    riverHalfWidth: 8.8,
    courseLength: 310,
    currentSpeed: 3.35,
    rockCount: 32,
    gateCount: 8,
    logCount: 9,
    difficulty: 'Wild',
  },
];

export const NET_BROADCAST_HZ = 30;
export const DEEP_LINK_SCHEME = 'fartraft://join/';
export const PUBLIC_WEB_URL =
  ((import.meta.env.VITE_PUBLIC_WEB_URL as string | undefined)?.trim()) ||
  'https://eeeeexeee.github.io/fartraft-3d/';
export const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
