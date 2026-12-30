import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import './style.css';
import { COLOR_ORDER, COURSE_PRESETS, PLAYER_COLORS, PUBLIC_WEB_URL, SEAT_DEFS, SEATS } from './game/constants';
import { GameEngine } from './game/engine';
import { MultiplayerClient } from './net/multiplayer';
import type {
  CourseData,
  GameMode,
  PlayerColorKey,
  PlayerInputPacket,
  PlayerState,
  RaftState,
  RoomMember,
  RoomMeta,
  ScreenMode,
  Seat,
} from './types';
import { ICONS } from './ui/icons';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

class FartRaftApp {
  private engine: GameEngine;
  private mp: MultiplayerClient;

  private screen: ScreenMode = 'home';
  private gameMode: GameMode = 'local';
  private selectedCourseId = 0;
  private selectedSeed = COURSE_PRESETS[0].seed;
  private myName = localStorage.getItem('fartraft_name') || 'Captain Toot';
  private myColor: PlayerColorKey = 'yellow';
  private members: Record<string, RoomMember> = {};
  private lastBurstSeqBySeat: Record<Seat, number> = { N: 0, E: 0, S: 0, W: 0 };
  private lastSlapSeqBySeat: Record<Seat, number> = { N: 0, E: 0, S: 0, W: 0 };
  private guestBurstSeq = 0;
  private guestSlapSeq = 0;
  private guestMeterLockUntil = 0;
  private activeRaceId = 0;
  private endScreenTimer: number | null = null;
  private toastTimer: number | null = null;
  private alertTimer: number | null = null;

  // DOM refs
  private screenHome = el('screen-home');
  private screenLobby = el('screen-lobby');
  private screenHud = el('screen-hud');
  private screenEnd = el('screen-end');
  private modeBadge = el('mode-status-badge');
  private joinDrawer = el('join-drawer');
  private joinInput = el<HTMLInputElement>('input-join-code');
  private joinError = el('join-error');
  private nameInput = el<HTMLInputElement>('input-player-name');
  private lobbyCodeEl = el('lobby-room-code');
  private lobbySeedEl = el('lobby-seed-label');
  private lobbyCourseList = el('lobby-course-list');
  private lobbyColorPicker = el('lobby-color-picker');
  private lobbyRoster = el('lobby-roster');
  private lobbyCount = el('lobby-player-count');
  private lobbyWaitNote = el('lobby-wait-note');
  private btnStartRace = el<HTMLButtonElement>('btn-start-race');
  private btnStartSolo = el<HTMLButtonElement>('btn-start-solo');
  private btnShuffleSeed = el<HTMLButtonElement>('btn-shuffle-seed');
  private hudHearts = el('hud-hearts');
  private hudProgressFill = el('hud-progress-fill');
  private hudProgressMarker = el('hud-progress-marker');
  private hudCourseName = el('hud-course-name');
  private hudTimer = el('hud-timer');
  private hudRoomBadge = el('hud-room-badge');
  private hudAlert = el('hud-alert');
  private hudOnline = el('hud-online-controls');
  private hudLocal = el('hud-local-corners');
  private onlineSeatBadge = el('online-seat-badge');
  private onlineGasPct = el('online-gas-pct');
  private onlineGasFill = el('online-gas-fill');
  private onlineChargeFill = el('online-charge-fill');
  private onlineFartBtn = el<HTMLButtonElement>('btn-online-fart');
  private onlineFartSub = el('online-fart-sub');
  private onlineSlapBtn = el<HTMLButtonElement>('btn-online-slap');
  private onlineSlapCd = el('online-slap-cd');
  private muteBtn = el<HTMLButtonElement>('btn-mute');
  private toastEl = el('toast');

  constructor() {
    el('fart-icon-slot').innerHTML = ICONS.cloud;
    el('slap-icon-slot').innerHTML = ICONS.hand;

    this.engine = new GameEngine(el('game-canvas'), {
      onHudTick: (raft, players, course) => this.handleHudTick(raft, players, course),
      onNetTick: (raft, players, course) => {
        if (this.gameMode === 'online' && this.mp.isHost && this.screen === 'playing') {
          this.mp.maybeBroadcastState(raft, players, course.preset.id, course.seed, this.activeRaceId);
        }
      },
      onFinish: (time, raft, players) => this.handleRaceEnd('finished', time, raft, players),
      onSink: (distance, raft, players) => this.handleRaceEnd('sunk', distance, raft, players),
      onFxBroadcast: (fx) => {
        if (this.gameMode === 'online' && this.mp.isHost) {
          this.mp.queueFxEvent(fx);
        }
      },
    });

    this.mp = new MultiplayerClient({
      onMeta: (meta) => this.handleRoomMeta(meta),
      onMembers: (members) => this.handleRoomMembers(members),
      onSnapshot: (snap) => this.engine.applyNetworkSnapshot(snap),
      onRemotePlayers: (remote) => this.applyRemotePlayerMeters(remote),
      onInput: (seat, packet) => this.handleHostReceiveInput(seat, packet),
      onHostDisconnected: () => {
        this.showToast('Host disconnected — returning to Home');
        void this.mp.leaveRoom();
        this.showScreen('home');
        this.engine.setMode('preview');
      },
    });

    this.bindUI();
    this.buildLocalCornerPads();
    this.renderModeBadge();
    this.renderMuteIcon();
    this.nameInput.value = this.myName;
    this.setupDeepLinks();
    this.setupKeyboardShortcuts();
    this.setupGlobalTouchAndAudio();
  }

  private renderModeBadge(): void {
    if (this.mp.onlineAvailable) {
      this.modeBadge.className = 'status-badge online';
      this.modeBadge.textContent = '● Firebase Online Ready';
    } else {
      this.modeBadge.className = 'status-badge offline';
      this.modeBadge.textContent = '● Offline Fallback · Local 4-Corner Mode';
    }
  }

  private renderMuteIcon(): void {
    this.muteBtn.innerHTML = this.engine.audio.muted ? ICONS.soundOff : ICONS.soundOn;
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 2600);
  }

  private showHudAlert(msg: string, ms = 1100): void {
    this.hudAlert.textContent = msg;
    this.hudAlert.classList.remove('hidden');
    if (this.alertTimer) window.clearTimeout(this.alertTimer);
    this.alertTimer = window.setTimeout(() => this.hudAlert.classList.add('hidden'), ms);
  }

  private clearEndScreenTimer(): void {
    if (this.endScreenTimer !== null) {
      window.clearTimeout(this.endScreenTimer);
      this.endScreenTimer = null;
    }
  }

  private showScreen(next: ScreenMode): void {
    if (next !== 'ended') {
      this.clearEndScreenTimer();
    }
    this.screen = next;
    this.screenHome.classList.toggle('active', next === 'home');
    this.screenLobby.classList.toggle('active', next === 'lobby');
    this.screenHud.classList.toggle('active', next === 'playing');
    this.screenEnd.classList.toggle('active', next === 'ended');
  }

  private bindUI(): void {
    this.muteBtn.addEventListener('click', () => {
      this.engine.audio.toggleMute();
      this.renderMuteIcon();
    });

    // Home buttons
    el('btn-host').addEventListener('click', async () => {
      this.engine.audio.unlock();
      if (!this.mp.onlineAvailable) {
        this.showToast('Firebase not configured in .env — opening Local 4-Corner Mode');
        this.startLocalTestMode();
        return;
      }
      try {
        this.gameMode = 'online';
        this.selectedCourseId = 0;
        this.selectedSeed = COURSE_PRESETS[0].seed;
        const code = await this.mp.createRoom(this.myName, this.myColor, this.selectedCourseId, this.selectedSeed);
        this.lobbyCodeEl.textContent = code;
        this.showScreen('lobby');
        this.renderLobbyControls();
        this.showToast(`Room ${code} created!`);
      } catch (err) {
        console.error(err);
        const rawMsg = err instanceof Error ? err.message : String(err);
        const shortMsg = rawMsg.includes('PERMISSION_DENIED')
          ? 'Firebase permission denied — check RTDB Rules'
          : rawMsg.slice(0, 72);
        this.showToast(`Room error: ${shortMsg}`);
      }
    });

    el('btn-join-open').addEventListener('click', () => {
      this.engine.audio.unlock();
      if (!this.mp.onlineAvailable) {
        this.showToast('Add Firebase keys in .env to join online rooms');
        this.joinError.textContent = 'Offline mode: Firebase .env keys are not set yet.';
      }
      this.joinDrawer.classList.toggle('hidden');
      this.joinInput.focus();
    });

    el('btn-join-submit').addEventListener('click', () => void this.attemptJoinRoom(this.joinInput.value));
    this.joinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.attemptJoinRoom(this.joinInput.value);
    });

    el('btn-local').addEventListener('click', () => {
      this.engine.audio.unlock();
      this.startLocalTestMode();
    });

    // Lobby controls
    el('btn-lobby-back').addEventListener('click', async () => {
      await this.mp.leaveRoom();
      this.engine.setMode('preview');
      this.showScreen('home');
    });

    el('btn-share-invite').addEventListener('click', () => void this.shareRoomInvite());

    this.nameInput.addEventListener('change', () => {
      const cleaned = this.nameInput.value.trim().slice(0, 14) || 'Captain Toot';
      this.myName = cleaned;
      localStorage.setItem('fartraft_name', cleaned);
      if (this.gameMode === 'online') {
        void this.mp.updateMyMember({ name: cleaned });
      }
    });

    // Seat compass clicks
    document.querySelectorAll<HTMLButtonElement>('#lobby-seat-compass .seat-slot').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seat = btn.dataset.seat as Seat;
        if (!seat) return;
        const occupant = Object.values(this.members).find((m) => m.seat === seat);
        if (occupant && occupant.id !== this.mp.playerId) return;
        void this.mp.updateMyMember({ seat });
      });
    });

    this.btnShuffleSeed.addEventListener('click', () => {
      if (!this.mp.isHost) return;
      this.selectedSeed = Math.floor(1000 + Math.random() * 8999);
      this.lobbySeedEl.textContent = String(this.selectedSeed);
      this.engine.loadCourse(this.selectedCourseId, this.selectedSeed);
      void this.mp.hostSetCourse(this.selectedCourseId, this.selectedSeed);
    });

    this.btnStartRace.addEventListener('click', () => void this.startOnlineRace());
    this.btnStartSolo.addEventListener('click', () => void this.startOnlineRace());

    // HUD exit
    el('btn-hud-exit').addEventListener('click', async () => {
      if (this.gameMode === 'online') {
        await this.mp.leaveRoom();
      }
      this.engine.setMode('preview');
      this.showScreen('home');
    });

    // Online Fart hold/release & Slap button
    this.bindOnlineActionControls();

    // End Screen buttons
    el('btn-end-home').addEventListener('click', async () => {
      if (this.gameMode === 'online') await this.mp.leaveRoom();
      this.engine.setMode('preview');
      this.showScreen('home');
    });

    el('btn-play-again').addEventListener('click', () => {
      if (this.gameMode === 'local') {
        this.startLocalTestMode(this.selectedCourseId);
      } else if (this.mp.isHost) {
        void this.startOnlineRace();
      } else {
        this.showScreen('lobby');
        this.showToast('Waiting for host to restart race…');
      }
    });
  }

  private bindOnlineActionControls(): void {
    let charging = false;
    let pointerId: number | null = null;

    const startCharge = (e: PointerEvent) => {
      e.preventDefault();
      if (charging) return;
      this.engine.audio.unlock();
      pointerId = e.pointerId;
      charging = true;
      this.onlineFartBtn.classList.add('charging');
      const seat = this.mp.localSeat;
      if (this.mp.isHost) {
        this.engine.setCharging(seat, true);
      } else {
        this.engine.setCharging(seat, true);
        this.pushGuestInput(seat, true, 0.1, false, null);
      }
    };

    const releaseCharge = (e: PointerEvent) => {
      if (!charging || (pointerId !== null && e.pointerId !== pointerId)) return;
      charging = false;
      pointerId = null;
      this.onlineFartBtn.classList.remove('charging');
      const seat = this.mp.localSeat;
      const chargeLevel = this.engine.players[seat]?.chargeLevel ?? 0;
      if (this.mp.isHost) {
        const res = this.engine.fireFart(seat, chargeLevel);
        if (res === 'sputter') this.showHudAlert('SPUTTER! 1.5s LOCKOUT');
      } else {
        const res = this.engine.predictGuestFart(seat, chargeLevel);
        if (res === 'sputter') this.showHudAlert('SPUTTER! 1.5s LOCKOUT');
        this.guestMeterLockUntil = performance.now() + 450;
        this.guestBurstSeq += 1;
        this.pushGuestInput(seat, false, chargeLevel, true, null);
      }
    };

    this.onlineFartBtn.addEventListener('pointerdown', startCharge);
    window.addEventListener('pointerup', releaseCharge);
    window.addEventListener('pointercancel', releaseCharge);

    this.onlineSlapBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.engine.audio.unlock();
      const seat = this.mp.localSeat;
      if (this.mp.isHost) {
        const target = this.engine.fireSlap(seat);
        if (target) this.showHudAlert(`SLAPPED ${SEAT_DEFS[target].label.toUpperCase()}!`);
      } else {
        const attacker = this.engine.players[seat];
        if (!attacker || attacker.slapCooldown > 0) return;
        const target = SEAT_DEFS[seat].adjacent[0];
        this.engine.predictGuestSlap(seat, target);
        this.showHudAlert(`SLAPPED ${SEAT_DEFS[target].label.toUpperCase()}!`);
        this.guestMeterLockUntil = performance.now() + 450;
        this.guestSlapSeq += 1;
        this.pushGuestInput(seat, false, 0, false, target);
      }
    });
  }

  private pushGuestInput(
    seat: Seat,
    isCharging: boolean,
    chargeLevel: number,
    fireBurst: boolean,
    slapTarget: Seat | null,
  ): void {
    const packet: PlayerInputPacket = {
      isCharging,
      chargeLevel: Number(chargeLevel.toFixed(2)),
      burstSeq: this.guestBurstSeq,
      burstPower: fireBurst ? Number(chargeLevel.toFixed(2)) : 0,
      slapSeq: this.guestSlapSeq,
      slapTargetSeat: slapTarget,
      updatedAt: Date.now(),
    };
    this.mp.writeGuestInput(seat, packet);
  }

  private buildLocalCornerPads(): void {
    this.hudLocal.innerHTML = '';
    for (const seat of SEATS) {
      const def = SEAT_DEFS[seat];
      const color = PLAYER_COLORS[def.defaultColor];
      const pad = document.createElement('div');
      pad.className = 'corner-pad';
      pad.dataset.seat = seat;
      pad.style.setProperty('--seat-color', color.hex);
      pad.innerHTML = `
        <div class="corner-head">
          <span>${seat} · ${color.label}</span>
          <small>${def.directionLabel}</small>
        </div>
        <div class="corner-gas"><div class="corner-gas-fill" id="corner-gas-${seat}"></div></div>
        <div class="corner-btns">
          <button class="corner-fart" type="button" id="corner-fart-${seat}">FART</button>
          <button class="corner-slap" type="button" id="corner-slap-${seat}">SLAP</button>
        </div>
      `;
      this.hudLocal.appendChild(pad);

      const fartBtn = pad.querySelector<HTMLButtonElement>(`#corner-fart-${seat}`)!;
      const slapBtn = pad.querySelector<HTMLButtonElement>(`#corner-slap-${seat}`)!;

      let activePointer: number | null = null;
      fartBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (activePointer !== null) return;
        this.engine.audio.unlock();
        activePointer = e.pointerId;
        fartBtn.setPointerCapture?.(e.pointerId);
        fartBtn.classList.add('charging');
        this.engine.setCharging(seat, true);
      });

      const endHold = (e: PointerEvent) => {
        if (activePointer !== e.pointerId) return;
        activePointer = null;
        fartBtn.classList.remove('charging');
        const charge = this.engine.players[seat]?.chargeLevel ?? 0;
        const res = this.engine.fireFart(seat, charge);
        if (res === 'sputter') this.showHudAlert(`${seat}: SPUTTER!`, 950);
      };

      fartBtn.addEventListener('pointerup', endHold);
      fartBtn.addEventListener('pointercancel', endHold);

      slapBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.engine.audio.unlock();
        const hit = this.engine.fireSlap(seat);
        if (hit) this.showHudAlert(`${seat} slapped ${hit}!`, 800);
      });
    }
  }

  private startLocalTestMode(courseId = 0): void {
    this.gameMode = 'local';
    this.selectedCourseId = courseId;
    this.selectedSeed = COURSE_PRESETS[courseId].seed;
    this.engine.setMode('host');
    this.engine.setExpectedRaceId(0);
    this.engine.setLocalHighlightSeat(null);
    this.engine.resetRace(this.selectedCourseId, this.selectedSeed);
    this.hudRoomBadge.textContent = 'LOCAL 4-CORNER';
    this.hudOnline.classList.add('hidden');
    this.hudLocal.classList.remove('hidden');
    this.showScreen('playing');
    this.showToast('Tap corners for toots · Hold to charge blast!');
  }

  private async attemptJoinRoom(rawCode: string): Promise<void> {
    this.joinError.textContent = '';
    if (!this.mp.onlineAvailable) {
      this.joinError.textContent = 'Firebase is not configured in .env. Try Local 4-Corner Mode!';
      return;
    }
    const res = await this.mp.joinRoom(rawCode, this.myName, this.myColor);
    if (!res.ok) {
      this.joinError.textContent = res.reason || 'Unable to join room.';
      return;
    }
    if (res.color) {
      this.myColor = res.color;
    }
    this.gameMode = 'online';
    this.joinDrawer.classList.add('hidden');
    this.lobbyCodeEl.textContent = this.mp.roomCode ?? rawCode.toUpperCase();
    this.showScreen('lobby');
    this.renderLobbyControls();
    this.showToast(`Joined room ${this.mp.roomCode}!`);
  }

  private handleRoomMeta(meta: RoomMeta | null): void {
    if (!meta) return;
    const courseChanged = meta.courseId !== this.selectedCourseId || meta.courseSeed !== this.selectedSeed;
    this.selectedCourseId = meta.courseId;
    this.selectedSeed = meta.courseSeed;
    this.lobbySeedEl.textContent = String(meta.courseSeed);

    if (courseChanged && this.screen === 'lobby') {
      this.engine.loadCourse(meta.courseId, meta.courseSeed);
      this.renderLobbyControls();
    }

    if (!this.mp.isHost) {
      const incomingRaceId = meta.raceId ?? 0;
      const isNewRace = incomingRaceId > 0 && incomingRaceId !== this.activeRaceId;
      if (meta.status === 'playing' && (this.screen !== 'playing' || isNewRace)) {
        this.enterOnlineGameplayAsGuest(incomingRaceId);
      } else if (meta.status === 'lobby' && this.screen === 'ended') {
        this.showScreen('lobby');
      }
    }
  }

  private handleRoomMembers(members: Record<string, RoomMember>): void {
    this.members = members;
    const mine = members[this.mp.playerId];
    if (mine) {
      this.mp.localSeat = mine.seat;
      this.myColor = mine.color;

      // Resolve rare simultaneous color-pick race deterministically (earlier joiner keeps color)
      const sorted = Object.values(members).sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
      const claimed = new Set<PlayerColorKey>();
      for (const m of sorted) {
        if (m.id === this.mp.playerId) {
          if (claimed.has(m.color)) {
            const free = COLOR_ORDER.find((c) => !claimed.has(c));
            if (free) {
              this.myColor = free;
              void this.mp.updateMyMember({ color: free });
            }
          }
          break;
        }
        claimed.add(m.color);
      }
    }
    if (this.screen === 'lobby') {
      this.renderLobbyControls();
    }
  }

  private renderLobbyControls(): void {
    // Course cards
    this.lobbyCourseList.innerHTML = '';
    for (const preset of COURSE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `course-card${preset.id === this.selectedCourseId ? ' active' : ''}`;
      btn.disabled = !this.mp.isHost;
      btn.innerHTML = `<div><strong>${preset.name}</strong><small>${preset.subtitle}</small></div><span class="diff-tag">${preset.difficulty}</span>`;
      btn.addEventListener('click', () => {
        if (!this.mp.isHost) return;
        this.selectedCourseId = preset.id;
        this.selectedSeed = preset.seed;
        this.engine.loadCourse(preset.id, preset.seed);
        void this.mp.hostSetCourse(preset.id, preset.seed);
        this.renderLobbyControls();
      });
      this.lobbyCourseList.appendChild(btn);
    }
    this.lobbySeedEl.textContent = String(this.selectedSeed);
    this.btnShuffleSeed.disabled = !this.mp.isHost;

    // Color picker (strictly 1 unique color per player; taken colors locked)
    const memberList = Object.values(this.members);
    this.lobbyColorPicker.innerHTML = '';
    for (const colorKey of COLOR_ORDER) {
      const def = PLAYER_COLORS[colorKey];
      const occupant = memberList.find((m) => m.color === colorKey && m.id !== this.mp.playerId);
      const isMine = this.myColor === colorKey && !occupant;
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = `color-swatch${isMine ? ' active' : ''}${occupant ? ' taken' : ''}`;
      sw.style.background = def.hex;
      sw.disabled = Boolean(occupant);
      sw.title = occupant ? `${def.label} — taken by ${occupant.name}` : def.label;
      sw.setAttribute('aria-label', sw.title);
      if (occupant) {
        sw.textContent = occupant.seat;
      }
      sw.addEventListener('click', () => {
        if (occupant) return;
        this.myColor = colorKey;
        void this.mp.updateMyMember({ color: colorKey });
        this.renderLobbyControls();
      });
      this.lobbyColorPicker.appendChild(sw);
    }

    // Seat compass
    document.querySelectorAll<HTMLButtonElement>('#lobby-seat-compass .seat-slot').forEach((btn) => {
      const seat = btn.dataset.seat as Seat;
      const occ = memberList.find((m) => m.seat === seat);
      btn.classList.toggle('mine', occ?.id === this.mp.playerId);
      btn.classList.toggle('taken', Boolean(occ && occ.id !== this.mp.playerId));
      btn.innerHTML = occ
        ? `<strong>${seat}</strong><span>${occ.name.slice(0, 7)}</span>`
        : `<strong>${seat}</strong><span>Open</span>`;
    });

    // Roster
    this.lobbyCount.textContent = String(memberList.length);
    this.lobbyRoster.innerHTML = '';
    for (const m of memberList.sort((a, b) => a.joinedAt - b.joinedAt)) {
      const c = PLAYER_COLORS[m.color];
      const isMe = m.id === this.mp.playerId;
      const row = document.createElement('div');
      row.className = `roster-item${isMe ? ' is-me' : ''}`;
      row.innerHTML = `
        <div class="roster-left">
          <span class="dot" style="background:${c.hex}"></span>
          <span>${m.name}${isMe ? ' <em class="you-tag">YOU</em>' : ''}</span>
          ${m.isHost ? ICONS.crown : ''}
        </div>
        <span>${m.seat}</span>
      `;
      this.lobbyRoster.appendChild(row);
    }

    // Start buttons
    const isHost = this.mp.isHost;
    this.btnStartRace.classList.toggle('hidden', !isHost);
    this.btnStartSolo.classList.toggle('hidden', !isHost);
    if (isHost) {
      this.btnStartRace.disabled = memberList.length < 2;
      this.lobbyWaitNote.textContent =
        memberList.length >= 2
          ? 'Crew ready! Launch when set.'
          : 'Waiting for 2+ players (or hit Solo Test Start).';
    } else {
      this.lobbyWaitNote.textContent = 'Waiting for host to start the race…';
    }
  }

  private buildPlayerOverridesFromMembers(): Partial<Record<Seat, Partial<PlayerState>>> {
    const overrides: Partial<Record<Seat, Partial<PlayerState>>> = {};
    const list = Object.values(this.members);
    for (const seat of SEATS) {
      const m = list.find((item) => item.seat === seat);
      if (m) {
        overrides[seat] = { id: m.id, name: m.name, color: m.color, isHost: m.isHost, connected: true };
      } else {
        overrides[seat] = { connected: false };
      }
    }
    return overrides;
  }

  private formatRoomBadge(code: string | null): string {
    if (!code) return 'ONLINE';
    return `<span class="room-prefix">ROOM </span>${code}`;
  }

  private async startOnlineRace(): Promise<void> {
    this.clearEndScreenTimer();
    const raceId = Date.now();
    this.activeRaceId = raceId;
    this.lastBurstSeqBySeat = { N: 0, E: 0, S: 0, W: 0 };
    this.lastSlapSeqBySeat = { N: 0, E: 0, S: 0, W: 0 };
    this.guestMeterLockUntil = 0;

    this.engine.setMode('host');
    this.engine.setExpectedRaceId(raceId);
    this.engine.setLocalHighlightSeat(this.mp.localSeat);
    this.engine.resetRace(this.selectedCourseId, this.selectedSeed, this.buildPlayerOverridesFromMembers());

    await this.mp.hostClearInputs();
    // Write fresh playing snapshot FIRST so guests never read the previous race's sunk/finished state on Play Again!
    await this.mp.hostWriteFreshState(this.engine.raft, this.engine.players, this.selectedCourseId, this.selectedSeed, raceId);
    await this.mp.hostSetStatus('playing', raceId);

    this.hudRoomBadge.innerHTML = this.formatRoomBadge(this.mp.roomCode);
    this.hudOnline.classList.remove('hidden');
    this.hudLocal.classList.add('hidden');
    this.showScreen('playing');
  }

  private enterOnlineGameplayAsGuest(raceId: number): void {
    this.clearEndScreenTimer();
    this.activeRaceId = raceId;
    this.guestMeterLockUntil = 0;
    this.engine.setMode('guest');
    this.engine.setGuestLocalSeat(this.mp.localSeat);
    this.engine.setLocalHighlightSeat(this.mp.localSeat);
    this.engine.setExpectedRaceId(raceId);
    this.engine.resetRace(this.selectedCourseId, this.selectedSeed, this.buildPlayerOverridesFromMembers());
    this.hudRoomBadge.innerHTML = this.formatRoomBadge(this.mp.roomCode);
    this.hudOnline.classList.remove('hidden');
    this.hudLocal.classList.add('hidden');
    this.showScreen('playing');
  }

  private handleHostReceiveInput(seat: Seat, packet: PlayerInputPacket): void {
    if (!this.mp.isHost || this.screen !== 'playing') return;
    const p = this.engine.players[seat];
    if (!p) return;

    if (packet.burstSeq > this.lastBurstSeqBySeat[seat]) {
      this.lastBurstSeqBySeat[seat] = packet.burstSeq;
      this.engine.fireFart(seat, packet.burstPower);
    } else {
      this.engine.setCharging(seat, packet.isCharging);
    }

    if (packet.slapSeq > this.lastSlapSeqBySeat[seat]) {
      this.lastSlapSeqBySeat[seat] = packet.slapSeq;
      this.engine.fireSlap(seat, packet.slapTargetSeat);
    }
  }

  private applyRemotePlayerMeters(remote: Partial<Record<Seat, Partial<PlayerState>>>): void {
    const now = performance.now();
    const protectLocal = this.gameMode === 'online' && !this.mp.isHost;
    for (const seat of SEATS) {
      const incoming = remote[seat];
      if (!incoming) continue;
      const target = this.engine.players[seat];
      if (!target) continue;

      if (protectLocal && seat === this.mp.localSeat) {
        // Keep slaps/stats authoritative, but avoid snapping active charge or recent prediction backward
        target.slapsGiven = incoming.slapsGiven ?? target.slapsGiven;
        target.slapsTaken = incoming.slapsTaken ?? target.slapsTaken;
        target.fartsFired = incoming.fartsFired ?? target.fartsFired;
        target.slapDisable = incoming.slapDisable ?? target.slapDisable;
        if (!target.isCharging && now >= this.guestMeterLockUntil) {
          target.gas = incoming.gas ?? target.gas;
          target.sputterLockout = incoming.sputterLockout ?? target.sputterLockout;
          target.slapCooldown = incoming.slapCooldown ?? target.slapCooldown;
        }
        continue;
      }

      Object.assign(target, incoming);
    }
  }

  private handleHudTick(raft: RaftState, players: Record<Seat, PlayerState>, course: CourseData): void {
    if (this.screen !== 'playing') return;

    // Hearts
    let heartsHtml = '';
    for (let i = 0; i < raft.maxHp; i++) {
      heartsHtml += i < raft.hp ? ICONS.heartFull : ICONS.heartEmpty;
    }
    this.hudHearts.innerHTML = heartsHtml;

    // Progress
    const pct = Math.max(0, Math.min(100, (raft.distanceTraveled / course.preset.courseLength) * 100));
    this.hudProgressFill.style.width = `${pct}%`;
    this.hudProgressMarker.style.left = `${pct}%`;
    this.hudCourseName.textContent = course.preset.name;
    this.hudTimer.textContent = `${raft.elapsedTime.toFixed(1)}s`;

    if (this.gameMode === 'online') {
      const seat = this.mp.localSeat;
      const p = players[seat];
      if (!p) return;
      const c = PLAYER_COLORS[p.color];
      this.onlineSeatBadge.textContent = `${seat} · ${c.label}`;
      this.onlineGasPct.textContent = `${Math.round(p.gas)}%`;
      this.onlineGasFill.style.width = `${p.gas}%`;
      this.onlineGasFill.classList.toggle('danger', p.sputterLockout > 0 || p.gas < 15);
      this.onlineChargeFill.style.width = `${Math.round(p.chargeLevel * 100)}%`;

      const locked = p.sputterLockout > 0 || p.slapDisable > 0;
      this.onlineFartBtn.classList.toggle('locked', locked);
      this.onlineFartSub.textContent =
        p.sputterLockout > 0
          ? `${p.sputterLockout.toFixed(1)}s`
          : p.slapDisable > 0
          ? 'STUN!'
          : p.gas < 5
          ? 'EMPTY!'
          : p.isCharging
          ? `${Math.round(p.chargeLevel * 100)}%`
          : 'HOLD';

      this.onlineSlapBtn.classList.toggle('cooldown', p.slapCooldown > 0);
      this.onlineSlapCd.textContent = p.slapCooldown > 0 ? `${p.slapCooldown.toFixed(1)}s` : 'READY';
    } else {
      for (const seat of SEATS) {
        const p = players[seat];
        const gasEl = document.getElementById(`corner-gas-${seat}`);
        const slapEl = document.getElementById(`corner-slap-${seat}`);
        const fartEl = document.getElementById(`corner-fart-${seat}`);
        if (gasEl) gasEl.style.width = `${p.gas}%`;
        if (slapEl) {
          slapEl.classList.toggle('cooldown', p.slapCooldown > 0);
          slapEl.textContent = p.slapCooldown > 0 ? `${p.slapCooldown.toFixed(1)}s` : 'SLAP';
        }
        if (fartEl) {
          fartEl.textContent = p.sputterLockout > 0 ? 'LOCK!' : p.slapDisable > 0 ? 'STUN!' : 'FART';
        }
      }
    }
  }

  private handleRaceEnd(outcome: 'finished' | 'sunk', value: number, raft: RaftState, players: Record<Seat, PlayerState>): void {
    if (this.gameMode === 'online' && this.mp.isHost) {
      void this.mp.hostSetStatus(outcome);
    }

    const badge = el('end-badge');
    const title = el('end-title');
    const primaryLabel = el('end-primary-label');
    const primaryValue = el('end-primary-value');

    if (outcome === 'finished') {
      badge.textContent = 'VICTORY!';
      badge.className = 'end-badge';
      title.textContent = 'Crossed the Finish Arch!';
      primaryLabel.textContent = 'FINISH TIME';
      primaryValue.textContent = `${value.toFixed(2)}s`;
    } else {
      badge.textContent = 'SUNK!';
      badge.className = 'end-badge sunk';
      title.textContent = 'Glub Glub… Raft Lost!';
      primaryLabel.textContent = 'DISTANCE';
      primaryValue.textContent = `${Math.round(value)}m`;
    }

    el('end-hp-value').textContent = `${raft.hp} / ${raft.maxHp}`;
    el('end-course-value').textContent = this.engine.course.preset.name;

    const lb = el('end-leaderboard');
    lb.innerHTML = '';
    const ranked = SEATS.map((s) => players[s])
      .filter((p) => p.connected || this.gameMode === 'local')
      .sort((a, b) => b.slapsGiven - a.slapsGiven || b.fartsFired - a.fartsFired);

    ranked.forEach((p, idx) => {
      const c = PLAYER_COLORS[p.color];
      const isMe = this.gameMode === 'online' && p.id === this.mp.playerId;
      const row = document.createElement('div');
      row.className = `lb-row${isMe ? ' is-me' : ''}`;
      row.innerHTML = `
        <div class="roster-left">
          <span>#${idx + 1}</span>
          <span class="dot" style="background:${c.hex}"></span>
          <span>${p.name} (${p.seat})${isMe ? ' <em class="you-tag">YOU</em>' : ''}</span>
        </div>
        <span>${p.slapsGiven} slaps · ${p.fartsFired} farts</span>
      `;
      lb.appendChild(row);
    });

    this.clearEndScreenTimer();
    this.endScreenTimer = window.setTimeout(() => {
      this.endScreenTimer = null;
      this.showScreen('ended');
    }, 650);
  }

  private buildWebInviteUrl(code: string): string {
    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (Capacitor.isNativePlatform()) {
      const base = PUBLIC_WEB_URL.endsWith('/') ? PUBLIC_WEB_URL : `${PUBLIC_WEB_URL}/`;
      return `${base}?room=${cleanCode}`;
    }
    return `${window.location.origin}${window.location.pathname}?room=${cleanCode}`;
  }

  private async copyTextWithFallback(value: string): Promise<boolean> {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  private async shareRoomInvite(): Promise<void> {
    const code = this.mp.roomCode;
    if (!code) return;
    const webUrl = this.buildWebInviteUrl(code);
    const text = `Join my FartRaft 3D crew! Room code: ${code}`;

    try {
      if (Capacitor.isNativePlatform()) {
        await Share.share({
          title: 'FartRaft 3D Invite',
          text: `${text}\n${webUrl}`,
          url: webUrl,
          dialogTitle: 'Invite friends to FartRaft 3D',
        });
        return;
      }

      if (typeof navigator.share === 'function') {
        await navigator.share({
          title: 'FartRaft 3D Invite',
          text,
          url: webUrl,
        });
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      // Non-abort share failure — fall back to clipboard copy below
    }

    const copied = await this.copyTextWithFallback(webUrl);
    this.showToast(copied ? 'Link copied!' : `Invite: ${webUrl}`);
  }

  private setupDeepLinks(): void {
    const joinFromCode = (raw: string | undefined) => {
      if (!raw) return;
      const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
      if (code.length < 4) return;
      this.joinInput.value = code;
      if (this.mp.onlineAvailable) {
        void this.attemptJoinRoom(code);
      } else {
        this.joinDrawer.classList.remove('hidden');
        this.joinError.textContent = `Invite link detected for room ${code}. Configure Firebase in .env to connect!`;
      }
    };

    const handleDeepLinkUrl = (urlStr: string | undefined) => {
      if (!urlStr) return;
      const match = urlStr.match(/fartraft:\/\/join\/([A-Za-z0-9]{4,6})/i);
      if (match?.[1]) {
        joinFromCode(match[1]);
        return;
      }
      try {
        const parsed = new URL(urlStr);
        const qp = parsed.searchParams.get('room');
        if (qp) joinFromCode(qp);
      } catch {
        // Ignore malformed deep links
      }
    };

    if (Capacitor.isNativePlatform()) {
      void App.getLaunchUrl().then((launch) => handleDeepLinkUrl(launch?.url));
      void App.addListener('appUrlOpen', (event) => handleDeepLinkUrl(event.url));
    }

    // Auto-join from web HTTPS share links: ?room=CODE
    const urlParams = new URLSearchParams(window.location.search);
    const roomParam = urlParams.get('room');
    if (roomParam) {
      joinFromCode(roomParam);
      urlParams.delete('room');
      const nextQuery = urlParams.toString();
      const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }

  private setupGlobalTouchAndAudio(): void {
    // Unlock Web Audio on the user's very first interaction (required for iOS Safari)
    const unlockOnce = () => {
      this.engine.audio.unlock();
    };
    for (const evt of ['pointerdown', 'touchstart', 'mousedown'] as const) {
      document.addEventListener(evt, unlockOnce, { capture: true, passive: true, once: true });
    }

    // Prevent accidental iOS Safari pinch-zoom gestures during frantic multi-touch play
    const preventZoom = (e: Event) => {
      e.preventDefault();
    };
    document.addEventListener('gesturestart', preventZoom, { passive: false });
    document.addEventListener('gesturechange', preventZoom, { passive: false });
    el('game-canvas').addEventListener('touchmove', preventZoom, { passive: false });
  }

  private setupKeyboardShortcuts(): void {
    // Helpful desktop/emulator testing bindings: W/A/S/D for N/W/S/E fart, Space for active seat fart
    const keyMap: Record<string, Seat> = {
      ArrowUp: 'S',
      KeyW: 'S',
      ArrowDown: 'N',
      KeyS: 'N',
      ArrowLeft: 'E',
      KeyA: 'E',
      ArrowRight: 'W',
      KeyD: 'W',
    };
    const held = new Set<string>();

    window.addEventListener('keydown', (e) => {
      if (this.screen !== 'playing' || held.has(e.code)) return;
      if (e.target instanceof HTMLInputElement) return;
      const seat = e.code === 'Space' ? this.mp.localSeat : keyMap[e.code];
      if (!seat) return;
      e.preventDefault();
      held.add(e.code);
      this.engine.audio.unlock();
      this.engine.setCharging(seat, true);
      if (this.gameMode === 'online' && !this.mp.isHost && seat === this.mp.localSeat) {
        this.pushGuestInput(seat, true, 0.1, false, null);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (!held.has(e.code)) return;
      held.delete(e.code);
      const seat = e.code === 'Space' ? this.mp.localSeat : keyMap[e.code];
      if (!seat || this.screen !== 'playing') return;
      const charge = this.engine.players[seat]?.chargeLevel ?? 0;
      if (this.gameMode === 'local' || this.mp.isHost) {
        this.engine.fireFart(seat, charge);
      } else {
        this.engine.predictGuestFart(seat, charge);
        this.guestMeterLockUntil = performance.now() + 450;
        this.guestBurstSeq += 1;
        this.pushGuestInput(seat, false, charge, true, null);
      }
    });
  }
}

new FartRaftApp();
