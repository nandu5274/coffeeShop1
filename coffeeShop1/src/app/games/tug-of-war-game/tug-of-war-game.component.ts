import { Component, EventEmitter, HostListener, OnDestroy, OnInit, Output } from '@angular/core';
import { Subscription } from 'rxjs';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService } from '../online-duel.service';
import { OnlineShellEvent } from '../two-player-shell/two-player-shell.component';

@Component({
  selector: 'app-tug-of-war-game',
  templateUrl: './tug-of-war-game.component.html',
  styleUrls: ['./tug-of-war-game.component.scss']
})
export class TugOfWarGameComponent implements OnInit, OnDestroy {
  @Output() matchFinished = new EventEmitter<{ winner: CupSide | 'draw'; gameId: GameId }>();
  @Output() playingStateChange = new EventEmitter<boolean>();
  @Output() nextChallenge = new EventEmitter<void>();

  readonly targetScore = 3;
  started = false;
  aiEnabled = false;
  onlineEnabled = false;
  onlineHost = true;
  redScore = 0;
  blueScore = 0;
  winner: CupSide | null = null;

  // Negative pulls toward RED (top), Positive pulls toward BLUE (bottom)
  ropePos = 0;
  redTaps = 0;
  blueTaps = 0;
  redFlash = false;
  blueFlash = false;
  roundBanner = '';
  roundPaused = false;

  private rafId: number | null = null;
  private lastTs = 0;
  private botTapAccumulator = 0;
  private nextBotInterval = 0.14;
  private pauseTimeout: ReturnType<typeof setTimeout> | null = null;
  private netSub = new Subscription();
  private lastNetSyncAt = 0;

  constructor(
    private scoreService: GamesScoreService,
    private online: OnlineDuelService
  ) {}

  get localBottomSide(): CupSide {
    return this.onlineEnabled && !this.onlineHost ? 'red' : 'blue';
  }

  get topFinishSide(): CupSide {
    return this.localBottomSide === 'red' ? 'blue' : 'red';
  }

  get redProgressPct(): number {
    return Math.max(0, Math.min(100, Math.round(-this.ropePos)));
  }

  get blueProgressPct(): number {
    return Math.max(0, Math.min(100, Math.round(this.ropePos)));
  }

  get markerTransform(): string {
    // Flip direction visually for Guest (Red) so Guest pulls rope downward toward themselves
    const sign = this.onlineEnabled && !this.onlineHost ? -1 : 1;
    const py = ((this.ropePos * sign) / 100) * 86;
    return `translateY(${py.toFixed(1)}px)`;
  }

  ngOnInit(): void {
    this.netSub.add(
      this.online.packet$.subscribe((pkt: any) => {
        if (!this.onlineEnabled) return;
        if (this.onlineHost) {
          if (pkt.t === 'tug_tap' && this.started && !this.winner && !this.roundPaused) {
            this.applyPull('red');
          }
          return;
        }
        if (pkt.t === 'tug') {
          if (!this.started && !pkt.w) {
            this.started = true;
            this.playingStateChange.emit(true);
          }
          this.ropePos = Number(pkt.p) || 0;
          this.redTaps = Number(pkt.rt) || 0;
          this.blueTaps = Number(pkt.bt) || 0;
          this.redScore = Number(pkt.rs) || 0;
          this.blueScore = Number(pkt.bs) || 0;
          this.roundBanner = String(pkt.bn || '');
          this.roundPaused = Boolean(pkt.rp);
          if (pkt.w && !this.winner) {
            this.winner = pkt.w;
            this.playingStateChange.emit(false);
            this.matchFinished.emit({ winner: pkt.w, gameId: 'tug-of-war' });
          }
        }
      })
    );
  }

  ngOnDestroy(): void {
    this.netSub.unsubscribe();
    this.stopLoop();
    if (this.pauseTimeout !== null) {
      clearTimeout(this.pauseTimeout);
    }
    this.playingStateChange.emit(false);
  }

  onAiModeChange(enabled: boolean): void {
    this.aiEnabled = enabled;
    this.scoreService.playSound('tap');
  }

  onOnlineStateChange(ev: OnlineShellEvent): void {
    this.onlineEnabled = ev.enabled;
    this.onlineHost = ev.isHost;
    if (!ev.enabled || !ev.connected) {
      this.stopLoop();
      this.started = false;
      this.winner = null;
    }
  }

  startMatch(): void {
    this.stopLoop();
    if (this.pauseTimeout !== null) {
      clearTimeout(this.pauseTimeout);
      this.pauseTimeout = null;
    }
    this.redScore = 0;
    this.blueScore = 0;
    this.winner = null;
    this.started = true;
    this.resetRound('PULL!');
    this.playingStateChange.emit(true);
    this.scoreService.playSound('tap');
    if (this.onlineEnabled && !this.onlineHost) {
      return;
    }
    if (this.onlineEnabled && this.onlineHost) {
      this.broadcastHostState();
    }
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  rematch(): void {
    this.startMatch();
  }

  onNextChallenge(): void {
    this.nextChallenge.emit();
  }

  pull(side: CupSide, event?: Event): void {
    if (event) {
      event.preventDefault();
    }
    if (!this.started || this.winner || this.roundPaused) return;
    if (side === 'red' && this.aiEnabled) return;
    if (this.onlineEnabled && !this.onlineHost) {
      this.redFlash = true;
      setTimeout(() => (this.redFlash = false), 85);
      this.scoreService.playSound('tap');
      this.online.send({ t: 'tug_tap' });
      return;
    }
    this.applyPull(side);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!this.started || this.winner || this.roundPaused || event.repeat) return;
    const key = event.key.toLowerCase();
    if (key === ' ' || key === 'arrowdown' || key === 'arrowup') {
      this.pull(this.localBottomSide);
    } else if ((key === 'w' || key === 'q') && !this.aiEnabled && !this.onlineEnabled) {
      this.applyPull('red');
    }
  }

  private applyPull(side: CupSide): void {
    const pullPower = 7.4;
    if (side === 'red') {
      this.ropePos = Math.max(-100, this.ropePos - pullPower);
      this.redTaps += 1;
      this.redFlash = true;
      setTimeout(() => (this.redFlash = false), 90);
    } else {
      this.ropePos = Math.min(100, this.ropePos + pullPower);
      this.blueTaps += 1;
      this.blueFlash = true;
      setTimeout(() => (this.blueFlash = false), 90);
    }

    this.scoreService.playSound('tap');

    if (this.ropePos <= -100) {
      this.winPull('red');
    } else if (this.ropePos >= 100) {
      this.winPull('blue');
    }
  }

  private winPull(scorer: CupSide): void {
    this.roundPaused = true;
    this.scoreService.playSound('goal');
    if (scorer === 'red') {
      this.redScore += 1;
      this.roundBanner = 'RED YANKS VICTORY!';
    } else {
      this.blueScore += 1;
      this.roundBanner = 'BLUE YANKS VICTORY!';
    }

    if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
      this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
      this.stopLoop();
      this.playingStateChange.emit(false);
      this.matchFinished.emit({ winner: this.winner, gameId: 'tug-of-war' });
      if (this.onlineEnabled && this.onlineHost) {
        this.broadcastHostState();
      }
      return;
    }

    if (this.onlineEnabled && this.onlineHost) {
      this.broadcastHostState();
    }
    this.pauseTimeout = setTimeout(() => {
      this.resetRound('PULL!');
    }, 950);
  }

  private resetRound(banner: string): void {
    this.ropePos = 0;
    this.redTaps = 0;
    this.blueTaps = 0;
    this.botTapAccumulator = 0;
    this.roundPaused = false;
    this.roundBanner = banner;
    if (this.onlineEnabled && this.onlineHost) {
      this.broadcastHostState();
    }
    this.pauseTimeout = setTimeout(() => {
      if (!this.roundPaused) {
        this.roundBanner = '';
      }
    }, 550);
  }

  private broadcastHostState(): void {
    if (!this.onlineEnabled || !this.onlineHost || !this.online.isConnected) return;
    this.online.send({
      t: 'tug',
      p: Number(this.ropePos.toFixed(1)),
      rt: this.redTaps,
      bt: this.blueTaps,
      rs: this.redScore,
      bs: this.blueScore,
      bn: this.roundBanner,
      rp: this.roundPaused ? 1 : 0,
      w: this.winner
    });
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.05, Math.max(0.004, (now - this.lastTs) / 1000));
    this.lastTs = now;

    if (this.started && !this.winner && !this.roundPaused) {
      // Gentle elastic pull-back toward center when neither taps rapidly
      if (Math.abs(this.ropePos) > 0.2) {
        this.ropePos *= Math.pow(0.992, dt * 60);
      }

      if (this.aiEnabled) {
        this.botTapAccumulator += dt;
        if (this.botTapAccumulator >= this.nextBotInterval) {
          this.botTapAccumulator = 0;
          // Slightly adaptive bot rhythm
          this.nextBotInterval = 0.125 + Math.random() * 0.06;
          this.applyPull('red');
        }
      }
    }

    if (this.onlineEnabled && this.onlineHost && this.started && now - this.lastNetSyncAt >= 33) {
      this.lastNetSyncAt = now;
      this.broadcastHostState();
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
