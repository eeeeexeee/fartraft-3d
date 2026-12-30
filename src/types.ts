export type Seat = 'N' | 'E' | 'S' | 'W';

export type ScreenMode = 'home' | 'lobby' | 'playing' | 'ended';

export type GameMode = 'local' | 'online';

export type RoomStatus = 'lobby' | 'playing' | 'finished' | 'sunk';

export type PlayerColorKey = 'green' | 'purple' | 'yellow' | 'pink';

export interface PlayerColorDef {
  key: PlayerColorKey;
  label: string;
  hex: string;
  num: number;
  cloudHex: string;
  cloudNum: number;
  darkHex: string;
}

export interface SeatDef {
  seat: Seat;
  label: string;
  directionLabel: string;
  defaultColor: PlayerColorKey;
  /** Local attachment position on the raft deck (x right, z backward) */
  localX: number;
  localZ: number;
  /** Direction the character's butt faces (fart cloud shoots this way) */
  outwardX: number;
  outwardZ: number;
  /** Thrust vector applied to raft (opposite of outward) */
  thrustX: number;
  thrustZ: number;
  /** Facing Y rotation in Three.js so character faces away from center or clings looking outward */
  yawOffset: number;
  /** Adjacent slap targets in clockwise/counter-clockwise preference */
  adjacent: Seat[];
}

export interface PlayerState {
  seat: Seat;
  id: string;
  name: string;
  color: PlayerColorKey;
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
  gas: number; // 0..100
  isCharging: boolean;
  chargeLevel: number; // 0..1
  sputterLockout: number; // seconds remaining
  slapDisable: number; // seconds remaining
  slapCooldown: number; // seconds remaining
  slapsGiven: number;
  slapsTaken: number;
  fartsFired: number;
  lastBurstSeq: number;
  lastSlapSeq: number;
}

export interface PlayerInputPacket {
  isCharging: boolean;
  chargeLevel: number;
  burstSeq: number;
  burstPower: number; // 0..1 snapshot at release
  slapSeq: number;
  slapTargetSeat: Seat | null;
  updatedAt: number;
}

export interface RaftState {
  x: number;
  y: number; // vertical sink depth (0 afloat, negative sinking)
  z: number; // river runs from 0 down to -courseLength
  vx: number;
  vz: number;
  yaw: number;
  yawVelocity: number;
  pitch: number;
  roll: number;
  pitchVelocity: number;
  rollVelocity: number;
  hp: number;
  maxHp: number;
  damageFlash: number; // 0..1
  invulnTimer: number; // seconds after hit to prevent multi-hit drain
  wiggleTimer: number; // raft wiggle on slap
  elapsedTime: number;
  distanceTraveled: number;
  status: RoomStatus;
  sinkProgress: number; // 0..1
}

export interface RockObstacle {
  id: number;
  x: number;
  z: number;
  radius: number;
  height: number;
  rotation: number;
  variant: number;
}

export interface GateObstacle {
  id: number;
  x: number;
  z: number;
  halfWidth: number;
  postRadius: number;
  tilt: number;
}

export interface MovingLogObstacle {
  id: number;
  baseX: number;
  z: number;
  halfLength: number;
  radius: number;
  amplitude: number;
  speed: number;
  phase: number;
  currentX: number;
}

export interface TreeProp {
  x: number;
  z: number;
  scale: number;
  variant: number;
  rotation: number;
}

export interface CoursePreset {
  id: number;
  name: string;
  subtitle: string;
  seed: number;
  riverHalfWidth: number;
  courseLength: number;
  currentSpeed: number;
  rockCount: number;
  gateCount: number;
  logCount: number;
  difficulty: 'Chill' | 'Rowdy' | 'Wild';
}

export interface CourseData {
  preset: CoursePreset;
  seed: number;
  rocks: RockObstacle[];
  gates: GateObstacle[];
  logs: MovingLogObstacle[];
  trees: TreeProp[];
  /** River centerline X offset at a given Z */
  getCenterX: (z: number) => number;
}

export interface FxEvent {
  seq: number;
  type: 'fart' | 'sputter' | 'slap' | 'hit' | 'splash' | 'finish' | 'sink';
  seat?: Seat;
  x: number;
  y: number;
  z: number;
  dirX?: number;
  dirZ?: number;
  power?: number;
  colorHex?: string;
}

export interface CompactPlayerState {
  gas: number;
  isCharging: boolean;
  chargeLevel: number;
  sputterLockout: number;
  slapDisable: number;
  slapCooldown: number;
  slapsGiven: number;
  slapsTaken: number;
  fartsFired: number;
}

export interface NetworkRaftSnapshot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  yawVelocity: number;
  hp: number;
  elapsedTime: number;
  status: RoomStatus;
  courseId: number;
  courseSeed: number;
  damageFlash: number;
  wiggleTimer: number;
  sinkProgress: number;
  fx?: FxEvent;
  fxList?: FxEvent[];
  players?: Partial<Record<Seat, CompactPlayerState>>;
  raceId?: number;
  timestamp: number;
}

export interface RoomMember {
  id: string;
  name: string;
  seat: Seat;
  color: PlayerColorKey;
  isHost: boolean;
  joinedAt: number;
}

export interface RoomMeta {
  code: string;
  hostId: string;
  status: RoomStatus;
  courseId: number;
  courseSeed: number;
  raceId?: number;
  createdAt: number;
}

export type AudioClipName = 'fart_short' | 'fart_long' | 'sputter' | 'slap' | 'splash';

export interface SimEventCallback {
  onFart: (seat: Seat, power: number, worldPos: [number, number, number], worldDir: [number, number], colorHex: string) => void;
  onSputter: (seat: Seat, worldPos: [number, number, number], worldDir: [number, number]) => void;
  onSlap: (attacker: Seat, target: Seat, worldPos: [number, number, number]) => void;
  onImpact: (worldPos: [number, number, number], intensity: number, damaged: boolean) => void;
  onFinish: (time: number) => void;
  onSink: (distance: number) => void;
}
