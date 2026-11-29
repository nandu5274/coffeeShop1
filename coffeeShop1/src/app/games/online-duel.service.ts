import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, NgZone, OnDestroy } from '@angular/core';
import { firstValueFrom, Subject, timeout } from 'rxjs';
import {
  GAME_SIGNALING_REDIS_TOKEN,
  GAME_SIGNALING_REDIS_URL
} from '../common/constanst';
import { CupSide, GameId } from './games-score.service';

export type OpponentKind = 'local2p' | 'bot' | 'online';

export type OnlineConnectionStatus =
  | 'idle'
  | 'creating'
  | 'waiting'
  | 'joining'
  | 'connecting'
  | 'connected'
  | 'error'
  | 'disconnected';

export interface OnlinePacket {
  t: string;
  [key: string]: any;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ]
};

const ROOM_TTL_SEC = 90;
const LOBBY_TTL_SEC = 45;
const POLL_INTERVAL_MS = 2200;
const MAX_WAIT_MS = 85000;

@Injectable({
  providedIn: 'root'
})
export class OnlineDuelService implements OnDestroy {
  status: OnlineConnectionStatus = 'idle';
  statusText = '';
  roomCode = '';
  activeGameId: GameId | null = null;
  mySide: CupSide = 'blue'; // Host is Blue (bottom), Guest is Red
  isHost = false;
  myName = '';
  rivalName = '';

  readonly packet$ = new Subject<OnlinePacket>();
  readonly stateChange$ = new Subject<OnlineConnectionStatus>();

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimeout: ReturnType<typeof setTimeout> | null = null;
  private sessionSeq = 0;
  private inFlightPoll = false;
  private roomCleaned = false;
  private publishedToLobby = false;

  private readonly onPageHide = (): void => {
    this.flushRoomDeleteBeacon();
    this.closePeerAndTimers();
  };

  constructor(private http: HttpClient, private ngZone: NgZone) {
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.onPageHide);
    }
  }

  ngOnDestroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHide);
    }
    this.hardReset(false);
  }

  get isConnected(): boolean {
    return this.status === 'connected' && this.dc?.readyState === 'open';
  }

  buildShareUrl(): string {
    if (typeof window === 'undefined' || !this.activeGameId || !this.roomCode) {
      return '';
    }
    const base = window.location.origin + window.location.pathname;
    return `${base}?game=${encodeURIComponent(this.activeGameId)}&room=${encodeURIComponent(this.roomCode)}`;
  }

  /** Creates a 4-digit private room (Host = Blue) and publishes SDP offer to dedicated Upstash Redis. */
  async createPrivateRoom(
    gameId: GameId,
    publishToLobby: boolean = false,
    hostName: string = ''
  ): Promise<string | null> {
    this.disconnect(false);
    const seq = ++this.sessionSeq;
    const cleanName = this.cleanName(hostName || this.myName);
    this.myName = cleanName || 'Host';
    this.rivalName = '';
    this.activeGameId = gameId;
    this.isHost = true;
    this.mySide = 'blue';
    this.roomCleaned = false;
    this.publishedToLobby = publishToLobby;
    this.roomCode = String(1000 + Math.floor(Math.random() * 9000));
    this.setStatus('creating', 'Creating online room...');

    try {
      const pc = this.createPeerConnection(seq);
      const dc = pc.createDataChannel('kubera-duel', { ordered: true });
      this.bindDataChannel(dc, seq);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.waitForIceGathering(pc, 1800);

      if (seq !== this.sessionSeq) return null;
      const offerJson = JSON.stringify({
        gameId,
        hostName: this.myName,
        sdp: pc.localDescription?.sdp || offer.sdp,
        type: pc.localDescription?.type || 'offer',
        ts: Date.now()
      });

      const ok = await this.redisCommand(['SETEX', this.offerKey(this.roomCode), ROOM_TTL_SEC, offerJson]);
      if (seq !== this.sessionSeq) return null;
      if (!ok) {
        this.setStatus('error', 'Could not reach game server. Check internet connection.');
        return null;
      }

      if (publishToLobby) {
        await this.redisCommand([
          'SETEX',
          this.lobbyKey(gameId),
          LOBBY_TTL_SEC,
          JSON.stringify({ code: this.roomCode, ts: Date.now() })
        ]);
      }

      this.setStatus(
        'waiting',
        publishToLobby
          ? `Searching worldwide... Room ${this.roomCode}`
          : `Waiting for friend · Code: ${this.roomCode}`
      );
      this.startPollingForAnswer(this.roomCode, seq, gameId, publishToLobby);
      return this.roomCode;
    } catch (err) {
      console.warn('Create online room failed:', err);
      this.setStatus('error', 'Failed to initialize online connection.');
      return null;
    }
  }

  /** Finds an open worldwide quick-match room for this game, or creates one and waits. */
  async quickMatch(gameId: GameId, playerName: string = ''): Promise<void> {
    this.disconnect(false);
    const cleanName = this.cleanName(playerName || this.myName);
    if (cleanName) {
      this.myName = cleanName;
    }
    const seq = ++this.sessionSeq;
    this.activeGameId = gameId;
    this.setStatus('joining', 'Searching open rooms worldwide...');

    try {
      const rawLobby = await this.redisCommand(['GET', this.lobbyKey(gameId)]);
      if (seq !== this.sessionSeq) return;
      if (rawLobby) {
        try {
          const parsed = JSON.parse(rawLobby);
          const candidateCode = String(parsed?.code || '').trim();
          const fresh = Date.now() - Number(parsed?.ts || 0) < LOBBY_TTL_SEC * 1000;
          if (candidateCode && fresh) {
            await this.redisCommand(['DEL', this.lobbyKey(gameId)]);
            const joined = await this.joinRoom(candidateCode, gameId, this.myName);
            if (joined) {
              return;
            }
          }
        } catch {
          // Malformed lobby payload — fall back cleanly to creating a fresh room
        }
      }
      await this.createPrivateRoom(gameId, true, this.myName);
    } catch {
      this.setStatus('error', 'Could not search matchmaking lobby.');
    }
  }

  /** Joins an existing room by 4-digit code (Guest = Red). Returns matched GameId if successful. */
  async joinRoom(
    code: string,
    expectedGame?: GameId,
    guestName: string = ''
  ): Promise<GameId | null> {
    const cleanCode = String(code || '').replace(/\D+/g, '').slice(0, 6);
    if (!cleanCode) {
      this.setStatus('error', 'Enter a valid room code.');
      return null;
    }

    this.disconnect(false);
    const seq = ++this.sessionSeq;
    const cleanName = this.cleanName(guestName || this.myName);
    this.myName = cleanName || 'Guest';
    this.rivalName = '';
    this.roomCode = cleanCode;
    this.isHost = false;
    this.mySide = 'red';
    this.roomCleaned = false;
    this.publishedToLobby = false;
    this.setStatus('joining', `Joining room ${cleanCode}...`);

    try {
      const rawOffer = await this.redisCommand(['GET', this.offerKey(cleanCode)]);
      if (seq !== this.sessionSeq) return null;
      if (!rawOffer) {
        this.setStatus('error', `Room ${cleanCode} not found or expired.`);
        return null;
      }

      const offerData = JSON.parse(rawOffer);
      const roomGame = offerData?.gameId as GameId;
      this.rivalName = this.cleanName(offerData?.hostName || '');
      this.activeGameId = roomGame || expectedGame || null;

      const pc = this.createPeerConnection(seq);
      pc.ondatachannel = (ev: RTCDataChannelEvent) => {
        if (seq !== this.sessionSeq) return;
        this.bindDataChannel(ev.channel, seq);
      };

      await pc.setRemoteDescription({ type: 'offer', sdp: offerData.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.waitForIceGathering(pc, 1800);

      if (seq !== this.sessionSeq) return null;
      const answerJson = JSON.stringify({
        guestName: this.myName,
        sdp: pc.localDescription?.sdp || answer.sdp,
        type: pc.localDescription?.type || 'answer',
        ts: Date.now()
      });

      await this.redisCommand(['SETEX', this.answerKey(cleanCode), ROOM_TTL_SEC, answerJson]);
      if (seq !== this.sessionSeq) return null;

      this.setStatus('connecting', 'Establishing peer-to-peer connection...');
      this.armConnectTimeout(seq);
      return this.activeGameId;
    } catch (err) {
      console.warn('Join room failed:', err);
      this.setStatus('error', 'Could not join room. Please retry.');
      return null;
    }
  }

  send(packet: OnlinePacket): void {
    if (this.dc?.readyState === 'open') {
      try {
        this.dc.send(JSON.stringify(packet));
      } catch {
        // Ignore transient send error on closing channel
      }
    }
  }

  disconnect(notifyPeer: boolean = true): void {
    this.sessionSeq += 1;
    this.inFlightPoll = false;

    if (notifyPeer && this.dc?.readyState === 'open') {
      this.send({ t: 'bye' });
    }

    if (
      this.roomCode &&
      this.isHost &&
      (this.status === 'waiting' || this.status === 'creating' || this.status === 'connecting')
    ) {
      this.cleanupRoomKeys(this.roomCode, this.publishedToLobby ? this.activeGameId : null);
    }

    this.closePeerAndTimers();
    this.roomCode = '';
    this.rivalName = '';
    this.activeGameId = null;
    this.publishedToLobby = false;
    this.setStatus('idle', '');
  }

  /** Full teardown for leaving `/games` or 1-hour expiry: closes WebRTC, cancels timers, deletes Redis keys, and wipes player metadata. */
  hardReset(notifyPeer: boolean = true): void {
    this.disconnect(notifyPeer);
    this.myName = '';
  }

  private closePeerAndTimers(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.connectTimeout !== null) {
      clearTimeout(this.connectTimeout);
      this.connectTimeout = null;
    }
    try {
      this.dc?.close();
    } catch {}
    try {
      this.pc?.close();
    } catch {}
    this.dc = null;
    this.pc = null;
  }

  private cleanupRoomKeys(code: string, lobbyGameId: GameId | null): void {
    if (!code || this.roomCleaned) return;
    this.roomCleaned = true;
    const keys: (string | number)[] = ['DEL', this.offerKey(code), this.answerKey(code)];
    if (lobbyGameId) {
      keys.push(this.lobbyKey(lobbyGameId));
    }
    void this.redisCommand(keys);
  }

  private flushRoomDeleteBeacon(): void {
    if (!this.roomCode || !this.isHost || this.roomCleaned || typeof fetch !== 'function') {
      return;
    }
    this.roomCleaned = true;
    const cmd: string[] = ['DEL', this.offerKey(this.roomCode), this.answerKey(this.roomCode)];
    if (this.publishedToLobby && this.activeGameId) {
      cmd.push(this.lobbyKey(this.activeGameId));
    }
    try {
      void fetch(GAME_SIGNALING_REDIS_URL, {
        method: 'POST',
        keepalive: true,
        headers: {
          Authorization: `Bearer ${GAME_SIGNALING_REDIS_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(cmd)
      });
    } catch {
      // Best-effort beacon cleanup on page close
    }
  }

  private createPeerConnection(seq: number): RTCPeerConnection {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pc.oniceconnectionstatechange = () => {
      if (seq !== this.sessionSeq) return;
      const state = pc.iceConnectionState;
      if (state === 'failed') {
        this.ngZone.run(() => {
          this.setStatus('error', 'Network NAT blocked P2P link. Try Wi-Fi or another network.');
        });
      } else if (state === 'disconnected' && this.status === 'connected') {
        this.ngZone.run(() => {
          this.setStatus('disconnected', 'Opponent connection lost.');
        });
      }
    };
    this.pc = pc;
    return pc;
  }

  private bindDataChannel(channel: RTCDataChannel, seq: number): void {
    this.dc = channel;
    channel.onopen = () => {
      if (seq !== this.sessionSeq) return;
      if (this.connectTimeout !== null) {
        clearTimeout(this.connectTimeout);
        this.connectTimeout = null;
      }
      if (this.pollTimer !== null) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      if (this.isHost && this.roomCode) {
        this.cleanupRoomKeys(this.roomCode, this.publishedToLobby ? this.activeGameId : null);
      }
      this.ngZone.run(() => {
        this.setStatus('connected', 'Connected!');
        if (this.myName) {
          this.send({ t: 'hello', name: this.myName });
        }
      });
    };

    channel.onclose = () => {
      if (seq !== this.sessionSeq) return;
      this.ngZone.run(() => {
        if (this.status === 'connected') {
          this.setStatus('disconnected', 'Opponent left the match.');
        }
      });
    };

    channel.onmessage = (event: MessageEvent) => {
      if (seq !== this.sessionSeq) return;
      try {
        const parsed = JSON.parse(String(event.data || '{}')) as OnlinePacket;
        this.ngZone.run(() => {
          if (parsed.t === 'hello') {
            const incoming = this.cleanName(parsed['name'] || '');
            if (incoming) {
              this.rivalName = incoming;
            }
            return;
          }
          if (parsed.t === 'bye') {
            this.setStatus('disconnected', 'Opponent left the match.');
            return;
          }
          this.packet$.next(parsed);
        });
      } catch {
        // Ignore malformed data packets
      }
    };
  }

  private startPollingForAnswer(
    code: string,
    seq: number,
    gameId: GameId,
    isLobby: boolean
  ): void {
    const deadlineMs = Date.now() + MAX_WAIT_MS;
    this.pollTimer = setInterval(() => {
      void this.checkAnswerOnce(code, seq, gameId, isLobby, deadlineMs);
    }, POLL_INTERVAL_MS);
  }

  private async checkAnswerOnce(
    code: string,
    seq: number,
    gameId: GameId,
    isLobby: boolean,
    deadlineMs: number
  ): Promise<void> {
    if (seq !== this.sessionSeq || this.status !== 'waiting') {
      if (this.pollTimer !== null) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      return;
    }

    if (Date.now() >= deadlineMs) {
      this.disconnect(false);
      this.setStatus('error', 'No opponent joined in time. Try again.');
      return;
    }

    // Pause Redis polling while tab is hidden so background tabs generate zero server load
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }

    if (this.inFlightPoll) {
      return;
    }
    this.inFlightPoll = true;

    let rawAnswer: any = null;
    try {
      rawAnswer = await this.redisCommand(['GET', this.answerKey(code)]);
    } finally {
      this.inFlightPoll = false;
    }

    if (seq !== this.sessionSeq || !rawAnswer) {
      return;
    }

    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.cleanupRoomKeys(code, isLobby ? gameId : null);

    try {
      const answerData = JSON.parse(rawAnswer);
      const guestName = this.cleanName(answerData?.guestName || '');
      if (guestName) {
        this.rivalName = guestName;
      }
      if (this.pc && answerData?.sdp) {
        this.setStatus(
          'connecting',
          this.rivalName ? `${this.rivalName} joined! Connecting...` : 'Opponent found! Connecting...'
        );
        await this.pc.setRemoteDescription({ type: 'answer', sdp: answerData.sdp });
        this.armConnectTimeout(seq);
      }
    } catch {
      this.setStatus('error', 'Handshake failed. Please create a new room.');
    }
  }

  private cleanName(raw: string): string {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16);
  }

  private armConnectTimeout(seq: number): void {
    if (this.connectTimeout !== null) {
      clearTimeout(this.connectTimeout);
    }
    this.connectTimeout = setTimeout(() => {
      if (seq === this.sessionSeq && this.status === 'connecting') {
        this.disconnect(false);
        this.setStatus('error', 'Connection timed out (NAT/firewall). Try Wi-Fi.');
      }
    }, 9500);
  }

  private waitForIceGathering(pc: RTCPeerConnection, maxWaitMs: number): Promise<void> {
    if (pc.iceGatheringState === 'complete') {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      };
      const onChange = () => {
        if (pc.iceGatheringState === 'complete') {
          done();
        }
      };
      const timer = setTimeout(done, maxWaitMs);
      pc.addEventListener('icegatheringstatechange', onChange);
    });
  }

  private async redisCommand(cmd: (string | number)[]): Promise<any> {
    const headers = new HttpHeaders({
      Authorization: `Bearer ${GAME_SIGNALING_REDIS_TOKEN}`,
      'Content-Type': 'application/json'
    });
    try {
      const resp = await firstValueFrom(
        this.http
          .post<any>(GAME_SIGNALING_REDIS_URL, cmd, { headers })
          .pipe(timeout(4500))
      );
      return resp?.result ?? null;
    } catch (err) {
      console.warn('Game signaling Redis error:', err);
      return null;
    }
  }

  private setStatus(status: OnlineConnectionStatus, text: string): void {
    this.status = status;
    this.statusText = text;
    this.stateChange$.next(status);
  }

  private offerKey(code: string): string {
    return `ck_room_offer:${code}`;
  }

  private answerKey(code: string): string {
    return `ck_room_ans:${code}`;
  }

  private lobbyKey(gameId: GameId): string {
    return `ck_room_lobby:${gameId}`;
  }
}
