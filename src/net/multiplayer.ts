import {
  get,
  onDisconnect,
  onValue,
  ref,
  remove,
  set,
  update,
  type Database,
  type Unsubscribe,
} from 'firebase/database';
import { COLOR_ORDER, NET_BROADCAST_HZ, ROOM_CODE_CHARS, SEATS } from '../game/constants';
import type {
  FxEvent,
  NetworkRaftSnapshot,
  PlayerColorKey,
  PlayerInputPacket,
  PlayerState,
  RaftState,
  RoomMember,
  RoomMeta,
  RoomStatus,
  Seat,
} from '../types';
import { getFirebaseDb, isFirebaseConfigured } from './firebase';

export interface MultiplayerCallbacks {
  onMeta: (meta: RoomMeta | null) => void;
  onMembers: (members: Record<string, RoomMember>) => void;
  onSnapshot: (snap: NetworkRaftSnapshot) => void;
  onRemotePlayers: (players: Partial<Record<Seat, Pick<PlayerState, 'gas' | 'isCharging' | 'chargeLevel' | 'sputterLockout' | 'slapDisable' | 'slapCooldown' | 'slapsGiven' | 'slapsTaken' | 'fartsFired'>>>) => void;
  onInput: (seat: Seat, packet: PlayerInputPacket) => void;
  onHostDisconnected: () => void;
}

export function generateRoomCode(length = 5): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return code;
}

export function generatePlayerId(): string {
  const saved = sessionStorage.getItem('fartraft_player_id');
  if (saved) return saved;
  const id = `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem('fartraft_player_id', id);
  return id;
}

export class MultiplayerClient {
  private db: Database | null = null;
  private unsubs: Unsubscribe[] = [];
  private lastBroadcastMs = 0;
  private fxQueue: FxEvent[] = [];
  private fxSeq = 1;

  public readonly playerId: string;
  public roomCode: string | null = null;
  public isHost = false;
  public localSeat: Seat = 'S';

  constructor(private readonly callbacks: MultiplayerCallbacks) {
    this.playerId = generatePlayerId();
    this.db = getFirebaseDb();
  }

  public get onlineAvailable(): boolean {
    return isFirebaseConfigured && this.db !== null;
  }

  public async createRoom(name: string, color: PlayerColorKey, courseId: number, courseSeed: number): Promise<string> {
    if (!this.db) throw new Error('Firebase is not configured in .env');
    await this.leaveRoom();

    const code = generateRoomCode(5);
    this.roomCode = code;
    this.isHost = true;
    this.localSeat = 'S';

    const meta: RoomMeta = {
      code,
      hostId: this.playerId,
      status: 'lobby',
      courseId,
      courseSeed,
      createdAt: Date.now(),
    };
    const hostMember: RoomMember = {
      id: this.playerId,
      name,
      seat: 'S',
      color,
      isHost: true,
      joinedAt: Date.now(),
    };

    try {
      // Write leaf paths individually so granular RTDB rules (without .write on /rooms/$code) succeed
      await set(ref(this.db, `rooms/${code}/meta`), meta);
      await set(ref(this.db, `rooms/${code}/members/${this.playerId}`), hostMember);
    } catch (err) {
      this.roomCode = null;
      this.isHost = false;
      throw err;
    }

    // Cleanly flag room closed / remove host presence on disconnect
    try {
      const statusRef = ref(this.db, `rooms/${code}/meta/hostDisconnected`);
      await onDisconnect(statusRef).set(true);
      const memberRef = ref(this.db, `rooms/${code}/members/${this.playerId}`);
      await onDisconnect(memberRef).remove();
    } catch {
      // Non-fatal if browser blocks disconnect registration briefly
    }

    this.subscribeRoom(code);
    return code;
  }

  public async joinRoom(rawCode: string, name: string, preferredColor: PlayerColorKey): Promise<{ ok: boolean; reason?: string; seat?: Seat; color?: PlayerColorKey }> {
    if (!this.db) return { ok: false, reason: 'Firebase is not configured. Use Local 4-Corner Test Mode!' };
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (code.length < 4) return { ok: false, reason: 'Enter a valid 5-character room code.' };

    await this.leaveRoom();

    const metaSnap = await get(ref(this.db, `rooms/${code}/meta`));
    if (!metaSnap.exists()) {
      return { ok: false, reason: `Room ${code} was not found.` };
    }
    const meta = metaSnap.val() as RoomMeta & { hostDisconnected?: boolean };
    if (meta.hostDisconnected) {
      return { ok: false, reason: `Host left room ${code}.` };
    }

    const membersSnap = await get(ref(this.db, `rooms/${code}/members`));
    const members = (membersSnap.val() as Record<string, RoomMember> | null) ?? {};
    const memberValues = Object.values(members);
    const takenSeats = new Set(memberValues.map((m) => m.seat));
    const openSeat = SEATS.find((s) => !takenSeats.has(s));
    if (!openSeat) {
      return { ok: false, reason: `Room ${code} is already full (4/4).` };
    }

    // Lock unique colors: keep preferredColor only if unselected, else pick the first remaining color
    const takenColors = new Set(memberValues.map((m) => m.color));
    const assignedColor = !takenColors.has(preferredColor)
      ? preferredColor
      : (COLOR_ORDER.find((c) => !takenColors.has(c)) ?? preferredColor);

    this.roomCode = code;
    this.isHost = false;
    this.localSeat = openSeat;

    const member: RoomMember = {
      id: this.playerId,
      name,
      seat: openSeat,
      color: assignedColor,
      isHost: false,
      joinedAt: Date.now(),
    };
    const memberRef = ref(this.db, `rooms/${code}/members/${this.playerId}`);
    await set(memberRef, member);
    try {
      await onDisconnect(memberRef).remove();
    } catch {
      // Non-fatal
    }

    this.subscribeRoom(code);
    return { ok: true, seat: openSeat, color: assignedColor };
  }

  private subscribeRoom(code: string): void {
    if (!this.db) return;

    this.unsubs.push(
      onValue(ref(this.db, `rooms/${code}/meta`), (snap) => {
        if (!snap.exists()) {
          this.callbacks.onMeta(null);
          if (!this.isHost) this.callbacks.onHostDisconnected();
          return;
        }
        const val = snap.val() as RoomMeta & { hostDisconnected?: boolean };
        if (val.hostDisconnected && !this.isHost) {
          this.callbacks.onHostDisconnected();
        }
        this.callbacks.onMeta(val);
      }),
    );

    this.unsubs.push(
      onValue(ref(this.db, `rooms/${code}/members`), (snap) => {
        const val = (snap.val() as Record<string, RoomMember> | null) ?? {};
        this.callbacks.onMembers(val);
      }),
    );

    if (this.isHost) {
      // Host listens to all guest input streams
      for (const seat of SEATS) {
        this.unsubs.push(
          onValue(ref(this.db, `rooms/${code}/inputs/${seat}`), (snap) => {
            if (!snap.exists()) return;
            this.callbacks.onInput(seat, snap.val() as PlayerInputPacket);
          }),
        );
      }
    } else {
      // Guests receive atomic raft snapshots + compact player meters in one listener
      this.unsubs.push(
        onValue(ref(this.db, `rooms/${code}/state`), (snap) => {
          if (!snap.exists()) return;
          const val = snap.val() as NetworkRaftSnapshot;
          if (val.players) {
            this.callbacks.onRemotePlayers(val.players);
          }
          this.callbacks.onSnapshot(val);
        }),
      );
    }
  }

  public async updateMyMember(patch: Partial<Pick<RoomMember, 'seat' | 'color' | 'name'>>): Promise<void> {
    if (!this.db || !this.roomCode) return;
    if (patch.seat) this.localSeat = patch.seat;
    await update(ref(this.db, `rooms/${this.roomCode}/members/${this.playerId}`), patch);
  }

  public async hostSetCourse(courseId: number, courseSeed: number): Promise<void> {
    if (!this.db || !this.roomCode || !this.isHost) return;
    await update(ref(this.db, `rooms/${this.roomCode}/meta`), { courseId, courseSeed });
  }

  public async hostSetStatus(status: RoomStatus, raceId?: number): Promise<void> {
    if (!this.db || !this.roomCode || !this.isHost) return;
    const patch: Partial<RoomMeta> = { status };
    if (raceId !== undefined) patch.raceId = raceId;
    await update(ref(this.db, `rooms/${this.roomCode}/meta`), patch);
  }

  public async hostClearInputs(): Promise<void> {
    if (!this.db || !this.roomCode || !this.isHost) return;
    const db = this.db;
    const code = this.roomCode;
    await Promise.all(SEATS.map((seat) => remove(ref(db, `rooms/${code}/inputs/${seat}`))));
  }

  public async hostWriteFreshState(
    raft: RaftState,
    players: Record<Seat, PlayerState>,
    courseId: number,
    courseSeed: number,
    raceId: number,
  ): Promise<void> {
    if (!this.db || !this.roomCode || !this.isHost) return;
    this.fxQueue = [];
    this.lastBroadcastMs = performance.now();
    const snap = this.buildSnapshot(raft, players, courseId, courseSeed, raceId);
    await set(ref(this.db, `rooms/${this.roomCode}/state`), snap);
  }

  public queueFxEvent(event: Omit<FxEvent, 'seq'>): void {
    this.fxQueue.push({ ...event, seq: this.fxSeq++ });
    if (this.fxQueue.length > 8) {
      this.fxQueue.shift();
    }
  }

  private buildSnapshot(
    raft: RaftState,
    players: Record<Seat, PlayerState>,
    courseId: number,
    courseSeed: number,
    raceId?: number,
  ): NetworkRaftSnapshot {
    const compactPlayers: Partial<Record<Seat, {
      gas: number;
      isCharging: boolean;
      chargeLevel: number;
      sputterLockout: number;
      slapDisable: number;
      slapCooldown: number;
      slapsGiven: number;
      slapsTaken: number;
      fartsFired: number;
    }>> = {};
    for (const seat of SEATS) {
      const p = players[seat];
      compactPlayers[seat] = {
        gas: Math.round(p.gas),
        isCharging: p.isCharging,
        chargeLevel: Number(p.chargeLevel.toFixed(2)),
        sputterLockout: Number(p.sputterLockout.toFixed(2)),
        slapDisable: Number(p.slapDisable.toFixed(2)),
        slapCooldown: Number(p.slapCooldown.toFixed(2)),
        slapsGiven: p.slapsGiven,
        slapsTaken: p.slapsTaken,
        fartsFired: p.fartsFired,
      };
    }

    const snap: NetworkRaftSnapshot = {
      x: Number(raft.x.toFixed(3)),
      y: Number(raft.y.toFixed(3)),
      z: Number(raft.z.toFixed(3)),
      vx: Number(raft.vx.toFixed(3)),
      vz: Number(raft.vz.toFixed(3)),
      yaw: Number(raft.yaw.toFixed(3)),
      pitch: Number(raft.pitch.toFixed(3)),
      roll: Number(raft.roll.toFixed(3)),
      yawVelocity: Number(raft.yawVelocity.toFixed(3)),
      hp: raft.hp,
      elapsedTime: Number(raft.elapsedTime.toFixed(2)),
      status: raft.status,
      courseId,
      courseSeed,
      damageFlash: Number(raft.damageFlash.toFixed(2)),
      wiggleTimer: Number(raft.wiggleTimer.toFixed(2)),
      sinkProgress: Number(raft.sinkProgress.toFixed(2)),
      players: compactPlayers,
      raceId,
      timestamp: Date.now(),
    };
    if (this.fxQueue.length > 0) {
      snap.fxList = this.fxQueue.splice(0, this.fxQueue.length);
      snap.fx = snap.fxList[snap.fxList.length - 1];
    }
    return snap;
  }

  /** Called by Host every frame; rate-limited to NET_BROADCAST_HZ, or immediate on new FX. */
  public maybeBroadcastState(
    raft: RaftState,
    players: Record<Seat, PlayerState>,
    courseId: number,
    courseSeed: number,
    raceId?: number,
  ): void {
    if (!this.db || !this.roomCode || !this.isHost) return;
    const now = performance.now();
    const minInterval = 1000 / NET_BROADCAST_HZ;
    if (now - this.lastBroadcastMs < minInterval && this.fxQueue.length === 0) return;
    this.lastBroadcastMs = now;

    const snap = this.buildSnapshot(raft, players, courseId, courseSeed, raceId);
    // Single atomic RTDB write cuts network round-trips/overhead in half vs separate state + players sets
    void set(ref(this.db, `rooms/${this.roomCode}/state`), snap);
  }

  /** Called by Guests to push only their own input stream under `/rooms/<CODE>/inputs/<seat>`. */
  public writeGuestInput(seat: Seat, packet: PlayerInputPacket): void {
    if (!this.db || !this.roomCode || this.isHost) return;
    void set(ref(this.db, `rooms/${this.roomCode}/inputs/${seat}`), packet);
  }

  public async leaveRoom(): Promise<void> {
    for (const unsub of this.unsubs) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    this.unsubs = [];

    if (this.db && this.roomCode) {
      const code = this.roomCode;
      try {
        if (this.isHost) {
          await update(ref(this.db, `rooms/${code}/meta`), { hostDisconnected: true });
        }
        await remove(ref(this.db, `rooms/${code}/members/${this.playerId}`));
      } catch {
        // ignore network errors on leave
      }
    }

    this.roomCode = null;
    this.isHost = false;
    this.fxQueue = [];
  }
}
