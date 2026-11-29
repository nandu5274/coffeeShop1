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

interface SpinnerTop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  spinAngle: number;
  spinSpeed: number;
  boostCharge: number;
}

@Component({
  selector: 'app-spinner-war-game',
  templateUrl: './spinner-war-game.component.html',
  styleUrls: ['./spinner-war-game.component.scss']
})
export class SpinnerWarGameComponent implements AfterViewInit, OnDestroy {
  @ViewChild('spinnerCanvas', { static: false }) canvasRef?: ElementRef<HTMLCanvasElement>;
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
  private maxRingRadius = 136;
  private activeRingRadius = 136;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private netSub = new Subscription();
  private lastNetSyncAt = 0;
  private lastGuestStickAt = 0;
  private remoteGuestStick = { vx: 0, vy: 0 };
  private lastTimestamp = 0;
  private pauseSec = 0;
  private particles: CanvasParticle[] = [];
  private keys = new Set<string>();
  private powerOrb: { x: number; y: number; active: boolean; pulse: number } = {
    x: 160,
    y: 170,
    active: false,
    pulse: 0
  };
  private orbTimer = 2.5;

  private redTop: SpinnerTop = { x: 160, y: 110, vx: 0, vy: 0, radius: 22, spinAngle: 0, spinSpeed: 10, boostCharge: 100 };
  private blueTop: SpinnerTop = { x: 160, y: 230, vx: 0, vy: 0, radius: 22, spinAngle: 0, spinSpeed: 10, boostCharge: 100 };

  constructor(
    private scoreService: GamesScoreService,
    private online: OnlineDuelService
  ) {}

  get localBottomSide(): CupSide {
    return this.onlineEnabled && !this.onlineHost ? 'red' : 'blue';
  }

  get redBoostReady(): boolean {
    return this.redTop.boostCharge >= 60;
  }

  get blueBoostReady(): boolean {
    return this.blueTop.boostCharge >= 60;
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
    this.redStick = createStickState();
    this.blueStick = createStickState();
    this.resetRound('LET IT SPIN!');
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
    this.updateStick(side, event.clientX, event.clientY);
  }

  onStickMove(side: CupSide, event: PointerEvent): void {
    const stick = side === 'red' ? this.redStick : this.blueStick;
    if (stick.pointerId !== event.pointerId) return;
    this.updateStick(side, event.clientX, event.clientY);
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
      this.online.send({ t: 'sp_in', vx: 0, vy: 0 });
    }
  }

  triggerTurbo(side: CupSide): void {
    if (!this.started || this.winner || this.pauseSec > 0) return;
    if (side === 'red' && this.aiEnabled) return;
    if (this.onlineEnabled && !this.onlineHost) {
      this.online.send({
        t: 'sp_turbo',
        vx: Number((-this.redStick.vecX).toFixed(3)),
        vy: Number((-this.redStick.vecY).toFixed(3))
      });
      return;
    }
    const top = side === 'red' ? this.redTop : this.blueTop;
    const foe = side === 'red' ? this.blueTop : this.redTop;
    const stick = side === 'red' ? this.redStick : this.blueStick;
    this.fireTurbo(top, foe, stick.vecX, stick.vecY, side === 'red' ? '#e54858' : '#4aa3df');
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!this.started || this.winner) return;
    const k = event.key.toLowerCase();
    this.keys.add(k);
    if (k === ' ') {
      if (this.onlineEnabled && !this.onlineHost) {
        this.triggerTurbo('red');
      } else {
        this.fireTurbo(this.blueTop, this.redTop, 0, -1, '#4aa3df');
      }
    } else if (k === 'shift' && !this.aiEnabled && !this.onlineEnabled) {
      this.fireTurbo(this.redTop, this.blueTop, 0, 1, '#e54858');
    }
  }

  @HostListener('window:keyup', ['$event'])
  onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key.toLowerCase());
  }

  private updateStick(side: CupSide, clientX: number, clientY: number): void {
    const stick = side === 'red' ? this.redStick : this.blueStick;
    const flip180 = side === 'red' && !this.aiEnabled && !this.onlineEnabled;
    updateStickState(stick, clientX, clientY, flip180);
    if (this.onlineEnabled && !this.onlineHost) {
      const now = performance.now();
      if (now - this.lastGuestStickAt >= 28) {
        this.lastGuestStickAt = now;
        this.online.send({
          t: 'sp_in',
          vx: Number((-stick.vecX).toFixed(3)),
          vy: Number((-stick.vecY).toFixed(3))
        });
      }
    }
  }

  private syncDimensions(resetPos: boolean): void {
    const canvas = this.canvasRef?.nativeElement;
    const host = this.stageHostRef?.nativeElement;
    if (!canvas || !host) return;
    const size = syncCanvasToHost(canvas, host);
    this.width = size.width;
    this.height = size.height;
    this.maxRingRadius = Math.min(this.width, this.height) * 0.44;
    if (resetPos) {
      this.activeRingRadius = this.maxRingRadius;
      this.resetRound('');
    }
    const r = clamp(this.maxRingRadius * 0.16, 17, 24);
    this.redTop.radius = r;
    this.blueTop.radius = r;
  }

  private resetRound(banner: string): void {
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    this.activeRingRadius = this.maxRingRadius;
    this.redTop = {
      ...this.redTop,
      x: cx - 18,
      y: cy - this.maxRingRadius * 0.42,
      vx: 0,
      vy: 0,
      spinSpeed: 11,
      boostCharge: 100
    };
    this.blueTop = {
      ...this.blueTop,
      x: cx + 18,
      y: cy + this.maxRingRadius * 0.42,
      vx: 0,
      vy: 0,
      spinSpeed: 11,
      boostCharge: 100
    };
    this.powerOrb.active = false;
    this.orbTimer = 2.0;
    this.roundBanner = banner;
    this.pauseSec = banner ? 0.65 : 0;
  }

  private fireTurbo(
    top: SpinnerTop,
    foe: SpinnerTop,
    ix: number,
    iy: number,
    color: string
  ): void {
    if (top.boostCharge < 60) return;
    top.boostCharge = 0;
    top.spinSpeed = 24;
    let dx = ix;
    let dy = iy;
    if (Math.hypot(dx, dy) < 0.2) {
      dx = foe.x - top.x;
      dy = foe.y - top.y;
    }
    const d = Math.hypot(dx, dy) || 1;
    top.vx += (dx / d) * 7.8;
    top.vy += (dy / d) * 7.8;
    spawnBurstParticles(this.particles, top.x, top.y, color, 12, 1.0);
    this.scoreService.playSound('punch');
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.032, Math.max(0.004, (now - this.lastTimestamp) / 1000));
    this.lastTimestamp = now;

    if (this.started && !this.winner) {
      if (this.onlineEnabled && !this.onlineHost) {
        // Guest animates spinners smoothly and renders Host physics snapshots
      } else {
        if (this.pauseSec > 0) {
          this.pauseSec -= dt;
          if (this.pauseSec <= 0) {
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

    // Idle spin visual even before start
    this.redTop.spinAngle += this.redTop.spinSpeed * dt;
    this.blueTop.spinAngle += this.blueTop.spinSpeed * dt;

    this.draw(dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private broadcastHostState(): void {
    if (!this.onlineEnabled || !this.onlineHost || !this.online.isConnected) return;
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const rr = this.maxRingRadius || 120;
    this.online.send({
      t: 'sp',
      rx: Number(((this.redTop.x - cx) / rr).toFixed(3)),
      ry: Number(((this.redTop.y - cy) / rr).toFixed(3)),
      rss: Math.round(this.redTop.spinSpeed),
      rc: Math.round(this.redTop.boostCharge),
      bx: Number(((this.blueTop.x - cx) / rr).toFixed(3)),
      by: Number(((this.blueTop.y - cy) / rr).toFixed(3)),
      bss: Math.round(this.blueTop.spinSpeed),
      ar: Number((this.activeRingRadius / rr).toFixed(3)),
      oa: this.powerOrb.active ? 1 : 0,
      ox: Number(((this.powerOrb.x - cx) / rr).toFixed(3)),
      oy: Number(((this.powerOrb.y - cy) / rr).toFixed(3)),
      rs: this.redScore,
      bs: this.blueScore,
      bn: this.roundBanner,
      w: this.winner
    });
  }

  private handleOnlinePacket(pkt: any): void {
    if (!this.onlineEnabled) return;
    if (this.onlineHost) {
      if (pkt.t === 'sp_in') {
        this.remoteGuestStick = { vx: Number(pkt.vx) || 0, vy: Number(pkt.vy) || 0 };
      } else if (pkt.t === 'sp_turbo' && this.started && !this.winner && this.pauseSec <= 0) {
        this.fireTurbo(
          this.redTop,
          this.blueTop,
          Number(pkt.vx) || 0,
          Number(pkt.vy) || 0,
          '#e54858'
        );
      }
      return;
    }

    if (pkt.t === 'sp') {
      if (!this.started && !pkt.w) {
        this.started = true;
        this.playingStateChange.emit(true);
      }
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const rr = this.maxRingRadius || 120;
      this.redTop.x = cx + Number(pkt.rx) * rr;
      this.redTop.y = cy + Number(pkt.ry) * rr;
      this.redTop.spinSpeed = Number(pkt.rss) || 11;
      this.redTop.boostCharge = Number(pkt.rc) || 0;
      this.blueTop.x = cx + Number(pkt.bx) * rr;
      this.blueTop.y = cy + Number(pkt.by) * rr;
      this.blueTop.spinSpeed = Number(pkt.bss) || 11;
      this.activeRingRadius = Number(pkt.ar) * rr;
      this.powerOrb.active = Boolean(pkt.oa);
      this.powerOrb.x = cx + Number(pkt.ox) * rr;
      this.powerOrb.y = cy + Number(pkt.oy) * rr;
      this.redScore = Number(pkt.rs) || 0;
      this.blueScore = Number(pkt.bs) || 0;
      this.roundBanner = String(pkt.bn || '');
      if (pkt.w && !this.winner) {
        this.winner = pkt.w;
        this.playingStateChange.emit(false);
        this.matchFinished.emit({ winner: pkt.w, gameId: 'spinner-war' });
      }
    }
  }

  private stepRound(dt: number): void {
    const scale = dt * 60;
    // Shrink hazard boundary slowly to force close-quarters clashes
    this.activeRingRadius = Math.max(this.maxRingRadius * 0.56, this.activeRingRadius - 3.6 * dt);

    // Recharge boost + settle spin speed
    for (const top of [this.redTop, this.blueTop]) {
      top.boostCharge = Math.min(100, top.boostCharge + 38 * dt);
      top.spinSpeed = Math.max(11, top.spinSpeed - 6 * dt);
    }

    // Blue steering
    let bx = this.blueStick.vecX;
    let by = this.blueStick.vecY;
    if (this.keys.has('arrowleft')) bx -= 1;
    if (this.keys.has('arrowright')) bx += 1;
    if (this.keys.has('arrowup')) by -= 1;
    if (this.keys.has('arrowdown')) by += 1;
    const bm = Math.hypot(bx, by);
    if (bm > 1) { bx /= bm; by /= bm; }
    this.blueTop.vx += bx * 0.48 * scale;
    this.blueTop.vy += by * 0.48 * scale;

    // Red steering (AI or manual)
    let rx = 0;
    let ry = 0;
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    if (this.aiEnabled) {
      const centerDist = Math.hypot(this.redTop.x - cx, this.redTop.y - cy);
      if (centerDist > this.activeRingRadius * 0.72) {
        rx = (cx - this.redTop.x) / (centerDist || 1);
        ry = (cy - this.redTop.y) / (centerDist || 1);
      } else {
        const tx = this.powerOrb.active ? this.powerOrb.x : this.blueTop.x;
        const ty = this.powerOrb.active ? this.powerOrb.y : this.blueTop.y;
        const d = Math.hypot(tx - this.redTop.x, ty - this.redTop.y) || 1;
        rx = (tx - this.redTop.x) / d;
        ry = (ty - this.redTop.y) / d;
        if (this.redTop.boostCharge >= 95 && Math.random() < 0.05) {
          this.fireTurbo(this.redTop, this.blueTop, rx, ry, '#e54858');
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
      const rm = Math.hypot(rx, ry);
      if (rm > 1) { rx /= rm; ry /= rm; }
    }
    this.redTop.vx += rx * 0.48 * scale;
    this.redTop.vy += ry * 0.48 * scale;

    // Integrate movement
    for (const top of [this.redTop, this.blueTop]) {
      top.x += top.vx * scale;
      top.y += top.vy * scale;
      top.vx *= Math.pow(0.925, scale);
      top.vy *= Math.pow(0.925, scale);
    }

    // Power orb spawning & collection
    if (!this.powerOrb.active) {
      this.orbTimer -= dt;
      if (this.orbTimer <= 0) {
        const angle = Math.random() * Math.PI * 2;
        const dist = Math.random() * this.activeRingRadius * 0.55;
        this.powerOrb = {
          x: cx + Math.cos(angle) * dist,
          y: cy + Math.sin(angle) * dist,
          active: true,
          pulse: 0
        };
      }
    } else {
      this.powerOrb.pulse += dt * 5;
      for (const top of [this.redTop, this.blueTop]) {
        if (Math.hypot(top.x - this.powerOrb.x, top.y - this.powerOrb.y) < top.radius + 11) {
          top.boostCharge = 100;
          top.spinSpeed = 24;
          spawnBurstParticles(this.particles, this.powerOrb.x, this.powerOrb.y, '#f3d28e', 14, 1.0);
          this.scoreService.playSound('coin');
          this.powerOrb.active = false;
          this.orbTimer = 3.5;
          break;
        }
      }
    }

    // Spinner clash! High elasticity & sparks
    const dx = this.blueTop.x - this.redTop.x;
    const dy = this.blueTop.y - this.redTop.y;
    const minDist = this.redTop.radius + this.blueTop.radius;
    const dist = Math.hypot(dx, dy);
    if (dist < minDist) {
      const nx = dist > 0.001 ? dx / dist : 0;
      const ny = dist > 0.001 ? dy / dist : 1;
      const overlap = minDist - dist;
      this.redTop.x -= nx * (overlap * 0.5 + 1);
      this.redTop.y -= ny * (overlap * 0.5 + 1);
      this.blueTop.x += nx * (overlap * 0.5 + 1);
      this.blueTop.y += ny * (overlap * 0.5 + 1);

      const redKick = 4.6 + (this.redTop.spinSpeed - 11) * 0.34;
      const blueKick = 4.6 + (this.blueTop.spinSpeed - 11) * 0.34;
      this.blueTop.vx += nx * redKick;
      this.blueTop.vy += ny * redKick;
      this.redTop.vx -= nx * blueKick;
      this.redTop.vy -= ny * blueKick;

      spawnBurstParticles(
        this.particles,
        (this.redTop.x + this.blueTop.x) * 0.5,
        (this.redTop.y + this.blueTop.y) * 0.5,
        '#f3d28e',
        16,
        1.15
      );
      this.scoreService.playSound('bounce');
    }

    // Ring KO check
    const redOut = Math.hypot(this.redTop.x - cx, this.redTop.y - cy) > this.activeRingRadius - this.redTop.radius * 0.25;
    const blueOut = Math.hypot(this.blueTop.x - cx, this.blueTop.y - cy) > this.activeRingRadius - this.blueTop.radius * 0.25;

    if (redOut && !blueOut) {
      this.awardRound('blue');
    } else if (blueOut && !redOut) {
      this.awardRound('red');
    } else if (redOut && blueOut) {
      this.resetRound('CLASH DRAW!');
    }
  }

  private awardRound(scorer: CupSide): void {
    const loser = scorer === 'red' ? this.blueTop : this.redTop;
    spawnBurstParticles(this.particles, loser.x, loser.y, scorer === 'red' ? '#e54858' : '#4aa3df', 26, 1.4);
    this.scoreService.playSound('goal');

    if (scorer === 'red') {
      this.redScore += 1;
    } else {
      this.blueScore += 1;
    }

    if (this.redScore >= this.targetScore || this.blueScore >= this.targetScore) {
      this.winner = this.redScore >= this.targetScore ? 'red' : 'blue';
      this.playingStateChange.emit(false);
      this.matchFinished.emit({ winner: this.winner, gameId: 'spinner-war' });
      if (this.onlineEnabled && this.onlineHost) {
        this.broadcastHostState();
      }
      return;
    }

    this.resetRound(scorer === 'red' ? 'RED KNOCKOUT!' : 'BLUE KNOCKOUT!');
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

    // Outer max ring ghost
    ctx.strokeStyle = 'rgba(205, 164, 94, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, this.maxRingRadius, 0, Math.PI * 2);
    ctx.stroke();

    // Active Warm Espresso Bowl Stage
    const arenaGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, this.activeRingRadius);
    arenaGrad.addColorStop(0, '#241e15');
    arenaGrad.addColorStop(0.75, '#15120c');
    arenaGrad.addColorStop(1, '#2b1912');
    ctx.fillStyle = arenaGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, this.activeRingRadius, 0, Math.PI * 2);
    ctx.fill();

    drawKuberaCenterWatermark(ctx, cx, cy, this.activeRingRadius * 0.85, 0.14);

    // Shrinking Kubera Gold Hazard Wall
    ctx.save();
    ctx.shadowColor = '#cda45e';
    ctx.shadowBlur = 16;
    ctx.strokeStyle = '#f3d28e';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, this.activeRingRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const isGuest = this.onlineEnabled && !this.onlineHost;
    const vx = (x: number) => (isGuest ? w - x : x);
    const vy = (y: number) => (isGuest ? h - y : y);

    // Power Orb
    if (this.powerOrb.active) {
      const r = 8 + Math.sin(this.powerOrb.pulse) * 2;
      ctx.save();
      ctx.shadowColor = '#cda45e';
      ctx.shadowBlur = 14;
      ctx.fillStyle = '#f3d28e';
      ctx.beginPath();
      ctx.arc(vx(this.powerOrb.x), vy(this.powerOrb.y), r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Spinners
    this.drawSpinner(ctx, { ...this.redTop, x: vx(this.redTop.x), y: vy(this.redTop.y) }, '#e54858', '#fda4af');
    this.drawSpinner(ctx, { ...this.blueTop, x: vx(this.blueTop.x), y: vy(this.blueTop.y) }, '#4aa3df', '#bae6fd');

    tickAndDrawParticles(ctx, this.particles, dt);
  }

  private drawSpinner(
    ctx: CanvasRenderingContext2D,
    top: SpinnerTop,
    color: string,
    glow: string
  ): void {
    ctx.save();
    ctx.translate(top.x, top.y);
    ctx.rotate(top.spinAngle);

    // Turbo trail halo when fast
    if (top.spinSpeed > 15) {
      ctx.strokeStyle = glow;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, top.radius + 5, 0, Math.PI * 1.4);
      ctx.stroke();
    }

    // 4-blade metallic spinner ring
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = color;
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate((Math.PI * 0.5) * i);
      ctx.beginPath();
      ctx.moveTo(4, -6);
      ctx.lineTo(top.radius, -2);
      ctx.lineTo(top.radius, 5);
      ctx.lineTo(4, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Core disc
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#0c0b09';
    ctx.beginPath();
    ctx.arc(0, 0, top.radius * 0.56, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, top.radius * 0.28, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}
