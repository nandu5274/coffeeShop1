import { Injectable } from '@angular/core';

export type GameId =
  | 'air-hockey'
  | 'ping-pong'
  | 'sumo'
  | 'spinner-war'
  | 'tic-tac-toe'
  | 'tug-of-war'
  | 'snakes'
  | 'penalty';
export type CupSide = 'red' | 'blue';
export type GameSoundKind =
  | 'tap'
  | 'ding'
  | 'coin'
  | 'error'
  | 'crash'
  | 'punch'
  | 'ko'
  | 'bounce'
  | 'goal';

export interface CupScoreTally {
  red: number;
  blue: number;
}

export interface WaitingOrderBanner {
  orderLabel: string;
  backRoute: string;
  backLabel: string;
}

const BEST_SCORE_KEYS: Record<GameId, string> = {
  'air-hockey': 'ck_game_wins_air_hockey',
  'ping-pong': 'ck_game_wins_ping_pong',
  sumo: 'ck_game_wins_sumo',
  'spinner-war': 'ck_game_wins_spinner_war',
  'tic-tac-toe': 'ck_game_wins_ttt',
  'tug-of-war': 'ck_game_wins_tug',
  snakes: 'ck_game_wins_snakes',
  penalty: 'ck_game_wins_penalty'
};

const MUTE_STORAGE_KEY = 'ck_games_muted';
const CUP_SCORE_KEY = 'ck_2p_cup_scores';
const PLAYER_NAME_KEY = 'ck_games_player_name';
const PLAYER2_NAME_KEY = 'ck_games_player2_name';
const PLAY_SESSION_START_KEY = 'ck_games_session_start';
const PLAY_SESSION_LOCKED_KEY = 'ck_games_session_locked';

export const PLAY_SESSION_LIMIT_MS = 60 * 60 * 1000; // 1 hour max per visit before returning to Kubera home page

@Injectable({
  providedIn: 'root'
})
export class GamesScoreService {
  private audioCtx: AudioContext | null = null;
  private muted: boolean = false;

  /** Unlocks a fresh 1-hour play window and wipes old game caches when user visits Kubera Home Page (`/`). */
  static resetPlaySessionFromHome(): void {
    GamesScoreService.wipeGameStorage(false);
  }

  private static wipeGameStorage(preserveLock: boolean): void {
    const knownKeys = [
      ...Object.values(BEST_SCORE_KEYS),
      MUTE_STORAGE_KEY,
      CUP_SCORE_KEY,
      PLAYER_NAME_KEY,
      PLAYER2_NAME_KEY,
      PLAY_SESSION_START_KEY,
      'hideGamesPromoPopup'
    ];
    if (!preserveLock) {
      knownKeys.push(PLAY_SESSION_LOCKED_KEY);
    }

    const cleanStore = (store: Storage | undefined) => {
      if (!store) return;
      try {
        for (const k of knownKeys) {
          store.removeItem(k);
        }
        const prefixes = ['ck_game', 'ck_2p_', 'ck_room'];
        for (let i = store.length - 1; i >= 0; i--) {
          const k = store.key(i);
          if (!k) continue;
          if (preserveLock && k === PLAY_SESSION_LOCKED_KEY) continue;
          if (prefixes.some(prefix => k.startsWith(prefix))) {
            store.removeItem(k);
          }
        }
      } catch {
        // Ignore restricted storage environments
      }
    };

    if (typeof window !== 'undefined') {
      cleanStore(window.localStorage);
      cleanStore(window.sessionStorage);
    }
  }

  constructor() {
    this.muted = this.readStorage(MUTE_STORAGE_KEY) === 'true';
  }

  get isMuted(): boolean {
    return this.muted;
  }

  isSessionLocked(): boolean {
    if (this.readStorage(PLAY_SESSION_LOCKED_KEY) === '1') {
      return true;
    }
    const rawStart = Number(this.readStorage(PLAY_SESSION_START_KEY) || 0);
    if (rawStart > 0 && Number.isFinite(rawStart)) {
      return Date.now() - rawStart >= PLAY_SESSION_LIMIT_MS;
    }
    return false;
  }

  getRemainingSessionMs(startIfUnset: boolean = false): number {
    if (this.readStorage(PLAY_SESSION_LOCKED_KEY) === '1') {
      return 0;
    }
    const now = Date.now();
    let startedAt = Number(this.readStorage(PLAY_SESSION_START_KEY) || 0);

    if (!Number.isFinite(startedAt) || startedAt <= 0 || startedAt > now) {
      if (!startIfUnset) {
        return PLAY_SESSION_LIMIT_MS;
      }
      startedAt = now;
      this.writeStorage(PLAY_SESSION_START_KEY, String(startedAt));
      return PLAY_SESSION_LIMIT_MS;
    }

    const remaining = PLAY_SESSION_LIMIT_MS - (now - startedAt);
    return remaining > 0 ? remaining : 0;
  }

  formatRemainingTime(ms: number): string {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  /** Expires the 1-hour session, wipes all cached game storage & audio, and locks `/games` until `/` visit. */
  expireAndClearSession(): void {
    this.clearAllGameCaches(true);
    this.writeStorage(PLAY_SESSION_LOCKED_KEY, '1');
  }

  /** Clears all cached game scores, names, session timestamps, audio resources, and runtime caches. */
  clearAllGameCaches(preserveLock: boolean = false): void {
    GamesScoreService.wipeGameStorage(preserveLock);
    this.muted = false;
    this.closeAudioContext();

    if (typeof window !== 'undefined' && 'caches' in window && typeof window.caches?.keys === 'function') {
      void window.caches
        .keys()
        .then(names =>
          Promise.all(
            names
              .filter(name => !name.startsWith('ngsw:'))
              .map(name => window.caches.delete(name))
          )
        )
        .catch(() => {});
    }
  }

  private closeAudioContext(): void {
    if (!this.audioCtx) return;
    try {
      void this.audioCtx.close();
    } catch {
      // Ignore already closed AudioContext
    }
    this.audioCtx = null;
  }

  sanitizePlayerName(raw: string): string {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16);
  }

  getPlayerName(): string {
    return this.sanitizePlayerName(this.readStorage(PLAYER_NAME_KEY) || '');
  }

  getSuggestedPlayerName(): string {
    const saved = this.getPlayerName();
    if (saved) return saved;
    const rawCustomer = this.readSession('customer_Details');
    if (rawCustomer) {
      try {
        const parsed = JSON.parse(rawCustomer);
        const name = this.sanitizePlayerName(parsed?.customer_detail?.name || '');
        if (name) return name;
      } catch {
        // Ignore invalid customer session JSON
      }
    }
    return '';
  }

  setPlayerName(name: string): string {
    const clean = this.sanitizePlayerName(name);
    if (clean) {
      this.writeStorage(PLAYER_NAME_KEY, clean);
    }
    return clean;
  }

  getPlayer2Name(): string {
    return this.sanitizePlayerName(this.readStorage(PLAYER2_NAME_KEY) || '');
  }

  setPlayer2Name(name: string): string {
    const clean = this.sanitizePlayerName(name);
    if (clean) {
      this.writeStorage(PLAYER2_NAME_KEY, clean);
    }
    return clean;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.writeStorage(MUTE_STORAGE_KEY, String(this.muted));
    return this.muted;
  }

  getBestScore(gameId: GameId): number {
    const raw = Number(this.readStorage(BEST_SCORE_KEYS[gameId]) || 0);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  }

  /** Persists score if higher than previous best; returns updated best and whether it is a new record. */
  recordScore(gameId: GameId, score: number): { best: number; isNewBest: boolean } {
    const clean = Math.max(0, Math.floor(score || 0));
    const currentBest = this.getBestScore(gameId);
    if (clean > currentBest) {
      this.writeStorage(BEST_SCORE_KEYS[gameId], String(clean));
      return { best: clean, isNewBest: true };
    }
    return { best: currentBest, isNewBest: false };
  }

  /** Increments total completed matches badge for multiplayer challenges. */
  incrementMatchesPlayed(gameId: GameId): number {
    const next = this.getBestScore(gameId) + 1;
    this.writeStorage(BEST_SCORE_KEYS[gameId], String(next));
    return next;
  }

  getCupScores(): CupScoreTally {
    const raw = this.readStorage(CUP_SCORE_KEY);
    if (!raw) {
      return { red: 0, blue: 0 };
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        red: Math.max(0, Math.floor(Number(parsed?.red) || 0)),
        blue: Math.max(0, Math.floor(Number(parsed?.blue) || 0))
      };
    } catch {
      return { red: 0, blue: 0 };
    }
  }

  recordCupWin(winner: CupSide, gameId?: GameId): CupScoreTally {
    const current = this.getCupScores();
    const updated: CupScoreTally = {
      red: current.red + (winner === 'red' ? 1 : 0),
      blue: current.blue + (winner === 'blue' ? 1 : 0)
    };
    this.writeStorage(CUP_SCORE_KEY, JSON.stringify(updated));
    if (gameId) {
      this.incrementMatchesPlayed(gameId);
    }
    return updated;
  }

  resetCupScores(): CupScoreTally {
    const cleared: CupScoreTally = { red: 0, blue: 0 };
    this.writeStorage(CUP_SCORE_KEY, JSON.stringify(cleared));
    return cleared;
  }

  /** Resolves active order details so the player always has a clear return button to their order. */
  resolveWaitingBanner(
    orderParam: string | null,
    fromParam: string | null,
    trackIdParam: string | null
  ): WaitingOrderBanner | null {
    const cleanOrder = String(orderParam || '').trim();
    if (fromParam === 'delivery' && trackIdParam) {
      return {
        orderLabel: cleanOrder ? `Order ${cleanOrder}` : 'Delivery order',
        backRoute: `/delivery/orders/${trackIdParam}`,
        backLabel: 'Track Order'
      };
    }
    if (fromParam === 'delivery') {
      return {
        orderLabel: cleanOrder ? `Order ${cleanOrder}` : 'Delivery order',
        backRoute: '/delivery/orders',
        backLabel: 'My Orders'
      };
    }
    if (cleanOrder) {
      return {
        orderLabel: `Order #${cleanOrder}`,
        backRoute: '/menu',
        backLabel: 'Menu'
      };
    }

    const lastDeliveryRaw = this.readSession('delivery_last_order');
    if (lastDeliveryRaw) {
      try {
        const parsed = JSON.parse(lastDeliveryRaw);
        const label = parsed?.tableNo || parsed?.orderRefId;
        if (label) {
          return {
            orderLabel: `Order ${label}`,
            backRoute: parsed?.mapId ? `/delivery/orders/${parsed.mapId}` : '/delivery/orders',
            backLabel: 'Track'
          };
        }
      } catch {
        // Ignore malformed sessionStorage payload
      }
    }

    return null;
  }

  /** Plays synthesized arcade SFX using Web Audio on user interaction. */
  playSound(kind: GameSoundKind): void {
    if (this.muted || typeof window === 'undefined') {
      return;
    }
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) {
      return;
    }

    try {
      if (!this.audioCtx) {
        this.audioCtx = new Ctx();
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
      const now = this.audioCtx.currentTime;

      switch (kind) {
        case 'tap':
          this.beep(this.audioCtx, 440, 660, 0.06, 'sine', 0.11, now);
          break;
        case 'coin':
          this.beep(this.audioCtx, 740, 1140, 0.12, 'triangle', 0.13, now);
          break;
        case 'ding':
          this.beep(this.audioCtx, 587, 880, 0.14, 'triangle', 0.14, now);
          this.beep(this.audioCtx, 880, 1240, 0.16, 'sine', 0.12, now + 0.08);
          break;
        case 'punch':
          this.beep(this.audioCtx, 210, 85, 0.09, 'square', 0.12, now);
          break;
        case 'ko':
          this.beep(this.audioCtx, 320, 95, 0.2, 'sawtooth', 0.15, now);
          this.beep(this.audioCtx, 620, 920, 0.16, 'triangle', 0.12, now + 0.06);
          break;
        case 'error':
          this.beep(this.audioCtx, 220, 145, 0.12, 'sawtooth', 0.09, now);
          break;
        case 'crash':
          this.beep(this.audioCtx, 150, 48, 0.28, 'sawtooth', 0.16, now);
          break;
        case 'bounce':
          this.beep(this.audioCtx, 520, 310, 0.055, 'triangle', 0.12, now);
          break;
        case 'goal':
          this.beep(this.audioCtx, 523, 784, 0.16, 'triangle', 0.14, now);
          this.beep(this.audioCtx, 784, 1046, 0.24, 'sine', 0.13, now + 0.09);
          break;
      }
    } catch {
      // Ignore audio errors when device blocks autoplay
    }
  }

  private beep(
    ctx: AudioContext,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    type: OscillatorType,
    peakGain: number,
    startTime: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + durationSec);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
  }

  private readStorage(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private writeStorage(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore storage errors in private browsing mode
    }
  }

  private readSession(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }
}
