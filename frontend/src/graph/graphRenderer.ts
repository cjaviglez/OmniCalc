import type {
  CompiledExpression,
  EvalContext,
  GraphSettings,
  GraphViewport,
  LineStyle,
  PointOfInterest,
} from '../types/math';

export interface TraceState {
  x: number;
  y: number;
  color: string;
  exprId: string;
}

export interface RenderOptions {
  width: number;
  height: number;
  dpr: number;
  viewport: GraphViewport;
  settings: GraphSettings;
  theme: 'light' | 'dark';
  compiled: CompiledExpression[];
  evalCtx: EvalContext;
  pois: PointOfInterest[];
  hoveredPoiId: string | null;
  pinnedPoiIds: Set<string>;
  trace: TraceState | null;
}

export function worldToScreenX(x: number, vp: GraphViewport, width: number): number {
  return ((x - vp.xMin) / (vp.xMax - vp.xMin)) * width;
}

export function worldToScreenY(y: number, vp: GraphViewport, height: number): number {
  return ((vp.yMax - y) / (vp.yMax - vp.yMin)) * height;
}

export function screenToWorldX(px: number, vp: GraphViewport, width: number): number {
  return vp.xMin + (px / width) * (vp.xMax - vp.xMin);
}

export function screenToWorldY(py: number, vp: GraphViewport, height: number): number {
  return vp.yMax - (py / height) * (vp.yMax - vp.yMin);
}

function niceStep(range: number, targetTicks: number): number {
  const rough = range / Math.max(1, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm < 1.5) return mag;
  if (norm < 3.5) return 2 * mag;
  if (norm < 7.5) return 5 * mag;
  return 10 * mag;
}

function nicePiStep(range: number, targetTicks: number): number {
  const candidates = [
    Math.PI / 12,
    Math.PI / 6,
    Math.PI / 4,
    Math.PI / 2,
    Math.PI,
    2 * Math.PI,
    4 * Math.PI,
    8 * Math.PI,
  ];
  const rough = range / Math.max(1, targetTicks);
  for (const c of candidates) {
    if (c >= rough * 0.75) return c;
  }
  return niceStep(range / Math.PI, targetTicks) * Math.PI;
}

export function formatCoord(val: number, piMode = false): string {
  if (Math.abs(val) < 1e-9) return '0';
  if (piMode) {
    const ratio = val / Math.PI;
    const denomOptions = [1, 2, 3, 4, 6, 12];
    for (const d of denomOptions) {
      const n = Math.round(ratio * d);
      if (n !== 0 && Math.abs(ratio - n / d) < 1e-4) {
        const sign = n < 0 ? '−' : '';
        const absN = Math.abs(n);
        if (d === 1) return absN === 1 ? `${sign}π` : `${sign}${absN}π`;
        return absN === 1 ? `${sign}π/${d}` : `${sign}${absN}π/${d}`;
      }
    }
  }
  const abs = Math.abs(val);
  if (abs >= 1e6 || (abs > 0 && abs < 1e-4)) {
    return val.toExponential(2);
  }
  return Number(val.toFixed(3)).toString();
}

function applyLineDash(ctx: CanvasRenderingContext2D, style: LineStyle): void {
  if (style === 'dashed') ctx.setLineDash([8, 6]);
  else if (style === 'dotted') ctx.setLineDash([2.5, 5]);
  else ctx.setLineDash([]);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawGridAndAxes(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
  const { width, height, viewport: vp, settings, theme } = opts;
  const isDark = theme === 'dark';

  // Background
  ctx.fillStyle = isDark ? '#111318' : '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const xSpan = vp.xMax - vp.xMin;
  const ySpan = vp.yMax - vp.yMin;
  const xStep = settings.piGrid
    ? nicePiStep(xSpan, Math.max(4, width / 95))
    : niceStep(xSpan, Math.max(4, width / 68));
  const yStep = niceStep(ySpan, Math.max(4, height / 85));

  const minorDivs = settings.piGrid ? 4 : 5;
  const xMinor = xStep / minorDivs;
  const yMinor = yStep / minorDivs;

  // Minor grid
  if (settings.showGrid && settings.showMinorGrid) {
    ctx.beginPath();
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.045)' : 'rgba(24,24,27,0.055)';
    ctx.lineWidth = 1;
    const xStartM = Math.floor(vp.xMin / xMinor) * xMinor;
    for (let x = xStartM; x <= vp.xMax + xMinor * 0.5; x += xMinor) {
      const px = Math.round(worldToScreenX(x, vp, width)) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    const yStartM = Math.floor(vp.yMin / yMinor) * yMinor;
    for (let y = yStartM; y <= vp.yMax + yMinor * 0.5; y += yMinor) {
      const py = Math.round(worldToScreenY(y, vp, height)) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
  }

  // Major grid
  if (settings.showGrid) {
    ctx.beginPath();
    ctx.strokeStyle = isDark
      ? settings.highContrast
        ? 'rgba(255,255,255,0.18)'
        : 'rgba(255,255,255,0.1)'
      : settings.highContrast
        ? 'rgba(24,24,27,0.2)'
        : 'rgba(24,24,27,0.12)';
    ctx.lineWidth = 1;
    const xStart = Math.floor(vp.xMin / xStep) * xStep;
    for (let x = xStart; x <= vp.xMax + xStep * 0.5; x += xStep) {
      const px = Math.round(worldToScreenX(x, vp, width)) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    const yStart = Math.floor(vp.yMin / yStep) * yStep;
    for (let y = yStart; y <= vp.yMax + yStep * 0.5; y += yStep) {
      const py = Math.round(worldToScreenY(y, vp, height)) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
  }

  // Axes
  const originX = worldToScreenX(0, vp, width);
  const originY = worldToScreenY(0, vp, height);
  const axisColor = isDark
    ? settings.highContrast
      ? '#f4f4f5'
      : '#a1a1aa'
    : settings.highContrast
      ? '#09090b'
      : '#3f3f46';

  if (settings.showAxes) {
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = settings.highContrast ? 2 : 1.5;
    ctx.beginPath();
    if (originY >= -2 && originY <= height + 2) {
      ctx.moveTo(0, originY);
      ctx.lineTo(width, originY);
    }
    if (originX >= -2 && originX <= width + 2) {
      ctx.moveTo(originX, 0);
      ctx.lineTo(originX, height);
    }
    ctx.stroke();

    // Axis arrows
    if (settings.showArrows) {
      ctx.fillStyle = axisColor;
      const aSize = 7;
      if (originY >= 8 && originY <= height - 8) {
        // Right arrow
        ctx.beginPath();
        ctx.moveTo(width - 2, originY);
        ctx.lineTo(width - 2 - aSize, originY - 4);
        ctx.lineTo(width - 2 - aSize, originY + 4);
        ctx.closePath();
        ctx.fill();
        // Left arrow
        ctx.beginPath();
        ctx.moveTo(2, originY);
        ctx.lineTo(2 + aSize, originY - 4);
        ctx.lineTo(2 + aSize, originY + 4);
        ctx.closePath();
        ctx.fill();
      }
      if (originX >= 8 && originX <= width - 8) {
        // Top arrow
        ctx.beginPath();
        ctx.moveTo(originX, 2);
        ctx.lineTo(originX - 4, 2 + aSize);
        ctx.lineTo(originX + 4, 2 + aSize);
        ctx.closePath();
        ctx.fill();
        // Bottom arrow
        ctx.beginPath();
        ctx.moveTo(originX, height - 2);
        ctx.lineTo(originX - 4, height - 2 - aSize);
        ctx.lineTo(originX + 4, height - 2 - aSize);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // Axis tick labels (smart edge-clamping like Desmos)
  if (settings.showAxisNumbers) {
    ctx.font = `500 ${settings.highContrast ? 13 : 11.5}px "JetBrains Mono", monospace`;
    const labelColor = isDark ? '#d4d4d8' : '#3f3f46';
    const haloColor = isDark ? 'rgba(17,19,24,0.88)' : 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = haloColor;
    ctx.fillStyle = labelColor;

    // X labels
    const xLabelY = Math.min(height - 10, Math.max(18, originY + 15));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const xStart = Math.floor(vp.xMin / xStep) * xStep;
    for (let x = xStart; x <= vp.xMax + xStep * 0.5; x += xStep) {
      if (Math.abs(x) < xStep * 1e-4) continue;
      const px = worldToScreenX(x, vp, width);
      if (px < 18 || px > width - 18) continue;
      const text = formatCoord(x, settings.piGrid);
      ctx.strokeText(text, px, xLabelY);
      ctx.fillText(text, px, xLabelY);
    }

    // Y labels
    const clampedX = Math.min(width - 10, Math.max(36, originX - 8));
    ctx.textAlign = originX < 40 ? 'left' : 'right';
    const yTextX = originX < 40 ? 8 : clampedX;
    const yStart = Math.floor(vp.yMin / yStep) * yStep;
    for (let y = yStart; y <= vp.yMax + yStep * 0.5; y += yStep) {
      if (Math.abs(y) < yStep * 1e-4) continue;
      const py = worldToScreenY(y, vp, height);
      if (py < 14 || py > height - 14) continue;
      const text = formatCoord(y, false);
      ctx.strokeText(text, yTextX, py);
      ctx.fillText(text, yTextX, py);
    }

    // Origin '0'
    if (originX >= 14 && originX <= width - 14 && originY >= 14 && originY <= height - 14) {
      ctx.textAlign = 'right';
      ctx.strokeText('0', originX - 7, originY + 13);
      ctx.fillText('0', originX - 7, originY + 13);
    }
  }
}

function drawExplicitCurve(
  ctx: CanvasRenderingContext2D,
  curve: CompiledExpression,
  opts: RenderOptions
): void {
  const { width, height, viewport: vp, evalCtx, settings } = opts;
  const fn = curve.evalExplicit;
  if (!fn) return;

  // Shade definite integral area underneath curve first
  if (curve.kind === 'definite_integral' && curve.integralBounds) {
    const a = curve.integralBounds.lower(evalCtx);
    const b = curve.integralBounds.upper(evalCtx);
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) > 1e-9) {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const visLo = Math.max(lo, vp.xMin);
      const visHi = Math.min(hi, vp.xMax);
      const yAxisPx = worldToScreenY(0, vp, height);

      if (visHi > visLo) {
        const steps = Math.max(80, Math.round(((visHi - visLo) / (vp.xMax - vp.xMin)) * width * 0.8));
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(worldToScreenX(visLo, vp, width), yAxisPx);
        for (let i = 0; i <= steps; i++) {
          const x = visLo + ((visHi - visLo) * i) / steps;
          const y = fn(x, evalCtx);
          if (Number.isFinite(y)) {
            const clampedPy = Math.max(-height, Math.min(height * 2, worldToScreenY(y, vp, height)));
            ctx.lineTo(worldToScreenX(x, vp, width), clampedPy);
          }
        }
        ctx.lineTo(worldToScreenX(visHi, vp, width), yAxisPx);
        ctx.closePath();
        ctx.fillStyle = hexToRgba(curve.color, opts.theme === 'dark' ? 0.28 : 0.2);
        ctx.fill();

        // Crisp vertical dashed boundary lines at a and b
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = hexToRgba(curve.color, 0.75);
        ctx.lineWidth = 1.5;
        for (const bound of [lo, hi]) {
          const bx = worldToScreenX(bound, vp, width);
          const by = fn(bound, evalCtx);
          if (bx >= -10 && bx <= width + 10 && Number.isFinite(by)) {
            ctx.beginPath();
            ctx.moveTo(bx, yAxisPx);
            ctx.lineTo(bx, worldToScreenY(by, vp, height));
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
  }

  // Draw the smooth curve itself
  const stepPx = 1.25;
  const nSteps = Math.ceil(width / stepPx);
  const ySpan = vp.yMax - vp.yMin;
  const maxJumpPx = height * 1.15;

  ctx.save();
  ctx.strokeStyle = curve.color;
  ctx.lineWidth = settings.highContrast ? 3.2 : 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  applyLineDash(ctx, curve.lineStyle);

  ctx.beginPath();
  let penDown = false;
  let prevPy = 0;
  let prevY = 0;

  for (let i = 0; i <= nSteps; i++) {
    const px = i * stepPx;
    const x = screenToWorldX(px, vp, width);
    const y = fn(x, evalCtx);

    if (!Number.isFinite(y) || Math.abs(y) > Math.max(1e7, ySpan * 1000)) {
      penDown = false;
      continue;
    }

    const py = worldToScreenY(y, vp, height);
    if (penDown) {
      // Detect vertical asymptotes (huge opposite-sign jump, e.g. tan(x), 1/x)
      const jump = Math.abs(py - prevPy);
      const signFlipHuge = prevY * y < 0 && jump > height * 0.65;
      if (jump > maxJumpPx || signFlipHuge) {
        penDown = false;
      }
    }

    if (!penDown) {
      ctx.moveTo(px, py);
      penDown = true;
    } else {
      ctx.lineTo(px, py);
    }
    prevPy = py;
    prevY = y;
  }
  ctx.stroke();
  ctx.restore();

  if (curve.tableXs && curve.tableXs.length > 0) {
    ctx.save();
    for (const tx of curve.tableXs) {
      if (!Number.isFinite(tx)) continue;
      const ty = fn(tx, evalCtx);
      if (!Number.isFinite(ty)) continue;
      const px = worldToScreenX(tx, vp, width);
      const py = worldToScreenY(ty, vp, height);
      if (px < -12 || px > width + 12 || py < -12 || py > height + 12) continue;
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fillStyle = curve.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = opts.theme === 'dark' ? '#111318' : '#ffffff';
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawImplicitOrInequality(
  ctx: CanvasRenderingContext2D,
  curve: CompiledExpression,
  opts: RenderOptions
): void {
  const { width, height, viewport: vp, evalCtx, settings } = opts;
  const fn = curve.evalImplicit;
  if (!fn) return;

  const isIneq = curve.kind === 'inequality';
  const cellPx = isIneq ? 7 : 6;
  const cols = Math.ceil(width / cellPx);
  const rows = Math.ceil(height / cellPx);

  const grid = new Float64Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) {
    const wy = screenToWorldY(r * cellPx, vp, height);
    const rowOff = r * (cols + 1);
    for (let c = 0; c <= cols; c++) {
      const wx = screenToWorldX(c * cellPx, vp, width);
      grid[rowOff + c] = fn(wx, wy, evalCtx);
    }
  }

  // Inequality region shading
  if (isIneq && curve.ineqOp) {
    ctx.save();
    ctx.fillStyle = hexToRgba(curve.color, opts.theme === 'dark' ? 0.22 : 0.16);
    const op = curve.ineqOp;
    const satisfies = (v: number) => {
      if (!Number.isFinite(v)) return false;
      if (op === '<') return v < 0;
      if (op === '<=') return v <= 0;
      if (op === '>') return v > 0;
      return v >= 0;
    };
    for (let r = 0; r < rows; r++) {
      const rowOff = r * (cols + 1);
      for (let c = 0; c < cols; c++) {
        const v0 = grid[rowOff + c];
        const v1 = grid[rowOff + c + 1];
        const v2 = grid[rowOff + cols + 1 + c];
        const v3 = grid[rowOff + cols + 1 + c + 1];
        if (satisfies(v0) && satisfies(v1) && satisfies(v2) && satisfies(v3)) {
          ctx.fillRect(c * cellPx, r * cellPx, cellPx + 0.5, cellPx + 0.5);
        } else if (satisfies((v0 + v1 + v2 + v3) * 0.25)) {
          ctx.fillRect(c * cellPx, r * cellPx, cellPx, cellPx);
        }
      }
    }
    ctx.restore();
  }

  // Marching squares boundary contour (F(x, y) = 0)
  ctx.save();
  ctx.strokeStyle = curve.color;
  ctx.lineWidth = settings.highContrast ? 3 : 2.35;
  ctx.lineCap = 'round';
  if (isIneq && (curve.ineqOp === '<' || curve.ineqOp === '>')) {
    ctx.setLineDash([7, 5]);
  } else {
    applyLineDash(ctx, curve.lineStyle);
  }

  const interp = (a: number, b: number) => {
    const denom = a - b;
    if (Math.abs(denom) < 1e-12) return 0.5;
    return Math.max(0, Math.min(1, a / denom));
  };

  ctx.beginPath();
  for (let r = 0; r < rows; r++) {
    const y0 = r * cellPx;
    const y1 = y0 + cellPx;
    const off0 = r * (cols + 1);
    const off1 = (r + 1) * (cols + 1);

    for (let c = 0; c < cols; c++) {
      const tl = grid[off0 + c];
      const tr = grid[off0 + c + 1];
      const bl = grid[off1 + c];
      const br = grid[off1 + c + 1];

      if (!Number.isFinite(tl) || !Number.isFinite(tr) || !Number.isFinite(bl) || !Number.isFinite(br)) {
        continue;
      }

      const idx =
        (tl > 0 ? 8 : 0) |
        (tr > 0 ? 4 : 0) |
        (br > 0 ? 2 : 0) |
        (bl > 0 ? 1 : 0);

      if (idx === 0 || idx === 15) continue;

      const x0 = c * cellPx;
      const x1 = x0 + cellPx;
      const pts: Array<[number, number]> = [];

      if ((tl > 0) !== (tr > 0)) pts.push([x0 + interp(tl, tr) * cellPx, y0]);
      if ((tr > 0) !== (br > 0)) pts.push([x1, y0 + interp(tr, br) * cellPx]);
      if ((bl > 0) !== (br > 0)) pts.push([x0 + interp(bl, br) * cellPx, y1]);
      if ((tl > 0) !== (bl > 0)) pts.push([x0, y0 + interp(tl, bl) * cellPx]);

      if (pts.length >= 2) {
        ctx.moveTo(pts[0][0], pts[0][1]);
        ctx.lineTo(pts[1][0], pts[1][1]);
        if (pts.length === 4) {
          ctx.moveTo(pts[2][0], pts[2][1]);
          ctx.lineTo(pts[3][0], pts[3][1]);
        }
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawPolarCurve(
  ctx: CanvasRenderingContext2D,
  curve: CompiledExpression,
  opts: RenderOptions
): void {
  const { width, height, viewport: vp, evalCtx, settings } = opts;
  const fn = curve.evalPolar;
  if (!fn) return;

  const steps = 720;
  const maxTheta = Math.PI * 4;
  ctx.save();
  ctx.strokeStyle = curve.color;
  ctx.lineWidth = settings.highContrast ? 3 : 2.4;
  applyLineDash(ctx, curve.lineStyle);
  ctx.beginPath();
  let penDown = false;
  for (let i = 0; i <= steps; i++) {
    const theta = (maxTheta * i) / steps;
    const r = fn(theta, evalCtx);
    if (!Number.isFinite(r) || Math.abs(r) > 1e5) {
      penDown = false;
      continue;
    }
    const px = worldToScreenX(r * Math.cos(theta), vp, width);
    const py = worldToScreenY(r * Math.sin(theta), vp, height);
    if (!penDown) {
      ctx.moveTo(px, py);
      penDown = true;
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawParametricCurve(
  ctx: CanvasRenderingContext2D,
  curve: CompiledExpression,
  opts: RenderOptions
): void {
  const { width, height, viewport: vp, evalCtx, settings } = opts;
  const fn = curve.evalParametric;
  if (!fn) return;

  const [tMin, tMax] = curve.paramRange ?? [0, Math.PI * 2];
  const steps = 500;
  ctx.save();
  ctx.strokeStyle = curve.color;
  ctx.lineWidth = settings.highContrast ? 3 : 2.4;
  applyLineDash(ctx, curve.lineStyle);
  ctx.beginPath();
  let penDown = false;
  for (let i = 0; i <= steps; i++) {
    const t = tMin + ((tMax - tMin) * i) / steps;
    const [x, y] = fn(t, evalCtx);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      penDown = false;
      continue;
    }
    const px = worldToScreenX(x, vp, width);
    const py = worldToScreenY(y, vp, height);
    if (!penDown) {
      ctx.moveTo(px, py);
      penDown = true;
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawPoint(
  ctx: CanvasRenderingContext2D,
  curve: CompiledExpression,
  opts: RenderOptions
): void {
  const { width, height, viewport: vp, evalCtx } = opts;
  if (!curve.evalPoint) return;
  const [x, y] = curve.evalPoint(evalCtx);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const px = worldToScreenX(x, vp, width);
  const py = worldToScreenY(y, vp, height);

  ctx.save();
  ctx.beginPath();
  ctx.arc(px, py, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = curve.color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = opts.theme === 'dark' ? '#111318' : '#ffffff';
  ctx.stroke();
  drawCoordPill(ctx, px, py - 14, `(${formatCoord(x, opts.settings.piGrid)}, ${formatCoord(y)})`, opts.theme);
  ctx.restore();
}

function drawCoordPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  theme: 'light' | 'dark'
): void {
  ctx.save();
  ctx.font = '600 11.5px "JetBrains Mono", monospace';
  const metrics = ctx.measureText(text);
  const padX = 8;
  const boxW = metrics.width + padX * 2;
  const boxH = 22;
  const bx = x - boxW / 2;
  const by = y - boxH;

  ctx.shadowColor = 'rgba(0,0,0,0.14)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;

  ctx.fillStyle = theme === 'dark' ? '#27272a' : '#ffffff';
  ctx.strokeStyle = theme === 'dark' ? '#3f3f46' : '#e4e4e7';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 6);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.stroke();

  ctx.fillStyle = theme === 'dark' ? '#fafafa' : '#18181b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, by + boxH / 2 + 0.5);
  ctx.restore();
}

function drawPoisAndTrace(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
  const { width, height, viewport: vp, pois, hoveredPoiId, pinnedPoiIds, trace, theme, settings } = opts;

  for (const poi of pois) {
    const px = worldToScreenX(poi.x, vp, width);
    const py = worldToScreenY(poi.y, vp, height);
    if (px < -10 || px > width + 10 || py < -10 || py > height + 10) continue;

    const isPinned = pinnedPoiIds.has(poi.id);
    const isHovered = hoveredPoiId === poi.id;

    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, isHovered || isPinned ? 5.5 : 4.2, 0, Math.PI * 2);
    ctx.fillStyle = isHovered || isPinned ? poi.color : theme === 'dark' ? '#71717a' : '#a1a1aa';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = theme === 'dark' ? '#111318' : '#ffffff';
    ctx.stroke();
    ctx.restore();

    if (isHovered || isPinned) {
      drawCoordPill(
        ctx,
        px,
        py - 10,
        `(${formatCoord(poi.x, settings.piGrid)}, ${formatCoord(poi.y)})`,
        theme
      );
    }
  }

  if (trace) {
    const px = worldToScreenX(trace.x, vp, width);
    const py = worldToScreenY(trace.y, vp, height);
    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fillStyle = trace.color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = theme === 'dark' ? '#111318' : '#ffffff';
    ctx.stroke();
    drawCoordPill(
      ctx,
      px,
      py - 12,
      `(${formatCoord(trace.x, settings.piGrid)}, ${formatCoord(trace.y)})`,
      theme
    );
    ctx.restore();
  }
}

export function renderGraph(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
  ctx.save();
  ctx.scale(opts.dpr, opts.dpr);
  drawGridAndAxes(ctx, opts);

  for (const item of opts.compiled) {
    if (!item.visible) continue;
    switch (item.kind) {
      case 'explicit':
      case 'definite_integral':
        drawExplicitCurve(ctx, item, opts);
        break;
      case 'implicit':
      case 'inequality':
        drawImplicitOrInequality(ctx, item, opts);
        break;
      case 'polar':
        drawPolarCurve(ctx, item, opts);
        break;
      case 'parametric':
        drawParametricCurve(ctx, item, opts);
        break;
      case 'point':
        drawPoint(ctx, item, opts);
        break;
      default:
        break;
    }
  }

  drawPoisAndTrace(ctx, opts);
  ctx.restore();
}
