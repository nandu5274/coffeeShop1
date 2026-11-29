import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  OnDestroy,
  Output,
  ViewChild
} from '@angular/core';
import { Subscription } from 'rxjs';
import {
  CanvasParticle,
  drawKuberaCenterWatermark,
  spawnBurstParticles,
  syncCanvasToHost,
  tickAndDrawParticles
} from '../canvas-arena.utils';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService } from '../online-duel.service';
import { OnlineShellEvent } from '../two-player-shell/two-player-shell.component';

interface GridPoint {
  x: number;
  y: number;
}

interface SnakeState {
  body: GridPoint[];
  dir: GridPoint;
  nextDir: GridPoint;
  growPending: number;
}

@Component({
  selector: 'app-snakes-game',
  templateUrl: './snakes-game.component.html',
  styleUrls: ['./snakes-game.component.scss']
})
export class SnakesGameComponent implements AfterViewInit, OnDestroy {
  @ViewChild('snakesCanvas', { static: false }) canvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('stageHost', { static: false }) stageHostRef?: ElementRef<HTMLElement>;

  @Output() matchFinished = new EventEmitter<{ winner: CupSide | 'draw'; gameId: GameId }>();
  @Output() playingStateChange = new EventEmitter<boolean>();
  @Output() nextChallenge = new EventEmitter<void>();

  readonly targetScore = 3;
  readonly cols = 20;
  readonly rows = 22;

  started = false;
  aiEnabled = false;
  onlineEnabled = false;
  onlineHost = true;
  redScore = 0;
  blueScore = 0;
  winner: CupSide | null = null;
  roundBanner = '';

  private width = 320;
  private height = 340;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private netSub = new Subscription();
  private lastTs = 0;
  private tickAccumulator = 0;
  private pauseSec = 0;
  private particles: CanvasParticle[] = [];

  private redSnake: SnakeState = this.createEmptySnake();
  private blueSnake: SnakeState = this.createEmptySnake();
  private food: GridPoint = { x: 10, y: 11 };

  constructor(
    private scoreService: GamesScoreService,
    private online: OnlineDuelService
  ) {}

  get localBottomSide(): CupSide {
    return this.onlineEnabled && !this.onlineHost ? 'red' : 'blue';
  }

  ngAfterViewInit(): void {
    this.syncDimensions();
    if (typeof ResizeObserver !== 'undefined' && this.stageHostRef?.nativeElement) {
      this.resizeObserver = new ResizeObserver(() => this.syncDimensions());
      this.resizeObserver.observe(this.stageHostRef.nativeElement);
    }
    this.netSub.add(this.online.packet$.subscribe(pkt => this.handleOnlinePacket(pkt)));
    this.resetRound('');
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  ngOnDestroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
    this.netSub.unsubscribe();
    this.resizeObserver?.disconnect();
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
    this.redScore = 0;
    this.blueScore = 0;
    this.winner = null;
    this.started = true;
    this.particles = [];
    this.resetRound('GO SNAKES!');
    this.playingStateChange.emit(true);
    this.scoreService.playSound('tap');
    if (this.onlineEnabled && this.onlineHost) {
      this.broadcastHostState();
    }
  }

  rematch(): void {
    this.startMatch();
  }

  onNextChallenge(): void {
    this.nextChallenge.emit();
  }

  turnRelative(side: CupSide, turn: 'left' | 'right'): void {
    if (!this.started || this.winner || this.pauseSec > 0) return;
    if (side === 'red' && this.aiEnabled) return;
    if (this.onlineEnabled && !this.onlineHost) {
      this.online.send({ t: 'snk_t', d: turn });
      this.scoreService.playSound('tap');
      return;
    }
    const snake = side === 'red' ? this.redSnake : this.blueSnake;
    const { x, y } = snake.dir;
    snake.nextDir =
      turn === 'left'
        ? { x: y, y: -x }
        : { x: -y, y: x };
    this.scoreService.playSound('tap');
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!this.started || this.winner || this.pauseSec > 0) return;
    const k = event.key.toLowerCase();
    if (this.onlineEnabled && !this.onlineHost) {
      if (k === 'arrowleft' || k === 'a') this.turnRelative('red', 'left');
      if (k === 'arrowright' || k === 'd') this.turnRelative('red', 'right');
      return;
    }
    if (k === 'arrowleft') {
      this.setCardinalDir(this.blueSnake, -1, 0);
    } else if (k === 'arrowright') {
      this.setCardinalDir(this.blueSnake, 1, 0);
    } else if (k === 'arrowup') {
      this.setCardinalDir(this.blueSnake, 0, -1);
    } else if (k === 'arrowdown') {
      this.setCardinalDir(this.blueSnake, 0, 1);
    } else if (!this.aiEnabled && !this.onlineEnabled) {
      if (k === 'a') this.turnRelative('red', 'left');
      if (k === 'd') this.turnRelative('red', 'right');
    }
  }

  private setCardinalDir(snake: SnakeState, dx: number, dy: number): void {
    if (snake.dir.x + dx === 0 && snake.dir.y + dy === 0) return;
    snake.nextDir = { x: dx, y: dy };
  }

  private createEmptySnake(): SnakeState {
    return {
      body: [{ x: 10, y: 10 }],
      dir: { x: 0, y: 1 },
      nextDir: { x: 0, y: 1 },
      growPending: 0
    };
  }

  private syncDimensions(): void {
    const canvas = this.canvasRef?.nativeElement;
    const host = this.stageHostRef?.nativeElement;
    if (!canvas || !host) return;
    const size = syncCanvasToHost(canvas, host);
    this.width = size.width;
    this.height = size.height;
  }

  private resetRound(banner: string): void {
    this.redSnake = {
      body: [
        { x: 5, y: 4 },
        { x: 5, y: 3 },
        { x: 5, y: 2 },
        { x: 5, y: 1 }
      ],
      dir: { x: 0, y: 1 },
      nextDir: { x: 0, y: 1 },
      growPending: 0
    };
    this.blueSnake = {
      body: [
        { x: this.cols - 6, y: this.rows - 5 },
        { x: this.cols - 6, y: this.rows - 4 },
        { x: this.cols - 6, y: this.rows - 3 },
        { x: this.cols - 6, y: this.rows - 2 }
      ],
      dir: { x: 0, y: -1 },
      nextDir: { x: 0, y: -1 },
      growPending: 0
    };
    this.spawnFood();
    this.tickAccumulator = 0;
    this.roundBanner = banner;
    this.pauseSec = banner ? 0.6 : 0;
  }

  private spawnFood(): void {
    for (let attempt = 0; attempt < 40; attempt++) {
      const fx = 1 + Math.floor(Math.random() * (this.cols - 2));
      const fy = 1 + Math.floor(Math.random() * (this.rows - 2));
      const hitsRed = this.redSnake.body.some(p => p.x === fx && p.y === fy);
      const hitsBlue = this.blueSnake.body.some(p => p.x === fx && p.y === fy);
      if (!hitsRed && !hitsBlue) {
        this.food = { x: fx, y: fy };
        return;
      }
    }
    this.food = { x: Math.floor(this.cols / 2), y: Math.floor(this.rows / 2) };
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.05, Math.max(0.004, (now - this.lastTs) / 1000));
    this.lastTs = now;

    if (this.started && !this.winner) {
      if (this.onlineEnabled && !this.onlineHost) {
        // Guest draws snapshots directly from Host ticks
      } else {
        if (this.pauseSec > 0) {
          this.pauseSec -= dt;
          if (this.pauseSec <= 0) {
            this.roundBanner = '';
            if (this.onlineEnabled && this.onlineHost) {
              this.broadcastHostState();
            }
          }
        } else {
          this.tickAccumulator += dt;
          const stepRate = 0.125;
          if (this.tickAccumulator >= stepRate) {
            this.tickAccumulator -= stepRate;
            this.stepSnakes();
            if (this.onlineEnabled && this.onlineHost) {
              this.broadcastHostState();
            }
          }
        }
      }
    }

    this.draw(dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private broadcastHostState(): void {
    if (!this.onlineEnabled || !this.onlineHost || !this.online.isConnected) return;
    this.online.send({
      t: 'snk',
      r: this.redSnake.body.map(p => [p.x, p.y]),
      b: this.blueSnake.body.map(p => [p.x, p.y]),
      f: [this.food.x, this.food.y],
      rs: this.redScore,
      bs: this.blueScore,
      bn: this.roundBanner,
      w: this.winner
    });
  }

  private handleOnlinePacket(pkt: any): void {
    if (!this.onlineEnabled) return;
    if (this.onlineHost) {
      if (pkt.t === 'snk_t' && this.started && !this.winner && this.pauseSec <= 0) {
        this.turnRelative('red', pkt.d === 'left' ? 'left' : 'right');
      }
      return;
    }

    if (pkt.t === 'snk') {
      if (!this.started && !pkt.w) {
        this.started = true;
        this.playingStateChange.emit(true);
      }
      if (Array.isArray(pkt.r)) {
        this.redSnake.body = pkt.r.map((p: number[]) => ({ x: p[0], y: p[1] }));
      }
      if (Array.isArray(pkt.b)) {
        this.blueSnake.body = pkt.b.map((p: number[]) => ({ x: p[0], y: p[1] }));
      }
      if (Array.isArray(pkt.f)) {
        this.food = { x: pkt.f[0], y: pkt.f[1] };
      }
      this.redScore = Number(pkt.rs) || 0;
      this.blueScore = Number(pkt.bs) || 0;
      this.roundBanner = String(pkt.bn || '');
      if (pkt.w && !this.winner) {
        this.winner = pkt.w;
        this.playingStateChange.emit(false);
        this.matchFinished.emit({ winner: pkt.w, gameId: 'snakes' });
      }
    }
  }

  private stepSnakes(): void {
    if (this.aiEnabled) {
      this.chooseAiDir();
    }

    this.redSnake.dir = { ...this.redSnake.nextDir };
    this.blueSnake.dir = { ...this.blueSnake.nextDir };

    const redHead = {
      x: this.redSnake.body[0].x + this.redSnake.dir.x,
      y: this.redSnake.body[0].y + this.redSnake.dir.y
    };
    const blueHead = {
      x: this.blueSnake.body[0].x + this.blueSnake.dir.x,
      y: this.blueSnake.body[0].y + this.blueSnake.dir.y
    };

    const redDead = this.isCollision(redHead, this.redSnake.body, this.blueSnake.body) || (redHead.x === blueHead.x && redHead.y === blueHead.y);
    const blueDead = this.isCollision(blueHead, this.blueSnake.body, this.redSnake.body) || (redHead.x === blueHead.x && redHead.y === blueHead.y);

    if (redDead && blueDead) {
      this.scoreService.playSound('crash');
      this.resetRound('HEAD-ON DRAW!');
      return;
    }
    if (redDead) {
      this.awardRound('blue', redHead);
      return;
    }
    if (blueDead) {
      this.awardRound('red', blueHead);
      return;
    }

    // Advance bodies
    this.advanceSnake(this.redSnake, redHead);
    this.advanceSnake(this.blueSnake, blueHead);
  }

  private advanceSnake(snake: SnakeState, nextHead: GridPoint): void {
    snake.body.unshift(nextHead);
    if (nextHead.x === this.food.x && nextHead.y === this.food.y) {
      snake.growPending += 2;
      const cell = this.getCellMetrics();
      spawnBurstParticles(
        this.particles,
        cell.offsetX + (this.food.x + 0.5) * cell.size,
        cell.offsetY + (this.food.y + 0.5) * cell.size,
        '#f3d28e',
        12,
        0.9
      );
      this.scoreService.playSound('coin');
      this.spawnFood();
    }
    if (snake.growPending > 0) {
      snake.growPending -= 1;
    } else {
      snake.body.pop();
    }
  }

  private isCollision(
    pt: GridPoint,
    ownBody: GridPoint[],
    otherBody: GridPoint[]
  ): boolean {
    if (pt.x < 0 || pt.x >= this.cols || pt.y < 0 || pt.y >= this.rows) {
      return true;
    }
    for (let i = 0; i < ownBody.length - 1; i++) {
      if (ownBody[i].x === pt.x && ownBody[i].y === pt.y) return true;
    }
    return otherBody.some(p => p.x === pt.x && p.y === pt.y);
  }

  private chooseAiDir(): void {
    const head = this.redSnake.body[0];
    const candidates: GridPoint[] = [
      { x: this.redSnake.dir.x, y: this.redSnake.dir.y },
      { x: this.redSnake.dir.y, y: -this.redSnake.dir.x },
      { x: -this.redSnake.dir.y, y: this.redSnake.dir.x }
    ];

    let bestDir = candidates[0];
    let bestScore = -9999;
    for (const d of candidates) {
      const np = { x: head.x + d.x, y: head.y + d.y };
      if (this.isCollision(np, this.redSnake.body, this.blueSnake.body)) continue;
      const foodDist = Math.abs(np.x - this.food.x) + Math.abs(np.y - this.food.y);
      const score = 100 - foodDist + (Math.random() * 1.2);
      if (score > bestScore) {
        bestScore = score;
        bestDir = d;
      }
    }
    this.redSnake.nextDir = bestDir;
  }

  private awardRound(scorer: CupSide, crashPoint: GridPoint): void {
    const cell = this.getCellMetrics();
    spawnBurstParticles(
      this.particles,
      cell.offsetX + (crashPoint.x + 0.5) * cell.size,
      cell.offsetY + (crashPoint.y + 0.5) * cell.size,
      scorer === 'red' ? '#e54858' : '#4aa3df',
      22,
      1.2
    );
    this.scoreService.playSound('crash');

    if (scorer === 'red') {
      this.redScore += 1;
    } else {
      this.blueScore += 1;
    }

    if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
      this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
      this.playingStateChange.emit(false);
      this.matchFinished.emit({ winner: this.winner, gameId: 'snakes' });
      if (this.onlineEnabled && this.onlineHost) {
        this.broadcastHostState();
      }
      return;
    }

    this.resetRound(scorer === 'red' ? 'RED SURVIVED!' : 'BLUE SURVIVED!');
    if (this.onlineEnabled && this.onlineHost) {
      this.broadcastHostState();
    }
  }

  private getCellMetrics(): { size: number; offsetX: number; offsetY: number } {
    const size = Math.floor(Math.min((this.width - 12) / this.cols, (this.height - 12) / this.rows));
    const offsetX = Math.floor((this.width - size * this.cols) * 0.5);
    const offsetY = Math.floor((this.height - size * this.rows) * 0.5);
    return { size: Math.max(8, size), offsetX, offsetY };
  }

  private draw(dt: number): void {
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#0c0b09';
    ctx.fillRect(0, 0, this.width, this.height);

    const { size, offsetX, offsetY } = this.getCellMetrics();
    const boardW = size * this.cols;
    const boardH = size * this.rows;

    // Espresso Grid backdrop
    ctx.fillStyle = '#14110c';
    ctx.fillRect(offsetX, offsetY, boardW, boardH);
    drawKuberaCenterWatermark(ctx, offsetX + boardW * 0.5, offsetY + boardH * 0.5, Math.min(boardW, boardH) * 0.48, 0.12);
    ctx.strokeStyle = 'rgba(205, 164, 94, 0.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(offsetX, offsetY, boardW, boardH);

    ctx.strokeStyle = 'rgba(205, 164, 94, 0.07)';
    ctx.lineWidth = 1;
    for (let x = 1; x < this.cols; x++) {
      ctx.beginPath();
      ctx.moveTo(offsetX + x * size, offsetY);
      ctx.lineTo(offsetX + x * size, offsetY + boardH);
      ctx.stroke();
    }
    for (let y = 1; y < this.rows; y++) {
      ctx.beginPath();
      ctx.moveTo(offsetX, offsetY + y * size);
      ctx.lineTo(offsetX + boardW, offsetY + y * size);
      ctx.stroke();
    }

    const isGuest = this.onlineEnabled && !this.onlineHost;
    const gx = (x: number) => (isGuest ? this.cols - 1 - x : x);
    const gy = (y: number) => (isGuest ? this.rows - 1 - y : y);

    // Golden Food Orb
    ctx.save();
    ctx.shadowColor = '#cda45e';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#f3d28e';
    ctx.beginPath();
    ctx.arc(
      offsetX + (gx(this.food.x) + 0.5) * size,
      offsetY + (gy(this.food.y) + 0.5) * size,
      size * 0.36,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();

    // Snakes
    this.drawSnake(ctx, this.redSnake.body, size, offsetX, offsetY, '#e54858', '#fda4af', isGuest);
    this.drawSnake(ctx, this.blueSnake.body, size, offsetX, offsetY, '#4aa3df', '#bae6fd', isGuest);

    tickAndDrawParticles(ctx, this.particles, dt);
  }

  private drawSnake(
    ctx: CanvasRenderingContext2D,
    body: GridPoint[],
    size: number,
    ox: number,
    oy: number,
    color: string,
    headColor: string,
    flipView: boolean
  ): void {
    for (let i = body.length - 1; i >= 0; i--) {
      const seg = body[i];
      const sx = flipView ? this.cols - 1 - seg.x : seg.x;
      const sy = flipView ? this.rows - 1 - seg.y : seg.y;
      const pad = i === 0 ? 1 : 2;
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = i === 0 ? 12 : 4;
      ctx.fillStyle = i === 0 ? headColor : color;
      ctx.fillRect(ox + sx * size + pad, oy + sy * size + pad, size - pad * 2, size - pad * 2);
      ctx.restore();
    }
  }
}
