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
  clamp,
  clientToCanvasPoint,
  drawKuberaCenterWatermark,
  fillRoundedRect,
  spawnBurstParticles,
  syncCanvasToHost,
  tickAndDrawParticles
} from '../canvas-arena.utils';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService } from '../online-duel.service';
import { OnlineShellEvent } from '../two-player-shell/two-player-shell.component';

@Component({
  selector: 'app-ping-pong-game',
  templateUrl: './ping-pong-game.component.html',
  styleUrls: ['./ping-pong-game.component.scss']
})
export class PingPongGameComponent implements AfterViewInit, OnDestroy {
  @ViewChild('pongCanvas', { static: false }) canvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('stageHost', { static: false }) stageHostRef?: ElementRef<HTMLElement>;

  @Output() matchFinished = new EventEmitter<{ winner: CupSide | 'draw'; gameId: GameId }>();
  @Output() playingStateChange = new EventEmitter<boolean>();
  @Output() nextChallenge = new EventEmitter<void>();

  readonly targetScore = 5;
  started = false;
  aiEnabled = false;
  onlineEnabled = false;
  onlineHost = true;
  redScore = 0;
  blueScore = 0;
  rallyCount = 0;
  winner: CupSide | null = null;

  private width = 320;
  private height = 460;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private netSub = new Subscription();
  private lastNetSyncAt = 0;
  private lastGuestInputAt = 0;
  private lastTimestamp = 0;
  private serveDelay = 0;
  private activePointers = new Map<number, CupSide>();
  private keys = new Set<string>();
  private particles: CanvasParticle[] = [];
  private trail: Array<{ x: number; y: number }> = [];

  private paddleW = 86;
  private paddleH = 14;
  private redX = 160;
  private prevRedX = 160;
  private blueX = 160;
  private prevBlueX = 160;

  private ball = {
    x: 160,
    y: 230,
    vx: 0,
    vy: 0,
    radius: 9
  };

  constructor(
    private scoreService: GamesScoreService,
    private online: OnlineDuelService
  ) {}

  ngAfterViewInit(): void {
    this.syncDimensions(true);
    if (typeof ResizeObserver !== 'undefined' && this.stageHostRef?.nativeElement) {
      this.resizeObserver = new ResizeObserver(() => this.syncDimensions(false));
      this.resizeObserver.observe(this.stageHostRef.nativeElement);
    }
    this.netSub.add(this.online.packet$.subscribe(pkt => this.handleOnlinePacket(pkt)));
    this.lastTimestamp = performance.now();
    this.loop(this.lastTimestamp);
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
    this.rallyCount = 0;
    this.winner = null;
    this.started = true;
    this.particles = [];
    this.activePointers.clear();
    this.resetRound(Math.random() < 0.5 ? 'red' : 'blue');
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

  onPointerDown(event: PointerEvent): void {
    if (!this.started || this.winner) return;
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    canvas.setPointerCapture?.(event.pointerId);
    const pt = clientToCanvasPoint(canvas, event.clientX, event.clientY);
    if (this.onlineEnabled) {
      const side: CupSide = this.onlineHost ? 'blue' : 'red';
      this.activePointers.set(event.pointerId, side);
      this.applyOnlinePaddle(pt.x);
      return;
    }
    const side: CupSide = pt.y < this.height * 0.5 && !this.aiEnabled ? 'red' : 'blue';
    this.activePointers.set(event.pointerId, side);
    this.movePaddle(side, pt.x);
  }

  onPointerMove(event: PointerEvent): void {
    if (!this.started || this.winner) return;
    const side = this.activePointers.get(event.pointerId);
    if (!side) return;
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const pt = clientToCanvasPoint(canvas, event.clientX, event.clientY);
    if (this.onlineEnabled) {
      this.applyOnlinePaddle(pt.x);
      return;
    }
    this.movePaddle(side, pt.x);
  }

  onPointerUp(event: PointerEvent): void {
    this.activePointers.delete(event.pointerId);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!this.started || this.winner) return;
    this.keys.add(event.key.toLowerCase());
  }

  @HostListener('window:keyup', ['$event'])
  onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key.toLowerCase());
  }

  private syncDimensions(resetPos: boolean): void {
    const canvas = this.canvasRef?.nativeElement;
    const host = this.stageHostRef?.nativeElement;
    if (!canvas || !host) return;
    const size = syncCanvasToHost(canvas, host);
    this.width = size.width;
    this.height = size.height;
    this.paddleW = clamp(this.width * 0.25, 72, 108);
    this.ball.radius = clamp(this.width * 0.028, 8, 12);
    if (resetPos) {
      this.redX = this.width * 0.5;
      this.prevRedX = this.redX;
      this.blueX = this.width * 0.5;
      this.prevBlueX = this.blueX;
      this.ball.x = this.width * 0.5;
      this.ball.y = this.height * 0.5;
    } else {
      const half = this.paddleW * 0.5;
      this.redX = clamp(this.redX, half + 8, this.width - half - 8);
      this.blueX = clamp(this.blueX, half + 8, this.width - half - 8);
    }
  }

  private movePaddle(side: CupSide, x: number): void {
    const half = this.paddleW * 0.5;
    const clampedX = clamp(x, half + 8, this.width - half - 8);
    if (side === 'red') {
      this.redX = clampedX;
    } else {
      this.blueX = clampedX;
    }
  }

  private resetRound(serveToward: CupSide): void {
    this.redX = this.width * 0.5;
    this.prevRedX = this.redX;
    this.blueX = this.width * 0.5;
    this.prevBlueX = this.blueX;
    this.ball.x = this.width * 0.5;
    this.ball.y = this.height * 0.5;
    this.trail = [];
    this.rallyCount = 0;
    this.serveDelay = 0.55;

    const dirY = serveToward === 'red' ? -1 : 1;
    const angle = (Math.random() - 0.5) * 0.9;
    const speed = 5.4;
    this.ball.vx = Math.sin(angle) * speed;
    this.ball.vy = Math.cos(angle) * speed * dirY;
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.032, Math.max(0.004, (now - this.lastTimestamp) / 1000));
    this.lastTimestamp = now;

    if (this.started && !this.winner) {
      if (this.onlineEnabled && !this.onlineHost) {
        this.trail.push({ x: this.ball.x, y: this.ball.y });
        if (this.trail.length > 10) this.trail.shift();
      } else {
        this.stepKeys(dt);
        if (this.aiEnabled) {
          this.stepAi(dt);
        }
        if (this.serveDelay > 0) {
          this.serveDelay -= dt;
        } else {
          this.stepBall(dt);
        }
        if (this.onlineEnabled && this.onlineHost && now - this.lastNetSyncAt >= 32) {
          this.lastNetSyncAt = now;
          this.broadcastHostState();
        }
      }
    }

    this.prevRedX = this.redX;
    this.prevBlueX = this.blueX;
    this.draw(dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private applyOnlinePaddle(viewX: number): void {
    const isGuest = this.onlineEnabled && !this.onlineHost;
    const simX = isGuest ? this.width - viewX : viewX;
    const side: CupSide = this.onlineHost ? 'blue' : 'red';
    this.movePaddle(side, simX);

    if (!this.onlineHost) {
      const now = performance.now();
      if (now - this.lastGuestInputAt >= 22) {
        this.lastGuestInputAt = now;
        this.online.send({ t: 'pinp', x: Number((this.redX / this.width).toFixed(4)) });
      }
    }
  }

  private broadcastHostState(): void {
    if (!this.onlineEnabled || !this.onlineHost || !this.online.isConnected) return;
    this.online.send({
      t: 'pp',
      rx: Number((this.redX / this.width).toFixed(3)),
      bx: Number((this.blueX / this.width).toFixed(3)),
      x: Number((this.ball.x / this.width).toFixed(3)),
      y: Number((this.ball.y / this.height).toFixed(3)),
      rs: this.redScore,
      bs: this.blueScore,
      rc: this.rallyCount,
      w: this.winner
    });
  }

  private handleOnlinePacket(pkt: any): void {
    if (!this.onlineEnabled) return;
    if (this.onlineHost) {
      if (pkt.t === 'pinp' && this.started && !this.winner) {
        this.movePaddle('red', Number(pkt.x) * this.width);
      }
      return;
    }

    if (pkt.t === 'pp') {
      if (!this.started && !pkt.w) {
        this.started = true;
        this.playingStateChange.emit(true);
      }
      if (!this.activePointers.size) {
        this.redX = Number(pkt.rx) * this.width;
      }
      this.blueX = Number(pkt.bx) * this.width;
      this.ball.x = Number(pkt.x) * this.width;
      this.ball.y = Number(pkt.y) * this.height;
      this.redScore = Number(pkt.rs) || 0;
      this.blueScore = Number(pkt.bs) || 0;
      this.rallyCount = Number(pkt.rc) || 0;
      if (pkt.w && !this.winner) {
        this.winner = pkt.w;
        this.playingStateChange.emit(false);
        this.matchFinished.emit({ winner: pkt.w, gameId: 'ping-pong' });
      }
    } else if (pkt.t === 'pgoal') {
      this.scoreService.playSound('goal');
    }
  }

  private stepKeys(dt: number): void {
    const speed = 380 * dt;
    if (this.keys.has('arrowleft')) this.movePaddle('blue', this.blueX - speed);
    if (this.keys.has('arrowright')) this.movePaddle('blue', this.blueX + speed);
    if (!this.aiEnabled) {
      if (this.keys.has('a')) this.movePaddle('red', this.redX - speed);
      if (this.keys.has('d')) this.movePaddle('red', this.redX + speed);
    }
  }

  private stepAi(dt: number): void {
    const target = this.ball.vy < 0 ? this.ball.x : this.width * 0.5;
    const dx = target - this.redX;
    const step = clamp(dx, -295 * dt, 295 * dt);
    this.movePaddle('red', this.redX + step);
  }

  private stepBall(dt: number): void {
    const scale = dt * 60;
    this.ball.x += this.ball.vx * scale;
    this.ball.y += this.ball.vy * scale;

    this.trail.push({ x: this.ball.x, y: this.ball.y });
    if (this.trail.length > 12) {
      this.trail.shift();
    }

    const r = this.ball.radius;
    if (this.ball.x - r < 8) {
      this.ball.x = 8 + r;
      this.ball.vx = Math.abs(this.ball.vx);
      this.scoreService.playSound('bounce');
    } else if (this.ball.x + r > this.width - 8) {
      this.ball.x = this.width - 8 - r;
      this.ball.vx = -Math.abs(this.ball.vx);
      this.scoreService.playSound('bounce');
    }

    const redY = 26;
    const blueY = this.height - 26;
    const halfW = this.paddleW * 0.5;

    // Red paddle hit (top)
    if (
      this.ball.vy < 0 &&
      this.ball.y - r <= redY + this.paddleH * 0.5 &&
      this.ball.y >= redY - this.paddleH &&
      Math.abs(this.ball.x - this.redX) <= halfW + r
    ) {
      const offset = clamp((this.ball.x - this.redX) / halfW, -1, 1);
      const redVel = this.redX - this.prevRedX;
      const speed = Math.min(11.8, Math.hypot(this.ball.vx, this.ball.vy) * 1.045 + 0.14);
      const angle = offset * 1.05;
      this.ball.vx = clamp(Math.sin(angle) * speed + redVel * 0.22, -9.5, 9.5);
      this.ball.vy = Math.max(3.2, Math.abs(Math.cos(angle) * speed));
      this.ball.y = redY + this.paddleH * 0.5 + r + 1;
      this.ball.x = clamp(this.ball.x, 8 + r, this.width - 8 - r);
      this.rallyCount += 1;
      spawnBurstParticles(this.particles, this.ball.x, this.ball.y, '#e54858', 10, 0.8);
      this.scoreService.playSound('bounce');
    }

    // Blue paddle hit (bottom)
    if (
      this.ball.vy > 0 &&
      this.ball.y + r >= blueY - this.paddleH * 0.5 &&
      this.ball.y <= blueY + this.paddleH &&
      Math.abs(this.ball.x - this.blueX) <= halfW + r
    ) {
      const offset = clamp((this.ball.x - this.blueX) / halfW, -1, 1);
      const blueVel = this.blueX - this.prevBlueX;
      const speed = Math.min(11.8, Math.hypot(this.ball.vx, this.ball.vy) * 1.045 + 0.14);
      const angle = offset * 1.05;
      this.ball.vx = clamp(Math.sin(angle) * speed + blueVel * 0.22, -9.5, 9.5);
      this.ball.vy = -Math.max(3.2, Math.abs(Math.cos(angle) * speed));
      this.ball.y = blueY - this.paddleH * 0.5 - r - 1;
      this.ball.x = clamp(this.ball.x, 8 + r, this.width - 8 - r);
      this.rallyCount += 1;
      spawnBurstParticles(this.particles, this.ball.x, this.ball.y, '#4aa3df', 10, 0.8);
      this.scoreService.playSound('bounce');
    }

    // Scoring
    if (this.ball.y < -r * 2) {
      this.scorePoint('blue');
    } else if (this.ball.y > this.height + r * 2) {
      this.scorePoint('red');
    }
  }

  private scorePoint(scorer: CupSide): void {
    const color = scorer === 'blue' ? '#4aa3df' : '#e54858';
    const edgeY = scorer === 'blue' ? 16 : this.height - 16;
    spawnBurstParticles(this.particles, this.ball.x, edgeY, color, 20, 1.2);
    this.scoreService.playSound('goal');

    if (scorer === 'red') {
      this.redScore += 1;
    } else {
      this.blueScore += 1;
    }

    if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
      this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
      this.playingStateChange.emit(false);
      this.matchFinished.emit({ winner: this.winner, gameId: 'ping-pong' });
      if (this.onlineEnabled && this.onlineHost) {
        this.broadcastHostState();
      }
      return;
    }

    if (this.onlineEnabled && this.onlineHost) {
      this.online.send({ t: 'pgoal' });
    }
    this.resetRound(scorer === 'red' ? 'blue' : 'red');
  }

  private draw(dt: number): void {
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    const isGuest = this.onlineEnabled && !this.onlineHost;
    const vx = (x: number) => (isGuest ? w - x : x);
    const vy = (y: number) => (isGuest ? h - y : y);

    ctx.fillStyle = '#0c0b09';
    ctx.fillRect(0, 0, w, h);

    // Subtle Cafe Kubera emblem on center table
    drawKuberaCenterWatermark(ctx, w * 0.5, h * 0.5, Math.min(w, h) * 0.36, 0.14);

    // Table outline & net in Cafe Kubera gold
    ctx.strokeStyle = 'rgba(205, 164, 94, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    ctx.save();
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = 'rgba(205, 164, 94, 0.3)';
    ctx.beginPath();
    ctx.moveTo(10, h * 0.5);
    ctx.lineTo(w - 10, h * 0.5);
    ctx.stroke();
    ctx.restore();

    // Rally badge in center
    if (this.rallyCount > 1) {
      ctx.fillStyle = 'rgba(243, 210, 142, 0.72)';
      ctx.font = '700 12px Poppins, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`RALLY ${this.rallyCount}x`, w * 0.5, h * 0.5 - 10);
    }

    // Ball motion trail
    for (let i = 0; i < this.trail.length; i++) {
      const t = this.trail[i];
      const alpha = ((i + 1) / this.trail.length) * 0.35;
      const rad = this.ball.radius * ((i + 2) / (this.trail.length + 2));
      ctx.fillStyle = `rgba(243, 210, 142, ${alpha})`;
      ctx.beginPath();
      ctx.arc(vx(t.x), vy(t.y), rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Paddles
    this.drawPaddle(ctx, vx(this.redX), vy(26), '#e54858');
    this.drawPaddle(ctx, vx(this.blueX), vy(h - 26), '#4aa3df');

    // Ball
    ctx.save();
    ctx.shadowColor = '#f3d28e';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#fffef8';
    ctx.beginPath();
    ctx.arc(vx(this.ball.x), vy(this.ball.y), this.ball.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    tickAndDrawParticles(ctx, this.particles, dt);
  }

  private drawPaddle(
    ctx: CanvasRenderingContext2D,
    centerX: number,
    centerY: number,
    color: string
  ): void {
    const x = centerX - this.paddleW * 0.5;
    const y = centerY - this.paddleH * 0.5;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = color;
    fillRoundedRect(ctx, x, y, this.paddleW, this.paddleH, 7);
    ctx.restore();
  }
}
