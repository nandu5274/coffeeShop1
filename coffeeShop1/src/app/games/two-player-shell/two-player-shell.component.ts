import { Component, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { Subscription } from 'rxjs';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService, OpponentKind } from '../online-duel.service';

export interface OnlineShellEvent {
  enabled: boolean;
  isHost: boolean;
  side: CupSide;
  connected: boolean;
}

@Component({
  selector: 'app-two-player-shell',
  templateUrl: './two-player-shell.component.html',
  styleUrls: ['./two-player-shell.component.scss']
})
export class TwoPlayerShellComponent implements OnInit, OnDestroy {
  @Input() gameId!: GameId;
  @Input() title = '2 Player Duel';
  @Input() icon = '🎮';
  @Input() subtitle = 'Red (Top) vs Blue (Bottom)';
  @Input() controlsHint = 'Drag or tap your side to play';
  @Input() redScore = 0;
  @Input() blueScore = 0;
  @Input() targetScore = 5;
  @Input() activeTurn: CupSide | null = null;
  @Input() redLabel = 'RED · P1';
  @Input() blueLabel = 'BLUE · P2';
  @Input() aiEnabled = false;
  @Input() showAiToggle = true;
  @Input() started = false;
  @Input() winner: CupSide | 'draw' | null = null;
  @Input() winReason = '';

  @Output() aiModeChange = new EventEmitter<boolean>();
  @Output() onlineStateChange = new EventEmitter<OnlineShellEvent>();
  @Output() startMatch = new EventEmitter<void>();
  @Output() rematch = new EventEmitter<void>();
  @Output() nextChallenge = new EventEmitter<void>();

  opponentKind: OpponentKind = 'local2p';
  localPlayer1Name = '';
  localPlayer2Name = '';
  localNameError = '';
  onlinePlayerName = '';
  onlineNameError = '';
  joinCode = '';
  copied = false;
  private sub = new Subscription();
  private autoStartedForConn = false;

  constructor(
    public online: OnlineDuelService,
    public scoreService: GamesScoreService
  ) {}

  ngOnInit(): void {
    this.localPlayer1Name = this.scoreService.getPlayerName();
    this.localPlayer2Name = this.scoreService.getPlayer2Name();
    this.onlinePlayerName = this.online.myName || this.localPlayer1Name;

    // Resume seamlessly if deep-link / lobby join initiated an online session for this game
    if (this.online.activeGameId === this.gameId && this.online.status !== 'idle') {
      this.opponentKind = 'online';
      this.aiModeChange.emit(false);
      this.emitOnlineState();
      if (this.online.status === 'connected') {
        this.triggerOnlineStartIfReady();
      }
    }

    this.sub.add(
      this.online.stateChange$.subscribe(status => {
        if (this.opponentKind !== 'online') return;
        this.emitOnlineState();
        if (status === 'connected') {
          this.scoreService.playSound('ding');
          this.triggerOnlineStartIfReady();
        } else if (status === 'disconnected' || status === 'idle') {
          this.autoStartedForConn = false;
        }
      })
    );

    this.sub.add(
      this.online.packet$.subscribe(pkt => {
        if (this.opponentKind !== 'online') return;
        if (pkt.t === 'rematch_go') {
          this.rematch.emit();
        }
      })
    );
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
    if (this.opponentKind === 'online') {
      this.online.disconnect(true);
    }
  }

  get onlineEnabled(): boolean {
    return this.opponentKind === 'online';
  }

  get topSide(): CupSide {
    if (this.onlineEnabled && this.online.mySide === 'red') {
      return 'blue';
    }
    return 'red';
  }

  get bottomSide(): CupSide {
    return this.topSide === 'red' ? 'blue' : 'red';
  }

  get topScore(): number {
    return this.topSide === 'red' ? this.redScore : this.blueScore;
  }

  get bottomScore(): number {
    return this.bottomSide === 'red' ? this.redScore : this.blueScore;
  }

  get topHudLabel(): string {
    if (this.onlineEnabled) {
      return `🌐 ${this.online.rivalName || 'RIVAL'} (${this.topSide.toUpperCase()})`;
    }
    if (this.aiEnabled) {
      return 'RED · BOT';
    }
    const p2 = this.localPlayer2Name || this.scoreService.getPlayer2Name();
    return p2 ? `${p2} · RED` : this.redLabel;
  }

  get bottomHudLabel(): string {
    if (this.onlineEnabled) {
      const me = this.online.myName || this.scoreService.getPlayerName() || 'YOU';
      return `${me} (${this.bottomSide.toUpperCase()})`;
    }
    const saved = this.localPlayer1Name || this.scoreService.getPlayerName();
    return saved ? `${saved} · BLUE` : this.blueLabel;
  }

  get shouldFlipTopHud(): boolean {
    return !this.aiEnabled && !this.onlineEnabled;
  }

  get pipsArray(): number[] {
    const count = Math.max(1, Math.min(7, this.targetScore || 3));
    return Array.from({ length: count }, (_, idx) => idx);
  }

  selectOpponent(kind: OpponentKind): void {
    if (this.opponentKind === kind) return;
    this.scoreService.playSound('tap');
    this.autoStartedForConn = false;
    this.onlineNameError = '';
    this.localNameError = '';

    if (kind === 'local2p') {
      this.localPlayer1Name = this.scoreService.getPlayerName();
      this.localPlayer2Name = this.localPlayer2Name || this.scoreService.getPlayer2Name();
    }

    if (kind === 'online' && !this.onlinePlayerName) {
      this.onlinePlayerName = this.online.myName || this.scoreService.getPlayerName();
    }

    if (this.opponentKind === 'online') {
      this.online.disconnect(true);
    }

    this.opponentKind = kind;
    this.aiModeChange.emit(kind === 'bot');
    this.emitOnlineState();
  }

  private validateAndSaveOnlineName(): string | null {
    const clean = this.scoreService.sanitizePlayerName(this.onlinePlayerName);
    if (clean.length < 2) {
      this.onlineNameError = 'Enter your name (at least 2 letters) before playing online.';
      this.scoreService.playSound('error');
      return null;
    }
    this.onlineNameError = '';
    this.onlinePlayerName = this.scoreService.setPlayerName(clean);
    this.online.myName = this.onlinePlayerName;
    return this.onlinePlayerName;
  }

  async createRoom(): Promise<void> {
    const name = this.validateAndSaveOnlineName();
    if (!name) return;
    this.scoreService.playSound('tap');
    this.autoStartedForConn = false;
    await this.online.createPrivateRoom(this.gameId, false, name);
    this.emitOnlineState();
  }

  async findWorldMatch(): Promise<void> {
    const name = this.validateAndSaveOnlineName();
    if (!name) return;
    this.scoreService.playSound('tap');
    this.autoStartedForConn = false;
    await this.online.quickMatch(this.gameId, name);
    this.emitOnlineState();
  }

  async joinByCode(): Promise<void> {
    const name = this.validateAndSaveOnlineName();
    if (!name) return;
    this.scoreService.playSound('tap');
    this.autoStartedForConn = false;
    await this.online.joinRoom(this.joinCode, this.gameId, name);
    this.emitOnlineState();
  }

  cancelOnlineSearch(): void {
    this.autoStartedForConn = false;
    this.online.disconnect(true);
    this.emitOnlineState();
  }

  async copyInviteLink(): Promise<void> {
    const url = this.online.buildShareUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.copied = true;
      setTimeout(() => (this.copied = false), 2000);
    } catch {
      // Fallback ignored on restricted clipboards
    }
  }

  get whatsappShareUrl(): string {
    const link = this.online.buildShareUrl();
    const who = this.online.myName || 'me';
    const text = `Play ${this.title} with ${who} at Cafe Kubera! Room Code: ${this.online.roomCode} — ${link}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  onStart(): void {
    if (this.opponentKind === 'local2p') {
      const cleanP1 = this.scoreService.sanitizePlayerName(
        this.localPlayer1Name || this.scoreService.getPlayerName()
      );
      if (cleanP1.length >= 2) {
        this.localPlayer1Name = this.scoreService.setPlayerName(cleanP1);
      }

      const cleanP2 = this.scoreService.sanitizePlayerName(this.localPlayer2Name);
      if (cleanP2.length < 2) {
        this.localNameError = "Please enter the 2nd player's name (at least 2 letters).";
        this.scoreService.playSound('error');
        return;
      }
      this.localNameError = '';
      this.localPlayer2Name = this.scoreService.setPlayer2Name(cleanP2);
    }

    this.startMatch.emit();
  }

  onRematch(): void {
    if (this.onlineEnabled && this.online.isConnected) {
      this.online.send({ t: 'rematch_go' });
    }
    this.rematch.emit();
  }

  onNextChallenge(): void {
    if (this.onlineEnabled) {
      this.online.disconnect(true);
    }
    this.nextChallenge.emit();
  }

  private triggerOnlineStartIfReady(): void {
    if (!this.autoStartedForConn) {
      this.autoStartedForConn = true;
      this.emitOnlineState();
      this.startMatch.emit();
    }
  }

  private emitOnlineState(): void {
    this.onlineStateChange.emit({
      enabled: this.onlineEnabled,
      isHost: this.online.isHost,
      side: this.online.mySide,
      connected: this.online.isConnected
    });
  }
}
