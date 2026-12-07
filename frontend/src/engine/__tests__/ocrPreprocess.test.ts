import { describe, expect, it } from 'vitest';
import { cleanBrowserOcrMath } from '../ocrPreprocess';
import { detectInstructionFromText, extractLatexFromTexify } from '../neuralMathOcr';

describe('cleanBrowserOcrMath', () => {
  it('repairs radical V-hook and superscript-* misreads like 0V64 - x * into \\sqrt{64 - x^2}', () => {
    expect(cleanBrowserOcrMath('0V64 - x *')).toBe('\\sqrt{64 - x^2}');
    expect(cleanBrowserOcrMath('V64 - x*')).toBe('\\sqrt{64 - x^2}');
    expect(cleanBrowserOcrMath('y = √(64 - x²)')).toBe('y = \\sqrt{64 - x^2}');
  });

  it('repairs superscript-2 misreads like x? and x2 in quadratics', () => {
    expect(cleanBrowserOcrMath('x? - 5x + 6 = 0')).toBe('x^2 - 5x + 6 = 0');
    expect(cleanBrowserOcrMath('x2 - 5x + 6 = 0')).toBe('x^2 - 5x + 6 = 0');
  });

  it('preserves clean linear equations and strips dangling operators', () => {
    expect(cleanBrowserOcrMath('2x + 6 = 14')).toBe('2x + 6 = 14');
    expect(cleanBrowserOcrMath('3(x + 4) = 27 +')).toBe('3(x + 4) = 27');
  });

  it('repairs Tesseract integral bracket and In->ln misreads like [xIn6xdx', () => {
    const out = cleanBrowserOcrMath('Evaluate the following integral.\n[xIn6xdx');
    expect(out).toBe('\\int x \\ln\\left(6x\\right) \\,dx');
  });

  it('stitches multi-line definite integral bounds and cleans bare trig functions', () => {
    expect(cleanBrowserOcrMath('8\n/ In x dx\n2')).toBe('\\int_{2}^{8} \\ln\\left(x\\right) \\,dx');
    expect(cleanBrowserOcrMath('sin x + cos x')).toBe('\\sin\\left(x\\right) + \\cos\\left(x\\right)');
  });
});

describe('extractLatexFromTexify', () => {
  it('extracts pure LaTeX from Texify2 display and inline math wrappers', () => {
    expect(
      extractLatexFromTexify('Evaluate the following integral. $$\\int x^7 \\ln 6x\\,dx$$')
    ).toBe('\\int x^7 \\ln 6x\\,dx');
    expect(extractLatexFromTexify('$\\int_{2}^{8} \\ln x \\mathrm{d}x$')).toBe(
      '\\int_{2}^{8} \\ln x \\,dx'
    );
  });

  it('detects written math instructions and maps them to SymPy actions', () => {
    expect(detectInstructionFromText('Find the derivative of f(x) = x^2 sin(x)').action).toBe(
      'differentiate'
    );
    expect(detectInstructionFromText('Factor completely: x^3 - 8').action).toBe('factor');
    expect(detectInstructionFromText('Find the eigenvalues of A').action).toBe('eigenvals');
    expect(detectInstructionFromText('Evaluate the following integral.').action).toBe('auto');
  });
});
