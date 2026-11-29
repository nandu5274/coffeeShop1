import { Component, EventEmitter, OnDestroy, OnInit, Output } from '@angular/core';
import { Subscription } from 'rxjs';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService } from '../online-duel.service';
import { OnlineShellEvent } from '../two-player-shell/two-player-shell.component';

export type LaneChoice = 'left' | 'center' | 'right';
type PenaltyPhase = 'pick_shot' | 'pick_save' | 'resolving';

@Component({
  selector: 'app-penalty-kicks-game',
  templateUrl: './penalty-kicks-game.component.html',
  styleUrls: ['./penalty-kicks-game.component.scss']
})
export class PenaltyKicksGameComponent implements OnInit, OnDestroy {
  @Output() matchFinished = new EventEmitter<{ winner: CupSide | 'draw'; gameId: GameId }>();
  @Output() playingStateChange = new EventEmitter<boolean>();
  @Output() nextChallenge = new EventEmitter<void>();

  readonly targetScore = 3;
  readonly lanes: Array<{ id: LaneChoice; label: string; icon: string }> = [
    { id: 'left', label: 'LEFT', icon: '↖' },
    { id: 'center', label: 'CENTER', icon: '↑' },
    { id: 'right', label: 'RIGHT', icon: '↗' }
  ];

  started = false;
  aiEnabled = false;
  onlineEnabled = false;
  onlineHost = true;
  redScore = 0;
  blueScore = 0;
  winner: CupSide | null = null;

  shooter: CupSide = 'blue';
  phase: PenaltyPhase = 'pick_shot';
  chosenShot: LaneChoice | null = null;
  chosenDive: LaneChoice | null = null;
  ballLane: LaneChoice = 'center';
  keeperLane: LaneChoice = 'center';
  shotFired = false;
  outcomeBanner = '';
  outcomeKind: 'goal' | 'save' | null = null;

  private timerId: ReturnType<typeof setTimeout> | null = null;
  private netSub = new Subscription();

  constructor(
    private scoreService: GamesScoreService,
    private online: OnlineDuelService
  ) {}

  get localBottomSide(): CupSide {
    return this.onlineEnabled && !this.onlineHost ? 'red' : 'blue';
  }

  get keeper(): CupSide {
    return this.shooter === 'blue' ? 'red' : 'blue';
  }

  get activeActor(): CupSide | null {
    if (!this.started || this.winner || this.phase === 'resolving') return null;
    return this.phase === 'pick_shot' ? this.shooter : this.keeper;
  }

  ngOnInit(): void {
    this.netSub.add(
      this.online.packet$.subscribe((pkt: any) => {
        if (!this.onlineEnabled) return;
        if (pkt.t === 'pk_start') {
          this.startLocalMatch(false);
        } else if (pkt.t === 'pk_shot') {
          if (this.phase === 'pick_shot') {
            this.chosenShot = pkt.lane as LaneChoice;
            this.phase = 'pick_save';
            this.scoreService.playSound('tap');
          }
        } else if (pkt.t === 'pk_save') {
          if (this.phase === 'pick_save' && this.chosenShot) {
            this.resolveKick(this.chosenShot, pkt.lane as LaneChoice);
          }
        }
      })
    );
  }

  ngOnDestroy(): void {
    this.netSub.unsubscribe();
    this.clearTimer();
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
      this.started = false;
      this.winner = null;
    }
  }

  startMatch(): void {
    this.startLocalMatch(this.onlineEnabled && this.onlineHost);
  }

  private startLocalMatch(broadcast: boolean): void {
    this.clearTimer();
    this.redScore = 0;
    this.blueScore = 0;
    this.winner = null;
    this.started = true;
    this.shooter = 'blue';
    this.prepareTurn();
    this.playingStateChange.emit(true);
    this.scoreService.playSound('tap');
    if (broadcast) {
      this.online.send({ t: 'pk_start' });
    }
  }

  rematch(): void {
    this.startMatch();
  }

  onNextChallenge(): void {
    this.nextChallenge.emit();
  }

  pickZone(side: CupSide, lane: LaneChoice): void {
    if (!this.started || this.winner || this.phase === 'resolving') return;
    if (side === 'red' && this.aiEnabled) return;
    if (this.onlineEnabled && side !== this.localBottomSide) return;

    if (this.phase === 'pick_shot' && side === this.shooter) {
      this.chosenShot = lane;
      this.scoreService.playSound('tap');
      if (this.onlineEnabled) {
        this.online.send({ t: 'pk_shot', lane });
        this.phase = 'pick_save';
        return;
      }
      if (this.aiEnabled && this.keeper === 'red') {
        const aiDive = this.randomLane();
        this.resolveKick(lane, aiDive);
      } else {
        this.phase = 'pick_save';
      }
      return;
    }

    if (this.phase === 'pick_save' && side === this.keeper && this.chosenShot) {
      if (this.onlineEnabled) {
        this.online.send({ t: 'pk_save', lane });
      }
      this.resolveKick(this.chosenShot, lane);
    }
  }

  private prepareTurn(): void {
    this.chosenShot = null;
    this.chosenDive = null;
    this.ballLane = 'center';
    this.keeperLane = 'center';
    this.shotFired = false;
    this.outcomeBanner = '';
    this.outcomeKind = null;
    this.phase = 'pick_shot';

    if (this.aiEnabled && this.shooter === 'red') {
      this.timerId = setTimeout(() => {
        this.chosenShot = this.randomLane();
        this.phase = 'pick_save';
      }, 450);
    }
  }

  private resolveKick(shot: LaneChoice, dive: LaneChoice): void {
    this.phase = 'resolving';
    this.ballLane = shot;
    this.keeperLane = dive;
    this.shotFired = true;

    const saved = shot === dive;
    this.clearTimer();

    this.timerId = setTimeout(() => {
      if (saved) {
        this.outcomeKind = 'save';
        this.outcomeBanner = '🧤 SAVED!';
        this.scoreService.playSound('bounce');
      } else {
        this.outcomeKind = 'goal';
        this.outcomeBanner = '⚽ GOAL!';
        this.scoreService.playSound('goal');
        if (this.shooter === 'red') {
          this.redScore += 1;
        } else {
          this.blueScore += 1;
        }
      }

      if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
        this.timerId = setTimeout(() => {
          this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
          this.playingStateChange.emit(false);
          this.matchFinished.emit({ winner: this.winner, gameId: 'penalty' });
        }, 700);
        return;
      }

      this.timerId = setTimeout(() => {
        this.shooter = this.shooter === 'blue' ? 'red' : 'blue';
        this.prepareTurn();
      }, 950);
    }, 320);
  }

  private randomLane(): LaneChoice {
    const all: LaneChoice[] = ['left', 'center', 'right'];
    return all[Math.floor(Math.random() * all.length)];
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }
}
