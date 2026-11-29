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
  spawnBurstParticles,
  syncCanvasToHost,
  tickAndDrawParticles
} from '../canvas-arena.utils';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService } from '../online-duel.service';
import { OnlineShellEvent } from '../two-player-shell/two-player-shell.component';

interface Mallet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

@Component({
  selector: 'app-air-hockey-game',
  templateUrl: './air-hockey-game.component.html',
  styleUrls: ['./air-hockey-game.component.scss']
})
export class AirHockeyGameComponent implements AfterViewInit, OnDestroy {
  @ViewChild('hockeyCanvas', { static: false }) canvasRef?: ElementRef<HTMLCanvasElement>;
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
  winner: CupSide | null = null;
  goalBannerText = '';

  private width = 320;
  private height = 460;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private netSub = new Subscription();
  private lastNetSyncAt = 0;
  private lastGuestInputAt = 0;
  private lastTimestamp = 0;
  private resetDelaySec = 0;
  private stallTimerSec = 0;
  private lastBounceAt = 0;
  private particles: CanvasParticle[] = [];
  private activePointers = new Map<number, CupSide>();

  private redMallet: Mallet = { x: 160, y: 78, vx: 0, vy: 0, radius: 24 };
  private blueMallet: Mallet = { x: 160, y: 382, vx: 0, vy: 0, radius: 24 };
  private puck = { x: 160, y: 230, vx: 0, vy: 0, radius: 14 };
  private keys = new Set<string>();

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
    this.netSub.add(
      this.online.packet$.subscribe(pkt => this.handleOnlinePacket(pkt))
    );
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
    this.winner = null;
    this.started = true;
    this.goalBannerText = '';
    this.resetDelaySec = 0.25;
    this.stallTimerSec = 0;
    this.particles = [];
    this.activePointers.clear();
    this.resetPositions('center');
    this.playingStateChange.emit(true);
    this.scoreService.playSound('tap');
    if (this.onlineEnabled && this.onlineHost) {
      this.broadcastHostState(true);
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
      this.applyOnlinePointer(pt.x, pt.y);
      return;
    }
    const side: CupSide = pt.y < this.height * 0.5 && !this.aiEnabled ? 'red' : 'blue';
    this.activePointers.set(event.pointerId, side);
    this.moveMalletTo(side, pt.x, pt.y);
  }

  onPointerMove(event: PointerEvent): void {
    if (!this.started || this.winner) return;
    const side = this.activePointers.get(event.pointerId);
    if (!side) return;
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const pt = clientToCanvasPoint(canvas, event.clientX, event.clientY);
    if (this.onlineEnabled) {
      this.applyOnlinePointer(pt.x, pt.y);
      return;
    }
    this.moveMalletTo(side, pt.x, pt.y);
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
    const baseScale = Math.min(this.width, this.height);
    const malletR = clamp(baseScale * 0.078, 20, 30);
    this.redMallet.radius = malletR;
    this.blueMallet.radius = malletR;
    this.puck.radius = clamp(baseScale * 0.044, 12, 18);
    if (resetPos) {
      this.resetPositions('center');
    }
  }

  private resetPositions(serveTo: 'center' | CupSide): void {
    this.redMallet.x = this.width * 0.5;
    this.redMallet.y = Math.max(this.redMallet.radius + 14, this.height * 0.16);
    this.redMallet.vx = 0;
    this.redMallet.vy = 0;

    this.blueMallet.x = this.width * 0.5;
    this.blueMallet.y = Math.min(this.height - this.blueMallet.radius - 14, this.height * 0.84);
    this.blueMallet.vx = 0;
    this.blueMallet.vy = 0;

    this.puck.x = this.width * 0.5;
    if (serveTo === 'red') {
      this.puck.y = this.height * 0.4;
    } else if (serveTo === 'blue') {
      this.puck.y = this.height * 0.6;
    } else {
      this.puck.y = this.height * 0.5;
    }
    this.puck.vx = (Math.random() < 0.5 ? -1 : 1) * (1.1 + Math.random() * 1.1);
    this.puck.vy = 0;
  }

  private moveMalletTo(side: CupSide, x: number, y: number): void {
    const m = side === 'red' ? this.redMallet : this.blueMallet;
    const r = m.radius;
    const nextX = clamp(x, r + 6, this.width - r - 6);
    const minY = side === 'red' ? r + 8 : this.height * 0.5 + r + 4;
    const maxY = side === 'red' ? this.height * 0.5 - r - 4 : this.height - r - 8;
    const nextY = clamp(y, minY, maxY);

    m.vx = clamp((nextX - m.x) * 0.85, -24, 24);
    m.vy = clamp((nextY - m.y) * 0.85, -24, 24);
    m.x = nextX;
    m.y = nextY;
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.032, Math.max(0.004, (now - this.lastTimestamp) / 1000));
    this.lastTimestamp = now;

    if (this.started && !this.winner) {
      if (this.onlineEnabled && !this.onlineHost) {
        // Guest renders Host snapshots seamlessly while local Red thumb responds instantaneously
        if (this.resetDelaySec > 0) {
          this.resetDelaySec -= dt;
          if (this.resetDelaySec <= 0) {
            this.goalBannerText = '';
          }
        }
      } else if (this.resetDelaySec > 0) {
        this.resetDelaySec -= dt;
        if (this.aiEnabled) {
          this.stepAiHome(dt);
        }
        if (this.resetDelaySec <= 0) {
          this.goalBannerText = '';
        }
      } else {
        this.stepKeyboardControls(dt);
        if (this.aiEnabled) {
          this.stepAiMallet(dt);
        }
        this.stepPhysics(dt);
      }

      if (this.onlineEnabled && this.onlineHost && now - this.lastNetSyncAt >= 32) {
        this.lastNetSyncAt = now;
        this.broadcastHostState(false);
      }
    }

    this.draw(dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private applyOnlinePointer(viewX: number, viewY: number): void {
    const isGuest = this.onlineEnabled && !this.onlineHost;
    const simX = isGuest ? this.width - viewX : viewX;
    const simY = isGuest ? this.height - viewY : viewY;
    const side: CupSide = this.onlineHost ? 'blue' : 'red';
    this.moveMalletTo(side, simX, simY);

    if (!this.onlineHost) {
      const now = performance.now();
      if (now - this.lastGuestInputAt >= 22) {
        this.lastGuestInputAt = now;
        this.online.send({
          t: 'inp',
          x: Number((this.redMallet.x / this.width).toFixed(4)),
          y: Number((this.redMallet.y / this.height).toFixed(4))
        });
      }
    }
  }

  private broadcastHostState(force: boolean): void {
    if (!this.onlineEnabled || !this.onlineHost || !this.online.isConnected) return;
    this.online.send({
      t: 'ah',
      rx: Number((this.redMallet.x / this.width).toFixed(3)),
      ry: Number((this.redMallet.y / this.height).toFixed(3)),
      bx: Number((this.blueMallet.x / this.width).toFixed(3)),
      by: Number((this.blueMallet.y / this.height).toFixed(3)),
      px: Number((this.puck.x / this.width).toFixed(3)),
      py: Number((this.puck.y / this.height).toFixed(3)),
      rs: this.redScore,
      bs: this.blueScore,
      rd: this.resetDelaySec > 0 ? 1 : 0,
      gb: force ? this.goalBannerText : undefined,
      w: this.winner
    });
  }

  private handleOnlinePacket(pkt: any): void {
    if (!this.onlineEnabled) return;
    if (this.onlineHost) {
      if (pkt.t === 'inp' && this.started && !this.winner) {
        this.moveMalletTo('red', Number(pkt.x) * this.width, Number(pkt.y) * this.height);
      }
      return;
    }

    if (pkt.t === 'ah') {
      if (!this.started && !pkt.w) {
        this.started = true;
        this.playingStateChange.emit(true);
      }
      if (!this.activePointers.size) {
        this.redMallet.x = Number(pkt.rx) * this.width;
        this.redMallet.y = Number(pkt.ry) * this.height;
      }
      this.blueMallet.x = Number(pkt.bx) * this.width;
      this.blueMallet.y = Number(pkt.by) * this.height;
      this.puck.x = Number(pkt.px) * this.width;
      this.puck.y = Number(pkt.py) * this.height;
      this.redScore = Number(pkt.rs) || 0;
      this.blueScore = Number(pkt.bs) || 0;
      this.resetDelaySec = pkt.rd ? Math.max(this.resetDelaySec, 0.25) : 0;
      if (!pkt.rd) {
        this.goalBannerText = '';
      }
      if (pkt.w && !this.winner) {
        this.winner = pkt.w;
        this.playingStateChange.emit(false);
        this.matchFinished.emit({ winner: pkt.w, gameId: 'air-hockey' });
      }
    } else if (pkt.t === 'goal') {
      const scorer = pkt.scorer as CupSide;
      this.goalBannerText = scorer === 'red' ? 'RED SCORES!' : 'BLUE SCORES!';
      this.resetDelaySec = 0.65;
      this.scoreService.playSound('goal');
      const goalY = scorer === 'blue' ? 18 : this.height - 18;
      spawnBurstParticles(this.particles, this.vxFlipX(this.puck.x), this.vxFlipY(goalY), scorer === 'blue' ? '#4aa3df' : '#e54858', 22, 1.25);
    }
  }

  private vxFlipX(x: number): number {
    return this.onlineEnabled && !this.onlineHost ? this.width - x : x;
  }

  private vxFlipY(y: number): number {
    return this.onlineEnabled && !this.onlineHost ? this.height - y : y;
  }

  private stepKeyboardControls(dt: number): void {
    const speed = 340 * dt;
    let bx = this.blueMallet.x;
    let by = this.blueMallet.y;
    if (this.keys.has('arrowleft')) bx -= speed;
    if (this.keys.has('arrowright')) bx += speed;
    if (this.keys.has('arrowup')) by -= speed;
    if (this.keys.has('arrowdown')) by += speed;
    if (bx !== this.blueMallet.x || by !== this.blueMallet.y) {
      this.moveMalletTo('blue', bx, by);
    }

    if (!this.aiEnabled) {
      let rx = this.redMallet.x;
      let ry = this.redMallet.y;
      if (this.keys.has('a')) rx -= speed;
      if (this.keys.has('d')) rx += speed;
      if (this.keys.has('w')) ry -= speed;
      if (this.keys.has('s')) ry += speed;
      if (rx !== this.redMallet.x || ry !== this.redMallet.y) {
        this.moveMalletTo('red', rx, ry);
      }
    }
  }

  private get cornerRadius(): number {
    return clamp(Math.min(this.width, this.height) * 0.13, 36, 54);
  }

  private stepAiHome(dt: number): void {
    const m = this.redMallet;
    const hx = this.width * 0.5;
    const hy = Math.max(m.radius + 14, this.height * 0.16);
    const dx = hx - m.x;
    const dy = hy - m.y;
    const dist = Math.hypot(dx, dy) || 1;
    const step = Math.min(dist, 340 * dt);
    this.moveMalletTo('red', m.x + (dx / dist) * step, m.y + (dy / dist) * step);
  }

  private stepAiMallet(dt: number): void {
    const m = this.redMallet;
    const maxTopY = this.height * 0.5 - m.radius - 4;
    const puckInTop = this.puck.y < this.height * 0.52;
    const puckBehind = this.puck.y <= m.y + 4;
    const nearCornerOrWall =
      this.puck.y < m.radius * 2.5 &&
      (this.puck.x < m.radius * 2.4 || this.puck.x > this.width - m.radius * 2.4);

    let targetX = this.width * 0.5;
    let targetY = this.height * 0.16;

    if (puckInTop) {
      if (nearCornerOrWall && this.stallTimerSec > 0.25) {
        // Pull back cleanly from corner so the puck is never pinned
        targetX = this.width * 0.5;
        targetY = this.height * 0.24;
      } else if (puckBehind) {
        // Move horizontally clear first, then climb ABOVE the puck so Red can hit it downward
        const horizGap = Math.abs(m.x - this.puck.x);
        const retreatX =
          this.puck.x < this.width * 0.5
            ? this.puck.x + m.radius * 2.5
            : this.puck.x - m.radius * 2.5;
        if (horizGap < m.radius * 2.05) {
          targetX = clamp(retreatX, m.radius + 10, this.width - m.radius - 10);
          targetY = m.y;
        } else {
          targetX = m.x;
          targetY = Math.max(m.radius + 10, this.puck.y - m.radius * 2.1);
        }
      } else {
        // Aim from slightly above the puck along line toward Blue's goal center
        const goalX = this.width * 0.5;
        const goalY = this.height;
        const toGoalX = goalX - this.puck.x;
        const toGoalY = goalY - this.puck.y;
        const len = Math.hypot(toGoalX, toGoalY) || 1;
        targetX = clamp(this.puck.x - (toGoalX / len) * (m.radius * 0.35), m.radius + 8, this.width - m.radius - 8);
        targetY = clamp(this.puck.y - (toGoalY / len) * (m.radius * 0.35), m.radius + 8, maxTopY);
      }
    } else {
      targetX = clamp(this.puck.x * 0.65 + this.width * 0.5 * 0.35, this.width * 0.26, this.width * 0.74);
      targetY = Math.max(m.radius + 12, this.height * 0.15);
    }

    const dx = targetX - m.x;
    const dy = targetY - m.y;
    const dist = Math.hypot(dx, dy) || 1;
    const maxStep = 315 * dt;
    const step = Math.min(dist, maxStep);
    this.moveMalletTo('red', m.x + (dx / dist) * step, m.y + (dy / dist) * step);
  }

  private stepPhysics(dt: number): void {
    const scale = dt * 60;
    this.puck.x += this.puck.vx * scale;
    this.puck.y += this.puck.vy * scale;
    this.puck.vx *= Math.pow(0.992, scale);
    this.puck.vy *= Math.pow(0.992, scale);

    this.redMallet.vx *= 0.8;
    this.redMallet.vy *= 0.8;
    this.blueMallet.vx *= 0.8;
    this.blueMallet.vy *= 0.8;

    if (this.enforceRinkBounds(true)) {
      return;
    }

    // Mallet collisions
    this.collideMallet(this.redMallet, '#e54858');
    this.collideMallet(this.blueMallet, '#4aa3df');

    // Re-enforce rink bounds after mallet collisions so a mallet can never push puck into/outside walls
    if (this.enforceRinkBounds(true)) {
      return;
    }

    // Separate mallet from wall-pinched puck so holding a finger in a corner never traps the puck
    this.unpinchMallet(this.redMallet, 'red');
    this.unpinchMallet(this.blueMallet, 'blue');

    // Edge/corner OR center-line air-jet unstick failsafe when puck stalls in an unreachable zone
    const spd = Math.hypot(this.puck.vx, this.puck.vy);
    const pad = 42;
    const nearEdge =
      this.puck.x < pad ||
      this.puck.x > this.width - pad ||
      this.puck.y < pad ||
      this.puck.y > this.height - pad;
    const onCenterLine = Math.abs(this.puck.y - this.height * 0.5) < this.puck.radius + 6;

    if ((nearEdge && spd < 1.45) || (onCenterLine && spd < 0.45)) {
      this.stallTimerSec += dt;
      if (this.stallTimerSec >= 0.55) {
        const cx = this.width * 0.5;
        const cy = onCenterLine
          ? (this.puck.y <= this.height * 0.5 ? this.height * 0.35 : this.height * 0.65)
          : this.height * 0.5;
        const d = Math.hypot(cx - this.puck.x, cy - this.puck.y) || 1;
        this.puck.vx = ((cx - this.puck.x) / d) * 6.2;
        this.puck.vy = ((cy - this.puck.y) / d) * 6.2;
        this.stallTimerSec = 0;
        spawnBurstParticles(this.particles, this.puck.x, this.puck.y, '#f3d28e', 10, 0.9);
        this.scoreService.playSound('tap');
      }
    } else {
      this.stallTimerSec = Math.max(0, this.stallTimerSec - dt * 2);
    }

    // Clamp max puck speed
    const maxSpd = 15.5;
    const nextSpd = Math.hypot(this.puck.vx, this.puck.vy);
    if (nextSpd > maxSpd) {
      this.puck.vx = (this.puck.vx / nextSpd) * maxSpd;
      this.puck.vy = (this.puck.vy / nextSpd) * maxSpd;
    }
  }

  private enforceRinkBounds(allowGoals: boolean): boolean {
    const r = this.puck.radius;
    const inset = 8;
    const cr = this.cornerRadius;
    const goalHalfW = this.width * 0.21;
    const goalLeft = this.width * 0.5 - goalHalfW;
    const goalRight = this.width * 0.5 + goalHalfW;
    const inGoalLane = this.puck.x > goalLeft + r * 0.45 && this.puck.x < goalRight - r * 0.45;

    // 1. Rounded Corner Bumpers (keeps puck out of 90-degree dead zones)
    const leftCx = inset + cr;
    const rightCx = this.width - inset - cr;
    const topCy = inset + cr;
    const botCy = this.height - inset - cr;

    let cornerCx: number | null = null;
    let cornerCy: number | null = null;
    if (this.puck.x < leftCx && this.puck.y < topCy) {
      cornerCx = leftCx;
      cornerCy = topCy;
    } else if (this.puck.x > rightCx && this.puck.y < topCy) {
      cornerCx = rightCx;
      cornerCy = topCy;
    } else if (this.puck.x < leftCx && this.puck.y > botCy) {
      cornerCx = leftCx;
      cornerCy = botCy;
    } else if (this.puck.x > rightCx && this.puck.y > botCy) {
      cornerCx = rightCx;
      cornerCy = botCy;
    }

    if (cornerCx !== null && cornerCy !== null) {
      const dx = this.puck.x - cornerCx;
      const dy = this.puck.y - cornerCy;
      const maxD = Math.max(4, cr - r);
      const dist = Math.hypot(dx, dy);
      if (dist > maxD) {
        const nx = dist > 0.001 ? dx / dist : 0.707;
        const ny = dist > 0.001 ? dy / dist : 0.707;
        this.puck.x = cornerCx + nx * maxD;
        this.puck.y = cornerCy + ny * maxD;
        const outVel = this.puck.vx * nx + this.puck.vy * ny;
        if (outVel > 0) {
          this.puck.vx -= 1.94 * outVel * nx;
          this.puck.vy -= 1.94 * outVel * ny;
          this.playBounce();
        }
      }
    }

    // 2. Side walls
    if (this.puck.x - r < inset) {
      this.puck.x = inset + r;
      this.puck.vx = Math.max(1.2, Math.abs(this.puck.vx) * 0.94);
      this.playBounce();
    } else if (this.puck.x + r > this.width - inset) {
      this.puck.x = this.width - inset - r;
      this.puck.vx = -Math.max(1.2, Math.abs(this.puck.vx) * 0.94);
      this.playBounce();
    }

    // 3. Top / Bottom walls + Goals
    if (this.puck.y - r < inset) {
      if (allowGoals && inGoalLane) {
        this.handleGoal('blue');
        return true;
      }
      this.puck.y = inset + r;
      this.puck.vy = Math.max(1.2, Math.abs(this.puck.vy) * 0.94);
      this.playBounce();
    } else if (this.puck.y + r > this.height - inset) {
      if (allowGoals && inGoalLane) {
        this.handleGoal('red');
        return true;
      }
      this.puck.y = this.height - inset - r;
      this.puck.vy = -Math.max(1.2, Math.abs(this.puck.vy) * 0.94);
      this.playBounce();
    }

    return false;
  }

  private collideMallet(m: Mallet, sparkColor: string): void {
    const dx = this.puck.x - m.x;
    const dy = this.puck.y - m.y;
    const minDist = this.puck.radius + m.radius;
    const dist = Math.hypot(dx, dy);

    if (dist < minDist) {
      const nx = dist > 0.001 ? dx / dist : 0;
      const ny = dist > 0.001 ? dy / dist : 1;
      const overlap = minDist - dist;
      this.puck.x += nx * (overlap + 1);
      this.puck.y += ny * (overlap + 1);

      const relVx = this.puck.vx - m.vx;
      const relVy = this.puck.vy - m.vy;
      const sepVel = relVx * nx + relVy * ny;

      if (sepVel < 0) {
        const bounce = 1.92;
        this.puck.vx -= bounce * sepVel * nx;
        this.puck.vy -= bounce * sepVel * ny;
      }
      this.puck.vx += m.vx * 0.35;
      this.puck.vy += m.vy * 0.35;

      if (Math.hypot(this.puck.vx, this.puck.vy) < 4.5) {
        this.puck.vx += nx * 4.5;
        this.puck.vy += ny * 4.5;
      }

      spawnBurstParticles(
        this.particles,
        this.puck.x - nx * this.puck.radius,
        this.puck.y - ny * this.puck.radius,
        sparkColor,
        8,
        0.75
      );
      this.playBounce();
    }
  }

  private unpinchMallet(m: Mallet, side: CupSide): void {
    const dx = this.puck.x - m.x;
    const dy = this.puck.y - m.y;
    const minDist = this.puck.radius + m.radius;
    const dist = Math.hypot(dx, dy);
    if (dist < minDist - 0.5) {
      const nx = dist > 0.001 ? dx / dist : 0;
      const ny = dist > 0.001 ? dy / dist : 1;
      const push = minDist - dist;
      const minY = side === 'red' ? m.radius + 8 : this.height * 0.5 + m.radius + 4;
      const maxY = side === 'red' ? this.height * 0.5 - m.radius - 4 : this.height - m.radius - 8;
      m.x = clamp(m.x - nx * push, m.radius + 6, this.width - m.radius - 6);
      m.y = clamp(m.y - ny * push, minY, maxY);
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const d = Math.hypot(cx - this.puck.x, cy - this.puck.y) || 1;
      this.puck.vx += ((cx - this.puck.x) / d) * 1.8;
      this.puck.vy += ((cy - this.puck.y) / d) * 1.8;
    }
  }

  private playBounce(): void {
    const now = performance.now();
    if (now - this.lastBounceAt >= 75) {
      this.lastBounceAt = now;
      this.scoreService.playSound('bounce');
    }
  }

  private handleGoal(scorer: CupSide): void {
    const color = scorer === 'blue' ? '#4aa3df' : '#e54858';
    const goalY = scorer === 'blue' ? 18 : this.height - 18;
    spawnBurstParticles(this.particles, this.puck.x, goalY, color, 26, 1.35);
    spawnBurstParticles(this.particles, this.puck.x, goalY, '#f3d28e', 14, 1.1);
    this.scoreService.playSound('goal');

    if (scorer === 'red') {
      this.redScore += 1;
      this.goalBannerText = 'RED SCORES!';
    } else {
      this.blueScore += 1;
      this.goalBannerText = 'BLUE SCORES!';
    }

    if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
      this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
      this.playingStateChange.emit(false);
      this.matchFinished.emit({ winner: this.winner, gameId: 'air-hockey' });
      if (this.onlineEnabled && this.onlineHost) {
        this.broadcastHostState(true);
      }
      return;
    }

    this.stallTimerSec = 0;
    this.resetDelaySec = 0.65;
    this.resetPositions(scorer === 'red' ? 'blue' : 'red');
    if (this.onlineEnabled && this.onlineHost) {
      this.online.send({ t: 'goal', scorer });
      this.broadcastHostState(true);
    }
  }

  private draw(dt: number): void {
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = this.width;
    const h = this.height;

    // Dark Cafe Kubera espresso rink base
    ctx.fillStyle = '#0c0b09';
    ctx.fillRect(0, 0, w, h);

    const isGuest = this.onlineEnabled && !this.onlineHost;
    const topTint = isGuest ? 'rgba(74, 163, 223, 0.14)' : 'rgba(229, 72, 88, 0.14)';
    const botTint = isGuest ? 'rgba(229, 72, 88, 0.14)' : 'rgba(74, 163, 223, 0.14)';
    const topZero = isGuest ? 'rgba(74, 163, 223, 0)' : 'rgba(229, 72, 88, 0)';
    const botZero = isGuest ? 'rgba(229, 72, 88, 0)' : 'rgba(74, 163, 223, 0)';

    // Subtle Top / Bottom tint (flipped naturally on Guest screen)
    const topGrad = ctx.createLinearGradient(0, 0, 0, h * 0.5);
    topGrad.addColorStop(0, topTint);
    topGrad.addColorStop(1, topZero);
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, w, h * 0.5);

    const botGrad = ctx.createLinearGradient(0, h * 0.5, 0, h);
    botGrad.addColorStop(0, botZero);
    botGrad.addColorStop(1, botTint);
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, h * 0.5, w, h * 0.5);

    // Center line & circle in warm gold
    ctx.strokeStyle = 'rgba(205, 164, 94, 0.24)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(10, h * 0.5);
    ctx.lineTo(w - 10, h * 0.5);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, Math.min(w, h) * 0.14, 0, Math.PI * 2);
    ctx.stroke();

    // Cafe Kubera emblem centered in faceoff circle
    drawKuberaCenterWatermark(ctx, w * 0.5, h * 0.5, Math.min(w, h) * 0.36, 0.16);

    // Rounded rink rails + goal openings matching cornerRadius physics
    const goalHalfW = w * 0.21;
    const gL = w * 0.5 - goalHalfW;
    const gR = w * 0.5 + goalHalfW;
    const cr = this.cornerRadius;

    ctx.lineWidth = 6;
    ctx.strokeStyle = isGuest ? '#4aa3df' : '#e54858';
    ctx.beginPath();
    ctx.moveTo(8, h * 0.5);
    ctx.lineTo(8, 8 + cr);
    ctx.arcTo(8, 8, 8 + cr, 8, cr);
    ctx.lineTo(gL, 8);
    ctx.moveTo(gR, 8);
    ctx.lineTo(w - 8 - cr, 8);
    ctx.arcTo(w - 8, 8, w - 8, 8 + cr, cr);
    ctx.lineTo(w - 8, h * 0.5);
    ctx.stroke();

    ctx.strokeStyle = isGuest ? '#e54858' : '#4aa3df';
    ctx.beginPath();
    ctx.moveTo(8, h * 0.5);
    ctx.lineTo(8, h - 8 - cr);
    ctx.arcTo(8, h - 8, 8 + cr, h - 8, cr);
    ctx.lineTo(gL, h - 8);
    ctx.moveTo(gR, h - 8);
    ctx.lineTo(w - 8 - cr, h - 8);
    ctx.arcTo(w - 8, h - 8, w - 8, h - 8 - cr, cr);
    ctx.lineTo(w - 8, h * 0.5);
    ctx.stroke();

    // Goal net glow bars
    ctx.fillStyle = isGuest ? 'rgba(74, 163, 223, 0.35)' : 'rgba(229, 72, 88, 0.35)';
    ctx.fillRect(gL, 0, goalHalfW * 2, 10);
    ctx.fillStyle = isGuest ? 'rgba(229, 72, 88, 0.35)' : 'rgba(74, 163, 223, 0.35)';
    ctx.fillRect(gL, h - 10, goalHalfW * 2, 10);

    // Mallets & Puck (perspective transformed on Guest so Guest plays upward from bottom!)
    this.drawMallet(ctx, this.vxFlipX(this.redMallet.x), this.vxFlipY(this.redMallet.y), this.redMallet.radius, '#e54858', '#fda4af');
    this.drawMallet(ctx, this.vxFlipX(this.blueMallet.x), this.vxFlipY(this.blueMallet.y), this.blueMallet.radius, '#4aa3df', '#bae6fd');

    const px = this.vxFlipX(this.puck.x);
    const py = this.vxFlipY(this.puck.y);
    // Puck (or pulsing drop ring during faceoff countdown)
    if (this.resetDelaySec > 0 && this.started) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.018);
      ctx.save();
      ctx.strokeStyle = `rgba(243, 210, 142, ${0.45 + pulse * 0.45})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, this.puck.radius * (0.9 + pulse * 0.45), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.shadowColor = '#cda45e';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#f3d28e';
      ctx.beginPath();
      ctx.arc(px, py, this.puck.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0c0b09';
      ctx.beginPath();
      ctx.arc(px, py, this.puck.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    tickAndDrawParticles(ctx, this.particles, dt);
  }

  private drawMallet(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    outer: string,
    inner: string
  ): void {
    ctx.save();
    ctx.shadowColor = outer;
    ctx.shadowBlur = 16;
    ctx.fillStyle = outer;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#0c0b09';
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.62, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = inner;
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
