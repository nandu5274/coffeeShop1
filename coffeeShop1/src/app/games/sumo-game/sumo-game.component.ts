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
  createStickState,
  drawKuberaCenterWatermark,
  spawnBurstParticles,
  syncCanvasToHost,
  tickAndDrawParticles,
  updateStickState,
  VirtualStickState
} from '../canvas-arena.utils';
import { CupSide, GameId, GamesScoreService } from '../games-score.service';
import { OnlineDuelService } from '../online-duel.service';
import { OnlineShellEvent } from '../two-player-shell/two-player-shell.component';

interface Wrestler {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  facing: number;
  dashTimer: number;
  dashCooldown: number;
}

@Component({
  selector: 'app-sumo-game',
  templateUrl: './sumo-game.component.html',
  styleUrls: ['./sumo-game.component.scss']
})
export class SumoGameComponent implements AfterViewInit, OnDestroy {
  @ViewChild('sumoCanvas', { static: false }) canvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('stageHost', { static: false }) stageHostRef?: ElementRef<HTMLElement>;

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
  roundBanner = '';

  redStick: VirtualStickState = createStickState();
  blueStick: VirtualStickState = createStickState();

  private width = 320;
  private height = 340;
  private ringRadius = 132;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private netSub = new Subscription();
  private lastNetSyncAt = 0;
  private lastGuestStickAt = 0;
  private remoteGuestStick = { vx: 0, vy: 0 };
  private lastTimestamp = 0;
  private roundPauseSec = 0;
  private particles: CanvasParticle[] = [];
  private keys = new Set<string>();

  private red: Wrestler = { x: 160, y: 120, vx: 0, vy: 0, radius: 22, facing: Math.PI / 2, dashTimer: 0, dashCooldown: 0 };
  private blue: Wrestler = { x: 160, y: 220, vx: 0, vy: 0, radius: 22, facing: -Math.PI / 2, dashTimer: 0, dashCooldown: 0 };

  constructor(
    private scoreService: GamesScoreService,
    private online: OnlineDuelService
  ) {}

  get localBottomSide(): CupSide {
    return this.onlineEnabled && !this.onlineHost ? 'red' : 'blue';
  }

  get redCooldownReady(): boolean {
    return this.red.dashCooldown <= 0;
  }

  get blueCooldownReady(): boolean {
    return this.blue.dashCooldown <= 0;
  }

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
    this.remoteGuestStick = { vx: 0, vy: 0 };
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
    this.remoteGuestStick = { vx: 0, vy: 0 };
    this.resetSticks();
    this.resetRound('HAKKEYOI!');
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

  onStickDown(side: CupSide, event: PointerEvent): void {
    if (!this.started || this.winner) return;
    if (side === 'red' && this.aiEnabled) return;
    const el = event.currentTarget as HTMLElement;
    el?.setPointerCapture?.(event.pointerId);
    const rect = el.getBoundingClientRect();
    const stick = side === 'red' ? this.redStick : this.blueStick;
    stick.pointerId = event.pointerId;
    stick.originX = rect.left + rect.width * 0.5;
    stick.originY = rect.top + rect.height * 0.5;
    this.updateStickVector(side, event.clientX, event.clientY);
  }

  onStickMove(side: CupSide, event: PointerEvent): void {
    const stick = side === 'red' ? this.redStick : this.blueStick;
    if (stick.pointerId !== event.pointerId) return;
    this.updateStickVector(side, event.clientX, event.clientY);
  }

  onStickUp(side: CupSide, event: PointerEvent): void {
    const stick = side === 'red' ? this.redStick : this.blueStick;
    if (stick.pointerId !== event.pointerId) return;
    stick.pointerId = null;
    stick.vecX = 0;
    stick.vecY = 0;
    stick.knobX = 0;
    stick.knobY = 0;
    if (this.onlineEnabled && !this.onlineHost) {
      this.online.send({ t: 'sumo_in', vx: 0, vy: 0 });
    }
  }

  triggerSlam(side: CupSide): void {
    if (!this.started || this.winner || this.roundPauseSec > 0) return;
    if (side === 'red' && this.aiEnabled) return;
    if (this.onlineEnabled && !this.onlineHost) {
      this.online.send({ t: 'sumo_slam' });
      return;
    }
    this.performDash(side === 'red' ? this.red : this.blue, side === 'red' ? '#e54858' : '#4aa3df');
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!this.started || this.winner) return;
    const key = event.key.toLowerCase();
    this.keys.add(key);
    if (key === ' ') {
      if (this.onlineEnabled && !this.onlineHost) {
        this.online.send({ t: 'sumo_slam' });
      } else {
        this.performDash(this.blue, '#4aa3df');
      }
    } else if (key === 'shift' && !this.aiEnabled && !this.onlineEnabled) {
      this.performDash(this.red, '#e54858');
    }
  }

  @HostListener('window:keyup', ['$event'])
  onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key.toLowerCase());
  }

  private updateStickVector(side: CupSide, clientX: number, clientY: number): void {
    const stick = side === 'red' ? this.redStick : this.blueStick;
    const flip180 = side === 'red' && !this.aiEnabled && !this.onlineEnabled;
    updateStickState(stick, clientX, clientY, flip180);
    if (this.onlineEnabled && !this.onlineHost) {
      const now = performance.now();
      if (now - this.lastGuestStickAt >= 28) {
        this.lastGuestStickAt = now;
        this.online.send({
          t: 'sumo_in',
          vx: Number((-stick.vecX).toFixed(3)),
          vy: Number((-stick.vecY).toFixed(3))
        });
      }
    }
  }

  private resetSticks(): void {
    this.redStick = createStickState();
    this.blueStick = createStickState();
  }

  private syncDimensions(resetPos: boolean): void {
    const canvas = this.canvasRef?.nativeElement;
    const host = this.stageHostRef?.nativeElement;
    if (!canvas || !host) return;
    const size = syncCanvasToHost(canvas, host);
    this.width = size.width;
    this.height = size.height;
    this.ringRadius = Math.min(this.width, this.height) * 0.43;
    const wr = clamp(this.ringRadius * 0.19, 18, 28);
    this.red.radius = wr;
    this.blue.radius = wr;
    if (resetPos) {
      this.resetRound('');
    }
  }

  private resetRound(banner: string): void {
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const offset = this.ringRadius * 0.42;

    this.red = {
      ...this.red,
      x: cx,
      y: cy - offset,
      vx: 0,
      vy: 0,
      facing: Math.PI / 2,
      dashTimer: 0,
      dashCooldown: 0
    };
    this.blue = {
      ...this.blue,
      x: cx,
      y: cy + offset,
      vx: 0,
      vy: 0,
      facing: -Math.PI / 2,
      dashTimer: 0,
      dashCooldown: 0
    };
    this.roundBanner = banner;
    this.roundPauseSec = banner ? 0.65 : 0;
  }

  private performDash(w: Wrestler, color: string): void {
    if (w.dashCooldown > 0) return;
    w.dashTimer = 0.22;
    w.dashCooldown = 1.15;
    w.vx += Math.cos(w.facing) * 6.5;
    w.vy += Math.sin(w.facing) * 6.5;
    spawnBurstParticles(this.particles, w.x, w.y, color, 10, 0.9);
    this.scoreService.playSound('punch');
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.032, Math.max(0.004, (now - this.lastTimestamp) / 1000));
    this.lastTimestamp = now;

    if (this.started && !this.winner) {
      if (this.onlineEnabled && !this.onlineHost) {
        // Guest updates local slam cooldown visually from snapshots
      } else {
        if (this.roundPauseSec > 0) {
          this.roundPauseSec -= dt;
          if (this.roundPauseSec <= 0) {
            this.roundBanner = '';
          }
        } else {
          this.stepRound(dt);
        }
        if (this.onlineEnabled && this.onlineHost && now - this.lastNetSyncAt >= 33) {
          this.lastNetSyncAt = now;
          this.broadcastHostState();
        }
      }
    }

    this.draw(dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private broadcastHostState(): void {
    if (!this.onlineEnabled || !this.onlineHost || !this.online.isConnected) return;
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const rr = this.ringRadius || 120;
    this.online.send({
      t: 'sm',
      rx: Number(((this.red.x - cx) / rr).toFixed(3)),
      ry: Number(((this.red.y - cy) / rr).toFixed(3)),
      rf: Number(this.red.facing.toFixed(2)),
      rd: this.red.dashTimer > 0 ? 1 : 0,
      rc: this.red.dashCooldown <= 0 ? 1 : 0,
      bx: Number(((this.blue.x - cx) / rr).toFixed(3)),
      by: Number(((this.blue.y - cy) / rr).toFixed(3)),
      bf: Number(this.blue.facing.toFixed(2)),
      bd: this.blue.dashTimer > 0 ? 1 : 0,
      rs: this.redScore,
      bs: this.blueScore,
      bn: this.roundBanner,
      w: this.winner
    });
  }

  private handleOnlinePacket(pkt: any): void {
    if (!this.onlineEnabled) return;
    if (this.onlineHost) {
      if (pkt.t === 'sumo_in') {
        this.remoteGuestStick = { vx: Number(pkt.vx) || 0, vy: Number(pkt.vy) || 0 };
      } else if (pkt.t === 'sumo_slam' && this.started && !this.winner && this.roundPauseSec <= 0) {
        this.performDash(this.red, '#e54858');
      }
      return;
    }

    if (pkt.t === 'sm') {
      if (!this.started && !pkt.w) {
        this.started = true;
        this.playingStateChange.emit(true);
      }
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const rr = this.ringRadius || 120;
      this.red.x = cx + Number(pkt.rx) * rr;
      this.red.y = cy + Number(pkt.ry) * rr;
      this.red.facing = Number(pkt.rf) || 0;
      this.red.dashTimer = pkt.rd ? 0.1 : 0;
      this.red.dashCooldown = pkt.rc ? 0 : 0.6;
      this.blue.x = cx + Number(pkt.bx) * rr;
      this.blue.y = cy + Number(pkt.by) * rr;
      this.blue.facing = Number(pkt.bf) || 0;
      this.blue.dashTimer = pkt.bd ? 0.1 : 0;
      this.redScore = Number(pkt.rs) || 0;
      this.blueScore = Number(pkt.bs) || 0;
      this.roundBanner = String(pkt.bn || '');
      if (pkt.w && !this.winner) {
        this.winner = pkt.w;
        this.playingStateChange.emit(false);
        this.matchFinished.emit({ winner: pkt.w, gameId: 'sumo' });
      }
    }
  }

  private stepRound(dt: number): void {
    const scale = dt * 60;
    const accel = 0.46;

    // Blue input (touch stick + arrows)
    let bx = this.blueStick.vecX;
    let by = this.blueStick.vecY;
    if (this.keys.has('arrowleft')) bx -= 1;
    if (this.keys.has('arrowright')) bx += 1;
    if (this.keys.has('arrowup')) by -= 1;
    if (this.keys.has('arrowdown')) by += 1;
    const bMag = Math.hypot(bx, by);
    if (bMag > 1) {
      bx /= bMag;
      by /= bMag;
    }
    this.applyControl(this.blue, bx, by, accel, scale, dt);

    // Red input (AI or touch stick + WASD)
    let rx = 0;
    let ry = 0;
    if (this.aiEnabled) {
      const dx = this.blue.x - this.red.x;
      const dy = this.blue.y - this.red.y;
      const dist = Math.hypot(dx, dy) || 1;
      const centerDist = Math.hypot(this.red.x - this.width * 0.5, this.red.y - this.height * 0.5);
      if (centerDist > this.ringRadius * 0.72) {
        rx = (this.width * 0.5 - this.red.x) / centerDist;
        ry = (this.height * 0.5 - this.red.y) / centerDist;
      } else {
        rx = dx / dist;
        ry = dy / dist;
        if (dist < this.ringRadius * 0.55 && this.red.dashCooldown <= 0 && Math.random() < 0.08) {
          this.performDash(this.red, '#e54858');
        }
      }
    } else if (this.onlineEnabled) {
      rx = this.remoteGuestStick.vx;
      ry = this.remoteGuestStick.vy;
    } else {
      rx = this.redStick.vecX;
      ry = this.redStick.vecY;
      if (this.keys.has('a')) rx -= 1;
      if (this.keys.has('d')) rx += 1;
      if (this.keys.has('w')) ry -= 1;
      if (this.keys.has('s')) ry += 1;
      const rMag = Math.hypot(rx, ry);
      if (rMag > 1) {
        rx /= rMag;
        ry /= rMag;
      }
    }
    this.applyControl(this.red, rx, ry, accel, scale, dt);

    // Move wrestlers
    for (const w of [this.red, this.blue]) {
      w.x += w.vx * scale;
      w.y += w.vy * scale;
      w.vx *= Math.pow(0.9, scale);
      w.vy *= Math.pow(0.9, scale);
    }

    // Sumo body collision & knockback
    const dx = this.blue.x - this.red.x;
    const dy = this.blue.y - this.red.y;
    const minDist = this.red.radius + this.blue.radius;
    const dist = Math.hypot(dx, dy);

    if (dist < minDist) {
      const nx = dist > 0.001 ? dx / dist : 0;
      const ny = dist > 0.001 ? dy / dist : 1;
      const overlap = minDist - dist;
      this.red.x -= nx * overlap * 0.5;
      this.red.y -= ny * overlap * 0.5;
      this.blue.x += nx * overlap * 0.5;
      this.blue.y += ny * overlap * 0.5;

      const redPower = this.red.dashTimer > 0 ? 6.2 : 3.2;
      const bluePower = this.blue.dashTimer > 0 ? 6.2 : 3.2;
      this.blue.vx += nx * redPower;
      this.blue.vy += ny * redPower;
      this.red.vx -= nx * bluePower;
      this.red.vy -= ny * bluePower;

      spawnBurstParticles(
        this.particles,
        (this.red.x + this.blue.x) * 0.5,
        (this.red.y + this.blue.y) * 0.5,
        '#f3d28e',
        10,
        0.85
      );
      this.scoreService.playSound('bounce');
    }

    // Ring-out check
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const redOut = Math.hypot(this.red.x - cx, this.red.y - cy) > this.ringRadius - this.red.radius * 0.25;
    const blueOut = Math.hypot(this.blue.x - cx, this.blue.y - cy) > this.ringRadius - this.blue.radius * 0.25;

    if (redOut && !blueOut) {
      this.awardRound('blue');
    } else if (blueOut && !redOut) {
      this.awardRound('red');
    } else if (redOut && blueOut) {
      this.resetRound('DOUBLE OUT!');
    }
  }

  private applyControl(
    w: Wrestler,
    ix: number,
    iy: number,
    accel: number,
    scale: number,
    dt: number
  ): void {
    if (w.dashTimer > 0) w.dashTimer = Math.max(0, w.dashTimer - dt);
    if (w.dashCooldown > 0) w.dashCooldown = Math.max(0, w.dashCooldown - dt);
    if (Math.hypot(ix, iy) > 0.08) {
      w.facing = Math.atan2(iy, ix);
      w.vx += ix * accel * scale;
      w.vy += iy * accel * scale;
    }
  }

  private awardRound(scorer: CupSide): void {
    const loser = scorer === 'red' ? this.blue : this.red;
    spawnBurstParticles(this.particles, loser.x, loser.y, scorer === 'red' ? '#e54858' : '#4aa3df', 24, 1.3);
    this.scoreService.playSound('goal');

    if (scorer === 'red') {
      this.redScore += 1;
    } else {
      this.blueScore += 1;
    }

    if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
      this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
      this.playingStateChange.emit(false);
      this.matchFinished.emit({ winner: this.winner, gameId: 'sumo' });
      if (this.onlineEnabled && this.onlineHost) {
        this.broadcastHostState();
      }
      return;
    }

    this.resetRound(scorer === 'red' ? 'RED PUSH OUT!' : 'BLUE PUSH OUT!');
    if (this.onlineEnabled && this.onlineHost) {
      this.broadcastHostState();
    }
  }

  private draw(dt: number): void {
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.fillStyle = '#0c0b09';
    ctx.fillRect(0, 0, w, h);

    // Outer Dohyo wood stage + Kubera gold rim
    ctx.save();
    ctx.shadowColor = 'rgba(205, 164, 94, 0.32)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#cda45e';
    ctx.beginPath();
    ctx.arc(cx, cy, this.ringRadius + 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const sandGrad = ctx.createRadialGradient(cx, cy, 10, cx, cy, this.ringRadius);
    sandGrad.addColorStop(0, '#f3d8ad');
    sandGrad.addColorStop(1, '#c89d66');
    ctx.fillStyle = sandGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, this.ringRadius, 0, Math.PI * 2);
    ctx.fill();

    // Inner shikiri-sen lines & center ring
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy - 14);
    ctx.lineTo(cx + 24, cy - 14);
    ctx.moveTo(cx - 24, cy + 14);
    ctx.lineTo(cx + 24, cy + 14);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(139, 90, 43, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, this.ringRadius * 0.65, 0, Math.PI * 2);
    ctx.stroke();

    // Cafe Kubera emblem stamped in center of Dohyo ring
    drawKuberaCenterWatermark(ctx, cx, cy, this.ringRadius * 0.9, 0.16);

    // Wrestlers (rotated 180deg around center on Guest screen so Guest plays upward from bottom)
    const isGuest = this.onlineEnabled && !this.onlineHost;
    this.drawWrestler(ctx, this.red, '#e54858', '#fda4af', isGuest, w, h);
    this.drawWrestler(ctx, this.blue, '#4aa3df', '#bae6fd', isGuest, w, h);

    tickAndDrawParticles(ctx, this.particles, dt);
  }

  private drawWrestler(
    ctx: CanvasRenderingContext2D,
    wrestler: Wrestler,
    beltColor: string,
    highlight: string,
    flipView: boolean,
    canvasW: number,
    canvasH: number
  ): void {
    const drawX = flipView ? canvasW - wrestler.x : wrestler.x;
    const drawY = flipView ? canvasH - wrestler.y : wrestler.y;
    const drawFacing = flipView ? wrestler.facing + Math.PI : wrestler.facing;
    const w = { ...wrestler, x: drawX, y: drawY, facing: drawFacing };
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate(w.facing);

    // Dash aura ring
    if (w.dashTimer > 0) {
      ctx.strokeStyle = highlight;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, w.radius + 7, -0.9, 0.9);
      ctx.stroke();
    }

    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.arc(0, 4, w.radius, 0, Math.PI * 2);
    ctx.fill();

    // Arms thrusting forward
    ctx.fillStyle = '#f1b993';
    const armReach = w.dashTimer > 0 ? w.radius * 0.92 : w.radius * 0.7;
    ctx.beginPath();
    ctx.arc(armReach, -w.radius * 0.65, w.radius * 0.28, 0, Math.PI * 2);
    ctx.arc(armReach, w.radius * 0.65, w.radius * 0.28, 0, Math.PI * 2);
    ctx.fill();

    // Torso & Mawashi belt
    ctx.fillStyle = '#f7c9a6';
    ctx.beginPath();
    ctx.arc(0, 0, w.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = beltColor;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(0, 0, w.radius - 3.5, 0, Math.PI * 2);
    ctx.stroke();

    // Head + Topknot
    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.arc(-2, 0, w.radius * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = beltColor;
    ctx.beginPath();
    ctx.arc(-6, 0, w.radius * 0.16, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}
