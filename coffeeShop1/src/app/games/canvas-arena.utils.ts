export interface CanvasParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  radius: number;
  color: string;
}

export interface CanvasSize {
  width: number;
  height: number;
}

export function syncCanvasToHost(
  canvas: HTMLCanvasElement,
  host: HTMLElement
): CanvasSize {
  const width = Math.max(240, host.clientWidth || 320);
  const height = Math.max(240, host.clientHeight || 420);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  return { width, height };
}

export function clientToCanvasPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    x: clientX - rect.left,
    y: clientY - rect.top
  };
}

export function spawnBurstParticles(
  list: CanvasParticle[],
  x: number,
  y: number,
  color: string,
  count: number = 14,
  speedScale: number = 1
): void {
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
    const speed = (1.6 + Math.random() * 3.8) * speedScale;
    list.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      maxLife: 0.45 + Math.random() * 0.35,
      radius: 2 + Math.random() * 2.8,
      color
    });
  }
}

export function tickAndDrawParticles(
  ctx: CanvasRenderingContext2D,
  list: CanvasParticle[],
  dtSec: number
): void {
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    p.x += p.vx * dtSec * 60;
    p.y += p.vy * dtSec * 60;
    p.vx *= 0.94;
    p.vy *= 0.94;
    p.life -= dtSec / p.maxLife;
    if (p.life <= 0) {
      list.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * (0.4 + p.life * 0.6), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export interface VirtualStickState {
  pointerId: number | null;
  originX: number;
  originY: number;
  vecX: number;
  vecY: number;
  knobX: number;
  knobY: number;
}

export function createStickState(): VirtualStickState {
  return { pointerId: null, originX: 0, originY: 0, vecX: 0, vecY: 0, knobX: 0, knobY: 0 };
}

export function updateStickState(
  stick: VirtualStickState,
  clientX: number,
  clientY: number,
  visualFlip180: boolean
): void {
  const maxDist = 28;
  const rawDx = clientX - stick.originX;
  const rawDy = clientY - stick.originY;
  const dist = Math.hypot(rawDx, rawDy);
  const scale = dist > maxDist ? maxDist / dist : 1;
  stick.vecX = (rawDx * scale) / maxDist;
  stick.vecY = (rawDy * scale) / maxDist;
  const flip = visualFlip180 ? -1 : 1;
  stick.knobX = rawDx * scale * flip;
  stick.knobY = rawDy * scale * flip;
}

/** Draws the Cafe Kubera typographic emblem centered as a low-opacity arena floor watermark. */
export function drawKuberaCenterWatermark(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  size: number,
  alpha: number = 0.14
): void {
  const fontPx = clamp(Math.round(size * 0.2), 14, 30);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#f3d28e';
  ctx.strokeStyle = 'rgba(243, 210, 142, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.font = `700 ${fontPx}px "Playfair Display", Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const ruleHalfW = Math.min(82, size * 0.42);
  ctx.beginPath();
  ctx.moveTo(centerX - ruleHalfW, centerY - fontPx * 0.85);
  ctx.lineTo(centerX + ruleHalfW, centerY - fontPx * 0.85);
  ctx.moveTo(centerX - ruleHalfW, centerY + fontPx * 0.85);
  ctx.lineTo(centerX + ruleHalfW, centerY + fontPx * 0.85);
  ctx.stroke();

  ctx.fillText('CAFE KUBERA', centerX, centerY);
  ctx.restore();
}

export function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
  ctx.fill();
}
