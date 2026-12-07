import { describe, expect, it } from 'vitest';
import { compileExpressionItem } from '../../engine/clientMath';
import { findPointsOfInterest } from '../poiFinder';
import type { ExpressionItem } from '../../types/math';

function makeItem(id: string, latex: string): ExpressionItem {
  return {
    id,
    latex,
    color: '#2563eb',
    visible: true,
    lineStyle: 'solid',
    showDecimal: false,
  };
}

describe('poiFinder', () => {
  it('finds roots, y-intercept, and local minimum of y = x^2 - 4', () => {
    const parabola = compileExpressionItem(makeItem('p1', 'y = x^2 - 4'));
    const pois = findPointsOfInterest(
      [parabola],
      { xMin: -6, xMax: 6, yMin: -6, yMax: 6 },
      { params: {}, angleMode: 'rad', functions: {} }
    );
    const roots = pois.filter((p) => p.kind === 'root').map((p) => p.x).sort((a, b) => a - b);
    expect(roots.length).toBe(2);
    expect(roots[0]).toBeCloseTo(-2, 4);
    expect(roots[1]).toBeCloseTo(2, 4);

    const yint = pois.find((p) => p.kind === 'y-intercept' || p.kind === 'minimum');
    expect(yint).toBeDefined();
    expect(yint!.x).toBeCloseTo(0, 4);
    expect(yint!.y).toBeCloseTo(-4, 4);
  });

  it('finds curve-to-curve intersections between y = x^2 and y = x + 2', () => {
    const c1 = compileExpressionItem(makeItem('c1', 'y = x^2'));
    const c2 = compileExpressionItem(makeItem('c2', 'y = x + 2'));
    const pois = findPointsOfInterest(
      [c1, c2],
      { xMin: -5, xMax: 5, yMin: -2, yMax: 8 },
      { params: {}, angleMode: 'rad', functions: {} }
    );
    const ints = pois
      .filter((p) => p.kind === 'intersection')
      .sort((a, b) => a.x - b.x);
    expect(ints.length).toBe(2);
    expect(ints[0].x).toBeCloseTo(-1, 4);
    expect(ints[0].y).toBeCloseTo(1, 4);
    expect(ints[1].x).toBeCloseTo(2, 4);
    expect(ints[1].y).toBeCloseTo(4, 4);
  });
});
