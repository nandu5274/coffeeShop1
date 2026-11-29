import { Component, EventEmitter, OnDestroy, OnInit, Output } from '@angular/core';
import { Subscription } from 'rxjs';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService } from '../online-duel.service';
import { OnlineShellEvent } from '../two-player-shell/two-player-shell.component';

type CellMark = CupSide | null;

const WIN_LINES: number[][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
];

@Component({
  selector: 'app-tic-tac-toe-game',
  templateUrl: './tic-tac-toe-game.component.html',
  styleUrls: ['./tic-tac-toe-game.component.scss']
})
export class TicTacToeGameComponent implements OnInit, OnDestroy {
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

  board: CellMark[] = Array(9).fill(null);
  currentTurn: CupSide = 'blue';
  private starterForRound: CupSide = 'blue';
  winningLine: number[] = [];
  roundMessage = '';
  roundLocked = false;

  private timerId: ReturnType<typeof setTimeout> | null = null;
  private netSub = new Subscription();

  constructor(
    private scoreService: GamesScoreService,
    private online: OnlineDuelService
  ) {}

  get myOnlineSide(): CupSide {
    return this.onlineHost ? 'blue' : 'red';
  }

  get topBannerSide(): CupSide {
    return this.onlineEnabled ? (this.onlineHost ? 'red' : 'blue') : 'red';
  }

  get bottomBannerSide(): CupSide {
    return this.onlineEnabled ? this.myOnlineSide : 'blue';
  }

  ngOnInit(): void {
    this.netSub.add(
      this.online.packet$.subscribe((pkt: any) => {
        if (!this.onlineEnabled) return;
        if (pkt.t === 'ttt_start') {
          this.startLocalBoard(false);
        } else if (pkt.t === 'ttt_mv') {
          const remoteSide = this.myOnlineSide === 'blue' ? 'red' : 'blue';
          if (this.started && !this.winner && !this.roundLocked && this.currentTurn === remoteSide && this.board[pkt.i] === null) {
            this.applyMove(Number(pkt.i), remoteSide);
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
    this.startLocalBoard(this.onlineEnabled && this.onlineHost);
  }

  private startLocalBoard(broadcast: boolean): void {
    this.clearTimer();
    this.redScore = 0;
    this.blueScore = 0;
    this.winner = null;
    this.started = true;
    this.starterForRound = 'blue';
    this.resetBoard('blue');
    this.playingStateChange.emit(true);
    this.scoreService.playSound('tap');
    if (broadcast) {
      this.online.send({ t: 'ttt_start' });
    }
  }

  rematch(): void {
    this.startMatch();
  }

  onNextChallenge(): void {
    this.nextChallenge.emit();
  }

  playCell(index: number): void {
    if (!this.started || this.winner || this.roundLocked || this.board[index] !== null) {
      return;
    }
    if (this.onlineEnabled) {
      if (this.currentTurn !== this.myOnlineSide) {
        return;
      }
      this.online.send({ t: 'ttt_mv', i: index });
      this.applyMove(index, this.myOnlineSide);
      return;
    }
    if (this.aiEnabled && this.currentTurn === 'red') {
      return;
    }
    this.applyMove(index, this.currentTurn);
  }

  isWinningCell(index: number): boolean {
    return this.winningLine.includes(index);
  }

  private applyMove(index: number, side: CupSide): void {
    this.board[index] = side;
    this.scoreService.playSound('tap');

    const line = this.findWinningLine(this.board);
    if (line) {
      this.winningLine = line;
      this.roundLocked = true;
      this.scoreService.playSound('goal');
      if (side === 'red') {
        this.redScore += 1;
        this.roundMessage = 'RED O WINS ROUND!';
      } else {
        this.blueScore += 1;
        this.roundMessage = 'BLUE X WINS ROUND!';
      }

      if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
        this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
        this.playingStateChange.emit(false);
        this.matchFinished.emit({ winner: this.winner, gameId: 'tic-tac-toe' });
        return;
      }

      this.scheduleNextRound();
      return;
    }

    if (this.board.every(cell => cell !== null)) {
      this.roundLocked = true;
      this.roundMessage = 'DRAW · NEXT ROUND';
      this.scoreService.playSound('bounce');
      this.scheduleNextRound();
      return;
    }

    this.currentTurn = side === 'red' ? 'blue' : 'red';
    if (this.aiEnabled && this.currentTurn === 'red') {
      this.clearTimer();
      this.timerId = setTimeout(() => {
        const move = this.pickAiMove();
        if (move >= 0) {
          this.applyMove(move, 'red');
        }
      }, 360);
    }
  }

  private scheduleNextRound(): void {
    this.clearTimer();
    this.timerId = setTimeout(() => {
      this.starterForRound = this.starterForRound === 'blue' ? 'red' : 'blue';
      this.resetBoard(this.starterForRound);
      if (this.aiEnabled && this.currentTurn === 'red') {
        const move = this.pickAiMove();
        if (move >= 0) {
          this.applyMove(move, 'red');
        }
      }
    }, 1050);
  }

  private resetBoard(turn: CupSide): void {
    this.board = Array(9).fill(null);
    this.winningLine = [];
    this.roundLocked = false;
    this.roundMessage = '';
    this.currentTurn = turn;
  }

  private findWinningLine(b: CellMark[]): number[] | null {
    for (const line of WIN_LINES) {
      const [a, c, d] = line;
      if (b[a] && b[a] === b[c] && b[a] === b[d]) {
        return line;
      }
    }
    return null;
  }

  private pickAiMove(): number {
    // 1. Immediate win
    for (let i = 0; i < 9; i++) {
      if (!this.board[i]) {
        const copy = [...this.board];
        copy[i] = 'red';
        if (this.findWinningLine(copy)) return i;
      }
    }
    // 2. Block Blue win
    for (let i = 0; i < 9; i++) {
      if (!this.board[i]) {
        const copy = [...this.board];
        copy[i] = 'blue';
        if (this.findWinningLine(copy)) return i;
      }
    }
    // 3. Take center, corners, then edges
    if (!this.board[4]) return 4;
    const corners = [0, 2, 6, 8].filter(i => !this.board[i]);
    if (corners.length > 0) {
      return corners[Math.floor(Math.random() * corners.length)];
    }
    const open = this.board.map((v, i) => (v === null ? i : -1)).filter(i => i >= 0);
    return open.length > 0 ? open[0] : -1;
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }
}
