import type {
  CompiledExpression,
  EvalContext,
  GraphViewport,
  PointOfInterest,
} from '../types/math';

function bisectRoot(
  fn: (x: number) => number,
  a: number,
  b: number,
  maxIter = 36
): number | null {
  let fa = fn(a);
  let fb = fn(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
  if (Math.abs(fa) < 1e-10) return a;
  if (Math.abs(fb) < 1e-10) return b;
  if (fa * fb > 0) return null;

  let lo = a;
  let hi = b;
  for (let i = 0; i < maxIter; i++) {
    const mid = 0.5 * (lo + hi);
    const fm = fn(mid);
    if (!Number.isFinite(fm)) return null;
    if (Math.abs(fm) < 1e-10 || Math.abs(hi - lo) < 1e-9) return mid;
    if (fa * fm <= 0) {
      hi = mid;
      fb = fm;
    } else {
      lo = mid;
      fa = fm;
    }
  }
  const res = 0.5 * (lo + hi);
  // Reject vertical asymptote sign flips where |f(mid)| is huge
  const check = fn(res);
  if (!Number.isFinite(check) || Math.abs(check) > 1e-2) return null;
  return res;
}

function goldenSectionExtremum(
  fn: (x: number) => number,
  a: number,
  b: number,
  findMax: boolean,
  maxIter = 34
): number | null {
  const phi = (Math.sqrt(5) - 1) / 2;
  let lo = a;
  let hi = b;
  let c = hi - phi * (hi - lo);
  let d = lo + phi * (hi - lo);
  let fc = fn(c);
  let fd = fn(d);

  for (let i = 0; i < maxIter; i++) {
    if (!Number.isFinite(fc) || !Number.isFinite(fd)) return null;
    const chooseLeft = findMax ? fc > fd : fc < fd;
    if (chooseLeft) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - phi * (hi - lo);
      fc = fn(c);
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + phi * (hi - lo);
      fd = fn(d);
    }
    if (Math.abs(hi - lo) < 1e-8) break;
  }
  const mid = 0.5 * (lo + hi);
  return Number.isFinite(fn(mid)) ? mid : null;
}

function pushUnique(
  list: PointOfInterest[],
  poi: PointOfInterest,
  xTol: number,
  yTol: number
): void {
  const cleanX = Math.abs(poi.x) < 1e-7 ? 0 : poi.x;
  const cleanY = Math.abs(poi.y) < 1e-7 ? 0 : poi.y;
  for (const existing of list) {
    if (
      Math.abs(existing.x - cleanX) < xTol &&
      Math.abs(existing.y - cleanY) < yTol
    ) {
      return;
    }
  }
  list.push({ ...poi, x: cleanX, y: cleanY });
}

/**
 * Compute Desmos-style Points of Interest (roots, y-intercepts, extrema, intersections)
 * for visible explicit curves in the current viewport.
 */
export function findPointsOfInterest(
  compiled: CompiledExpression[],
  viewport: GraphViewport,
  ctx: EvalContext,
  focusedExprId?: string | null
): PointOfInterest[] {
  const explicitCurves = compiled.filter(
    (c) =>
      c.visible &&
      (c.kind === 'explicit' || c.kind === 'definite_integral') &&
      typeof c.evalExplicit === 'function'
  );
  if (explicitCurves.length === 0) return [];

  const { xMin, xMax, yMin, yMax } = viewport;
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;
  if (xSpan <= 0 || ySpan <= 0) return [];

  const samples = 240;
  const dx = xSpan / samples;
  const xTol = xSpan * 0.012;
  const yTol = ySpan * 0.012;
  const pois: PointOfInterest[] = [];

  // Prioritize focused expression (or all visible curves up to 6)
  const targetCurves = focusedExprId
    ? explicitCurves.filter((c) => c.id === focusedExprId)
    : explicitCurves.slice(0, 6);
  const curvesToInspect = targetCurves.length > 0 ? targetCurves : explicitCurves.slice(0, 4);

  const sampledY = new Map<string, number[]>();
  for (const curve of explicitCurves.slice(0, 6)) {
    const ys = new Array<number>(samples + 1);
    for (let i = 0; i <= samples; i++) {
      ys[i] = curve.evalExplicit!(xMin + i * dx, ctx);
    }
    sampledY.set(curve.id, ys);
  }

  // 1. Roots, Y-intercepts, and Local Extrema per curve
  for (const curve of curvesToInspect) {
    const fn = (x: number) => curve.evalExplicit!(x, ctx);
    const ys = sampledY.get(curve.id);
    if (!ys) continue;

    // Y-intercept if 0 is within viewport
    if (xMin <= 0 && xMax >= 0) {
      const y0 = fn(0);
      if (Number.isFinite(y0) && y0 >= yMin && y0 <= yMax) {
        pushUnique(
          pois,
          {
            id: `${curve.id}-yint`,
            x: 0,
            y: y0,
            kind: 'y-intercept',
            exprId: curve.id,
            color: curve.color,
          },
          xTol,
          yTol
        );
      }
    }

    for (let i = 0; i < samples; i++) {
      const x0 = xMin + i * dx;
      const x1 = x0 + dx;
      const y0 = ys[i];
      const y1 = ys[i + 1];

      // Root detection via sign change
      if (Number.isFinite(y0) && Number.isFinite(y1)) {
        if (y0 === 0 || y0 * y1 < 0) {
          const rootX = bisectRoot(fn, x0, x1);
          if (rootX !== null && rootX >= xMin && rootX <= xMax) {
            pushUnique(
              pois,
              {
                id: `${curve.id}-root-${i}`,
                x: rootX,
                y: 0,
                kind: 'root',
                exprId: curve.id,
                color: curve.color,
              },
              xTol,
              yTol
            );
          }
        }
      }

      // Local extrema detection via 3-point discrete peak/trough
      if (i > 0 && i < samples) {
        const yPrev = ys[i - 1];
        const yCurr = ys[i];
        const yNext = ys[i + 1];
        if (Number.isFinite(yPrev) && Number.isFinite(yCurr) && Number.isFinite(yNext)) {
          const isMax = yCurr > yPrev && yCurr > yNext;
          const isMin = yCurr < yPrev && yCurr < yNext;
          if (isMax || isMin) {
            // Avoid false extrema at jumps/asymptotes
            if (Math.abs(yCurr - yPrev) < ySpan * 0.5 && Math.abs(yCurr - yNext) < ySpan * 0.5) {
              const extX = goldenSectionExtremum(fn, xMin + (i - 1) * dx, xMin + (i + 1) * dx, isMax);
              if (extX !== null) {
                const extY = fn(extX);
                if (Number.isFinite(extY) && extY >= yMin && extY <= yMax) {
                  // Also check if extremum touches x-axis (double root like x^2)
                  const kind = Math.abs(extY) < ySpan * 1e-4 ? 'root' : isMax ? 'maximum' : 'minimum';
                  pushUnique(
                    pois,
                    {
                      id: `${curve.id}-ext-${i}`,
                      x: extX,
                      y: kind === 'root' ? 0 : extY,
                      kind,
                      exprId: curve.id,
                      color: curve.color,
                    },
                    xTol,
                    yTol
                  );
                }
              }
            }
          }
        }
      }
    }
  }

  // 2. Curve-to-curve intersections
  const activeList = explicitCurves.slice(0, 6);
  for (let a = 0; a < activeList.length; a++) {
    for (let b = a + 1; b < activeList.length; b++) {
      const ca = activeList[a];
      const cb = activeList[b];
      if (focusedExprId && ca.id !== focusedExprId && cb.id !== focusedExprId) continue;

      const ya = sampledY.get(ca.id)!;
      const yb = sampledY.get(cb.id)!;
      const diffFn = (x: number) => ca.evalExplicit!(x, ctx) - cb.evalExplicit!(x, ctx);

      for (let i = 0; i < samples; i++) {
        const d0 = ya[i] - yb[i];
        const d1 = ya[i + 1] - yb[i + 1];
        if (Number.isFinite(d0) && Number.isFinite(d1) && (d0 === 0 || d0 * d1 < 0)) {
          const ix = bisectRoot(diffFn, xMin + i * dx, xMin + (i + 1) * dx);
          if (ix !== null) {
            const iy = ca.evalExplicit!(ix, ctx);
            if (Number.isFinite(iy) && iy >= yMin && iy <= yMax) {
              pushUnique(
                pois,
                {
                  id: `int-${ca.id}-${cb.id}-${i}`,
                  x: ix,
                  y: iy,
                  kind: 'intersection',
                  exprId: ca.id,
                  otherExprId: cb.id,
                  color: '#52525b',
                },
                xTol,
                yTol
              );
            }
          }
        }
      }
    }
  }

  return pois.slice(0, 60);
}
