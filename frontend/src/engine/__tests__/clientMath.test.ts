import { describe, expect, it } from 'vitest';
import { compileExpressionItem, evaluateLocally, numericalIntegrate } from '../clientMath';
import type { ExpressionItem } from '../../types/math';

function makeItem(latex: string): ExpressionItem {
  return {
    id: 'test-1',
    latex,
    color: '#2563eb',
    visible: true,
    lineStyle: 'solid',
    showDecimal: false,
  };
}

describe('clientMath engine', () => {
  it('classifies explicit curves and detects free parameters for Desmos sliders', () => {
    const compiled = compileExpressionItem(makeItem('y = a\\sin(bx + c)'));
    expect(compiled.kind).toBe('explicit');
    expect(compiled.freeParams).toEqual(['a', 'b', 'c']);
    const y = compiled.evalExplicit!(Math.PI / 2, {
      params: { a: 2, b: 1, c: 0 },
      angleMode: 'rad',
      functions: {},
    });
    expect(y).toBeCloseTo(2, 6);
  });

  it('classifies implicit curves, inequalities, polar, parametric, and points', () => {
    expect(compileExpressionItem(makeItem('x^2 + y^2 = 25')).kind).toBe('implicit');
    const ineq = compileExpressionItem(makeItem('y > x^2 - 2'));
    expect(ineq.kind).toBe('inequality');
    expect(ineq.ineqOp).toBe('>');
    expect(compileExpressionItem(makeItem('r = 2 + 2\\cos(\\theta)')).kind).toBe('polar');
    expect(compileExpressionItem(makeItem('(\\cos(t), \\sin(t))')).kind).toBe('parametric');
    expect(compileExpressionItem(makeItem('(3, 4)')).kind).toBe('point');
  });

  it('compiles definite integrals and evaluates accurately offline via Simpson quadrature', () => {
    const res = evaluateLocally('\\int_{0}^{\\pi} \\sin(x)\\,dx', 'rad', {});
    expect(res.ok).toBe(true);
    expect(res.numericValue).toBeCloseTo(2, 5);
  });

  it('evaluates degree mode trigonometry correctly', () => {
    const res = evaluateLocally('\\sin(30)', 'deg', {});
    expect(res.ok).toBe(true);
    expect(res.numericValue).toBeCloseTo(0.5, 6);
  });

  it('numericalIntegrate computes integral of x^2 on [0, 3] = 9', () => {
    expect(numericalIntegrate((x) => x * x, 0, 3)).toBeCloseTo(9, 6);
  });
});
