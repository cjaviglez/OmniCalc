import { ComputeEngine } from '@cortex-js/compute-engine';
import type {
  AngleMode,
  CompiledExpression,
  ComputeResult,
  EvalContext,
  ExpressionItem,
  InequalityOp,
} from '../types/math';

const ce = new ComputeEngine();

type MathJson = number | string | { num?: string; sym?: string; fn?: MathJson[] } | MathJson[];
type CompiledFn = (vars: Record<string, number>, ctx: EvalContext) => number;

const RESERVED_SYMBOLS = new Set([
  'x',
  'y',
  't',
  'r',
  'theta',
  'Pi',
  'pi',
  'ExponentialE',
  'e',
  'ImaginaryUnit',
  'i',
  'Infinity',
  'ComplexInfinity',
  'NaN',
  'Nothing',
  'd',
  'dx',
  'dt',
]);

function factorial(n: number): number {
  if (!Number.isFinite(n) || n < 0) return Number.NaN;
  if (Math.abs(n - Math.round(n)) < 1e-9) {
    const k = Math.round(n);
    if (k > 170) return Number.POSITIVE_INFINITY;
    let acc = 1;
    for (let i = 2; i <= k; i++) acc *= i;
    return acc;
  }
  // Lanczos approximation for Gamma(n + 1)
  return gamma(n + 1);
}

function gamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (z + i);
  const t = z + g + 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}

function toRad(v: number, mode: AngleMode): number {
  return mode === 'deg' ? (v * Math.PI) / 180 : v;
}

function fromRad(v: number, mode: AngleMode): number {
  return mode === 'deg' ? (v * 180) / Math.PI : v;
}

function normalizeForCe(latex: string): string {
  return latex
    .replace(/\\placeholder\{[^}]*\}/g, '')
    .replace(/\\displaystyle/g, '')
    .replace(/\\limits/g, '')
    .replace(/\\differentialD/g, 'd')
    .replace(/\\operatorname\{d\}/g, 'd')
    .replace(/\\mathrm\{d\}/g, 'd')
    .replace(/\\,/g, ' ')
    .replace(/\\;/g, ' ')
    .replace(/\\:/g, ' ')
    .replace(/−/g, '-')
    .replace(/π/g, '\\pi ')
    .trim();
}

function extractSymbol(node: MathJson): string | null {
  if (typeof node === 'string') return node;
  if (node && typeof node === 'object' && !Array.isArray(node) && typeof node.sym === 'string') {
    return node.sym;
  }
  return null;
}

function collectSymbols(node: MathJson, out: Set<string>): void {
  if (typeof node === 'number') return;
  if (typeof node === 'string') {
    if (/^[a-zA-Z]$/.test(node) || node === 'theta' || node === 'alpha' || node === 'beta' || node === 'lambda' || node === 'omega' || node === 'phi') {
      out.add(node);
    }
    return;
  }
  if (Array.isArray(node)) {
    const head = extractSymbol(node[0]);
    if (head === 'Error') return;
    // Skip function name in user calls like ['f', 'x']
    const start = head && /^[a-zA-Z]$/.test(head) ? 1 : 1;
    for (let i = start; i < node.length; i++) {
      collectSymbols(node[i], out);
    }
    return;
  }
  if (node && typeof node === 'object') {
    if (node.sym) collectSymbols(node.sym, out);
    if (node.fn) collectSymbols(node.fn, out);
  }
}

function compileMathJson(node: MathJson): CompiledFn {
  if (typeof node === 'number') {
    const val = node;
    return () => val;
  }
  if (typeof node === 'string') {
    if (node === 'Pi' || node === 'pi') return () => Math.PI;
    if (node === 'ExponentialE' || node === 'e') return () => Math.E;
    if (node === 'Half') return () => 0.5;
    if (node === 'PositiveInfinity' || node === 'Infinity') return () => Number.POSITIVE_INFINITY;
    if (node === 'NegativeInfinity') return () => Number.NEGATIVE_INFINITY;
    const sym = node;
    return (vars, ctx) => {
      if (sym in vars) return vars[sym];
      if (sym in ctx.params) return ctx.params[sym];
      return Number.NaN;
    };
  }
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    if (typeof node.num === 'string') {
      const val = Number(node.num);
      return () => val;
    }
    if (typeof node.sym === 'string') return compileMathJson(node.sym);
    if (Array.isArray(node.fn)) return compileMathJson(node.fn);
    return () => Number.NaN;
  }
  if (!Array.isArray(node) || node.length === 0) return () => Number.NaN;

  const head = extractSymbol(node[0]);
  const args = node.slice(1).map(compileMathJson);

  switch (head) {
    case 'Add':
      return (v, c) => {
        let s = 0;
        for (let i = 0; i < args.length; i++) s += args[i](v, c);
        return s;
      };
    case 'Subtract':
      return (v, c) => args[0](v, c) - args[1](v, c);
    case 'Negate':
      return (v, c) => -args[0](v, c);
    case 'Multiply':
      return (v, c) => {
        let p = 1;
        for (let i = 0; i < args.length; i++) p *= args[i](v, c);
        return p;
      };
    case 'Divide':
    case 'Rational':
      return (v, c) => args[0](v, c) / args[1](v, c);
    case 'Power':
      return (v, c) => {
        const base = args[0](v, c);
        const exp = args[1](v, c);
        if (base < 0 && Math.abs(exp - Math.round(exp)) > 1e-9) {
          // Handle odd rational roots like x^(1/3) cleanly in real graphing
          const inv = 1 / exp;
          if (Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) % 2 !== 0) {
            return -Math.pow(-base, exp);
          }
        }
        return Math.pow(base, exp);
      };
    case 'Square':
      return (v, c) => {
        const a = args[0](v, c);
        return a * a;
      };
    case 'Sqrt':
      return (v, c) => Math.sqrt(args[0](v, c));
    case 'Root':
      return (v, c) => {
        const a = args[0](v, c);
        const n = args[1](v, c);
        if (a < 0 && Math.abs(n - Math.round(n)) < 1e-9 && Math.round(n) % 2 !== 0) {
          return -Math.pow(-a, 1 / n);
        }
        return Math.pow(a, 1 / n);
      };
    case 'Abs':
      return (v, c) => Math.abs(args[0](v, c));
    case 'Floor':
      return (v, c) => Math.floor(args[0](v, c));
    case 'Ceil':
      return (v, c) => Math.ceil(args[0](v, c));
    case 'Round':
      return (v, c) => Math.round(args[0](v, c));
    case 'Sign':
      return (v, c) => Math.sign(args[0](v, c));
    case 'Exp':
      return (v, c) => Math.exp(args[0](v, c));
    case 'Ln':
      return (v, c) => Math.log(args[0](v, c));
    case 'Log':
      return (v, c) => {
        const val = args[0](v, c);
        if (args.length >= 2) {
          const base = args[1](v, c);
          return Math.log(val) / Math.log(base);
        }
        return Math.log10(val);
      };
    case 'Lb':
      return (v, c) => Math.log2(args[0](v, c));
    case 'Sin':
      return (v, c) => Math.sin(toRad(args[0](v, c), c.angleMode));
    case 'Cos':
      return (v, c) => Math.cos(toRad(args[0](v, c), c.angleMode));
    case 'Tan':
      return (v, c) => Math.tan(toRad(args[0](v, c), c.angleMode));
    case 'Cot':
      return (v, c) => 1 / Math.tan(toRad(args[0](v, c), c.angleMode));
    case 'Sec':
      return (v, c) => 1 / Math.cos(toRad(args[0](v, c), c.angleMode));
    case 'Csc':
      return (v, c) => 1 / Math.sin(toRad(args[0](v, c), c.angleMode));
    case 'Arcsin':
      return (v, c) => fromRad(Math.asin(args[0](v, c)), c.angleMode);
    case 'Arccos':
      return (v, c) => fromRad(Math.acos(args[0](v, c)), c.angleMode);
    case 'Arctan':
      return (v, c) => fromRad(Math.atan(args[0](v, c)), c.angleMode);
    case 'Sinh':
      return (v, c) => Math.sinh(args[0](v, c));
    case 'Cosh':
      return (v, c) => Math.cosh(args[0](v, c));
    case 'Tanh':
      return (v, c) => Math.tanh(args[0](v, c));
    case 'Arsinh':
      return (v, c) => Math.asinh(args[0](v, c));
    case 'Arcosh':
      return (v, c) => Math.acosh(args[0](v, c));
    case 'Artanh':
      return (v, c) => Math.atanh(args[0](v, c));
    case 'Factorial':
      return (v, c) => factorial(args[0](v, c));
    case 'Mod':
      return (v, c) => {
        const a = args[0](v, c);
        const b = args[1](v, c);
        return ((a % b) + b) % b;
      };
    case 'Min':
      return (v, c) => Math.min(...args.map((fn) => fn(v, c)));
    case 'Max':
      return (v, c) => Math.max(...args.map((fn) => fn(v, c)));
    case 'Delimiter':
      return args[0] ?? (() => Number.NaN);
    case 'InvisibleOperator':
      return (v, c) => {
        let p = 1;
        for (let i = 0; i < args.length; i++) p *= args[i](v, c);
        return p;
      };
    case 'Derivative': {
      // Numerical derivative for expressions like f'(x)
      const innerNode = node[1];
      const innerFn = compileMathJson(innerNode);
      return (v, c) => {
        const x = v.x ?? 0;
        const h = 1e-5;
        return (innerFn({ ...v, x: x + h }, c) - innerFn({ ...v, x: x - h }, c)) / (2 * h);
      };
    }
    default: {
      // User-defined function call like f(x) or g(x+1)
      if (head && /^[a-zA-Z]$/.test(head) && args.length === 1) {
        const fname = head;
        return (v, c) => {
          const fn = c.functions[fname];
          if (fn) return fn(args[0](v, c));
          // Otherwise treat as implicit multiplication: a(x+1) -> a * (x+1)
          const coeff = fname in v ? v[fname] : c.params[fname];
          if (coeff !== undefined) return coeff * args[0](v, c);
          return Number.NaN;
        };
      }
      return () => Number.NaN;
    }
  }
}

function parseToJson(latex: string): MathJson | null {
  try {
    const cleaned = normalizeForCe(latex);
    if (!cleaned) return null;
    const expr = ce.parse(cleaned);
    return expr.json as MathJson;
  } catch {
    return null;
  }
}

function extractBraced(s: string, start: number): [string, number] | null {
  if (s[start] !== '{') return null;
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '{' && s[i - 1] !== '\\') depth++;
    else if (s[i] === '}' && s[i - 1] !== '\\') {
      depth--;
      if (depth === 0) return [s.slice(start + 1, i), i + 1];
    }
  }
  return null;
}

function extractAtomOrBraced(s: string, idx: number): [string, number] | null {
  let i = idx;
  while (i < s.length && /\s/.test(s[i])) i++;
  if (i >= s.length) return null;
  if (s[i] === '{') return extractBraced(s, i);
  if (s[i] === '\\') {
    const m = s.slice(i).match(/^\\[a-zA-Z]+/);
    if (m) return [m[0], i + m[0].length];
  }
  return [s[i], i + 1];
}

export function numericalIntegrate(
  fn: (x: number) => number,
  a: number,
  b: number,
  n = 200
): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
  if (Math.abs(b - a) < 1e-12) return 0;
  const steps = n % 2 === 0 ? n : n + 1;
  const h = (b - a) / steps;
  let sum = fn(a) + fn(b);
  for (let i = 1; i < steps; i++) {
    const val = fn(a + i * h);
    if (!Number.isFinite(val)) return Number.NaN;
    sum += (i % 2 === 0 ? 2 : 4) * val;
  }
  return (sum * h) / 3;
}

function detectFreeParams(syms: Set<string>, definedFns: Set<string>): string[] {
  const result: string[] = [];
  for (const s of syms) {
    if (RESERVED_SYMBOLS.has(s) || definedFns.has(s)) continue;
    if (/^[a-zA-Z]$/.test(s)) result.push(s);
  }
  return result.sort();
}

/**
 * Compile a single ExpressionItem into a 60-FPS client-side graph & evaluator representation.
 */
export function compileExpressionItem(
  item: ExpressionItem,
  definedFunctions: Set<string> = new Set()
): CompiledExpression {
  const base: CompiledExpression = {
    id: item.id,
    kind: 'symbolic',
    color: item.color,
    visible: item.visible,
    lineStyle: item.lineStyle,
    freeParams: [],
    tableXs: item.showTable ? item.tableXs : undefined,
  };

  const s = normalizeForCe(item.latex);
  if (!s) return base;

  // Skip matrices, limits, sums, ODEs from 2D curve plotting
  if (
    s.includes('\\begin{') ||
    s.startsWith('\\lim') ||
    s.startsWith('\\sum') ||
    s.startsWith('\\prod') ||
    s.includes("y'") ||
    s.includes(';')
  ) {
    return base;
  }

  // 1. Definite integral: \int_{a}^{b} f(x) dx -> plot & shade f(x) on [a, b]!
  if (s.startsWith('\\int')) {
    let idx = 4;
    let lowerStr: string | null = null;
    let upperStr: string | null = null;
    while (idx < s.length) {
      while (idx < s.length && /\s/.test(s[idx])) idx++;
      if (s[idx] === '_') {
        const res = extractAtomOrBraced(s, idx + 1);
        if (res) {
          lowerStr = res[0];
          idx = res[1];
          continue;
        }
      } else if (s[idx] === '^') {
        const res = extractAtomOrBraced(s, idx + 1);
        if (res) {
          upperStr = res[0];
          idx = res[1];
          continue;
        }
      }
      break;
    }
    if (lowerStr !== null && upperStr !== null) {
      const bodyRaw = s.slice(idx).replace(/\bd\s*[a-zA-Z]\s*$/, '').trim();
      const bodyJson = parseToJson(bodyRaw);
      const lowJson = parseToJson(lowerStr);
      const upJson = parseToJson(upperStr);
      if (bodyJson !== null && lowJson !== null && upJson !== null) {
        const syms = new Set<string>();
        collectSymbols(bodyJson, syms);
        collectSymbols(lowJson, syms);
        collectSymbols(upJson, syms);
        const fnBody = compileMathJson(bodyJson);
        const fnLow = compileMathJson(lowJson);
        const fnUp = compileMathJson(upJson);
        return {
          ...base,
          kind: 'definite_integral',
          freeParams: detectFreeParams(syms, definedFunctions),
          evalExplicit: (x, ctx) => fnBody({ x }, ctx),
          integralBounds: {
            lower: (ctx) => fnLow({}, ctx),
            upper: (ctx) => fnUp({}, ctx),
          },
        };
      }
    }
    return base;
  }

  // 2. Derivative expression \frac{d}{dx}(...) -> plot numerical derivative!
  const derivMatch = s.match(/^\\frac\{d\}\{d([a-zA-Z])\}\s*(.+)$/);
  if (derivMatch) {
    const vname = derivMatch[1];
    let body = derivMatch[2].trim();
    if (body.startsWith('\\left(') && body.endsWith('\\right)')) {
      body = body.slice(6, -7);
    } else if (body.startsWith('(') && body.endsWith(')')) {
      body = body.slice(1, -1);
    }
    const json = parseToJson(body);
    if (json !== null) {
      const syms = new Set<string>();
      collectSymbols(json, syms);
      const fn = compileMathJson(json);
      return {
        ...base,
        kind: 'explicit',
        freeParams: detectFreeParams(syms, definedFunctions),
        evalExplicit: (x, ctx) => {
          const h = 1e-5;
          return (fn({ [vname]: x + h }, ctx) - fn({ [vname]: x - h }, ctx)) / (2 * h);
        },
      };
    }
    return base;
  }

  // 3. Point or Parametric curve: (expr1, expr2)
  const cleanParens = s.replace(/^\\left\(/, '(').replace(/\\right\)$/, ')');
  if (cleanParens.startsWith('(') && cleanParens.endsWith(')')) {
    const inner = cleanParens.slice(1, -1);
    // Split on top-level comma
    let depth = 0;
    let commaIdx = -1;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === '(' || ch === '{' || ch === '[') depth++;
      else if (ch === ')' || ch === '}' || ch === ']') depth--;
      else if (ch === ',' && depth === 0) {
        commaIdx = i;
        break;
      }
    }
    if (commaIdx !== -1) {
      const leftJson = parseToJson(inner.slice(0, commaIdx));
      const rightJson = parseToJson(inner.slice(commaIdx + 1));
      if (leftJson !== null && rightJson !== null) {
        const syms = new Set<string>();
        collectSymbols(leftJson, syms);
        collectSymbols(rightJson, syms);
        const fnX = compileMathJson(leftJson);
        const fnY = compileMathJson(rightJson);
        const freeParams = detectFreeParams(syms, definedFunctions);
        if (syms.has('t')) {
          return {
            ...base,
            kind: 'parametric',
            freeParams,
            evalParametric: (t, ctx) => [fnX({ t }, ctx), fnY({ t }, ctx)],
            paramRange: [0, Math.PI * 2],
          };
        }
        return {
          ...base,
          kind: 'point',
          freeParams,
          evalPoint: (ctx) => [fnX({}, ctx), fnY({}, ctx)],
        };
      }
    }
  }

  // 4. Inequalities (<, <=, >, >=)
  const ineqPatterns: Array<[RegExp, InequalityOp]> = [
    [/\\le(?:q)?(?![a-zA-Z])/, '<='],
    [/\\ge(?:q)?(?![a-zA-Z])/, '>='],
    [/<=/, '<='],
    [/>=/, '>='],
    [/</, '<'],
    [/>/, '>'],
  ];
  for (const [re, op] of ineqPatterns) {
    const m = s.match(re);
    if (m && m.index !== undefined) {
      const lhsStr = s.slice(0, m.index).trim();
      const rhsStr = s.slice(m.index + m[0].length).trim();
      const lhsJson = parseToJson(lhsStr);
      const rhsJson = parseToJson(rhsStr);
      if (lhsJson !== null && rhsJson !== null) {
        const syms = new Set<string>();
        collectSymbols(lhsJson, syms);
        collectSymbols(rhsJson, syms);
        const fnL = compileMathJson(lhsJson);
        const fnR = compileMathJson(rhsJson);
        return {
          ...base,
          kind: 'inequality',
          ineqOp: op,
          freeParams: detectFreeParams(syms, definedFunctions),
          evalImplicit: (x, y, ctx) => fnL({ x, y }, ctx) - fnR({ x, y }, ctx),
          evalExplicit: lhsStr === 'y' && !syms.has('y_rhs') ? (x, ctx) => fnR({ x }, ctx) : undefined,
        };
      }
      return base;
    }
  }

  // 5. Equations with '='
  if (s.includes('=')) {
    const eqIdx = s.indexOf('=');
    const lhsStr = s.slice(0, eqIdx).trim();
    const rhsStr = s.slice(eqIdx + 1).trim();

    // 5a. Slider definition: e.g., a = 2.5
    const sliderMatch = lhsStr.match(/^([a-zA-Z])$/);
    if (sliderMatch && !['x', 'y', 'r', 't', 'e', 'i'].includes(sliderMatch[1])) {
      const rhsJson = parseToJson(rhsStr);
      if (rhsJson !== null) {
        const syms = new Set<string>();
        collectSymbols(rhsJson, syms);
        if (syms.size === 0) {
          const val = compileMathJson(rhsJson)({}, { params: {}, angleMode: 'rad', functions: {} });
          if (Number.isFinite(val)) {
            return {
              ...base,
              kind: 'slider',
              sliderVar: sliderMatch[1],
              sliderInitial: val,
              localNumericValue: val,
            };
          }
        }
      }
    }

    // 5b. Polar equation: r = f(\theta)
    if (lhsStr === 'r') {
      const rhsJson = parseToJson(rhsStr);
      if (rhsJson !== null) {
        const syms = new Set<string>();
        collectSymbols(rhsJson, syms);
        const fnR = compileMathJson(rhsJson);
        return {
          ...base,
          kind: 'polar',
          freeParams: detectFreeParams(syms, definedFunctions),
          evalPolar: (theta, ctx) => fnR({ theta, t: theta }, ctx),
        };
      }
    }

    // 5c. Function definition: f(x) = ...
    const fnDefMatch = lhsStr.match(/^([a-zA-Z])\s*(?:\\left)?\(\s*x\s*(?:\\right)?\)$/);
    if (fnDefMatch) {
      const rhsJson = parseToJson(rhsStr);
      if (rhsJson !== null) {
        const syms = new Set<string>();
        collectSymbols(rhsJson, syms);
        const fn = compileMathJson(rhsJson);
        return {
          ...base,
          kind: 'explicit',
          fnName: fnDefMatch[1],
          freeParams: detectFreeParams(syms, definedFunctions),
          evalExplicit: (x, ctx) => fn({ x }, ctx),
        };
      }
    }

    // 5d. Explicit y = f(x)
    if (lhsStr === 'y') {
      const rhsJson = parseToJson(rhsStr);
      if (rhsJson !== null) {
        const syms = new Set<string>();
        collectSymbols(rhsJson, syms);
        if (!syms.has('y')) {
          const fn = compileMathJson(rhsJson);
          return {
            ...base,
            kind: 'explicit',
            freeParams: detectFreeParams(syms, definedFunctions),
            evalExplicit: (x, ctx) => fn({ x }, ctx),
          };
        }
      }
    }

    // 5e. General implicit equation F(x, y) = 0 (conics, circles, vertical lines x = 3)
    const lhsJson = parseToJson(lhsStr);
    const rhsJson = parseToJson(rhsStr);
    if (lhsJson !== null && rhsJson !== null) {
      const syms = new Set<string>();
      collectSymbols(lhsJson, syms);
      collectSymbols(rhsJson, syms);
      if (syms.has('x') || syms.has('y')) {
        const fnL = compileMathJson(lhsJson);
        const fnR = compileMathJson(rhsJson);
        return {
          ...base,
          kind: 'implicit',
          freeParams: detectFreeParams(syms, definedFunctions),
          evalImplicit: (x, y, ctx) => fnL({ x, y }, ctx) - fnR({ x, y }, ctx),
        };
      }
    }
    return base;
  }

  // 6. Bare expression (either plottable y = expr(x) or pure numeric calculation)
  const json = parseToJson(s);
  if (json === null) return base;
  const syms = new Set<string>();
  collectSymbols(json, syms);
  const freeParams = detectFreeParams(syms, definedFunctions);
  const fn = compileMathJson(json);

  if (syms.has('x')) {
    return {
      ...base,
      kind: 'explicit',
      freeParams,
      evalExplicit: (x, ctx) => fn({ x }, ctx),
    };
  }

  if (freeParams.length === 0 && !syms.has('y') && !syms.has('theta')) {
    return {
      ...base,
      kind: 'numeric',
      freeParams: [],
      evalExplicit: (_x, ctx) => fn({}, ctx),
    };
  }

  return {
    ...base,
    kind: 'explicit',
    freeParams,
    evalExplicit: (x, ctx) => fn({ x }, ctx),
  };
}

/**
 * Local client-side evaluation fallback when SymPy backend is offline or for instant previews.
 */
export function evaluateLocally(
  latex: string,
  angleMode: AngleMode,
  params: Record<string, number>,
  functions: Record<string, (x: number) => number> = {}
): ComputeResult {
  const dummy: ExpressionItem = {
    id: 'local',
    latex,
    color: '#2563eb',
    visible: true,
    lineStyle: 'solid',
    showDecimal: false,
  };
  const compiled = compileExpressionItem(dummy, new Set(Object.keys(functions)));
  const ctx: EvalContext = { params, angleMode, functions };

  if (compiled.kind === 'definite_integral' && compiled.evalExplicit && compiled.integralBounds) {
    const a = compiled.integralBounds.lower(ctx);
    const b = compiled.integralBounds.upper(ctx);
    const val = numericalIntegrate((x) => compiled.evalExplicit!(x, ctx), a, b, 300);
    if (Number.isFinite(val)) {
      const formatted = Number(val.toPrecision(10)).toString();
      return {
        ok: true,
        kind: 'definite_integral',
        inputLatex: latex,
        exactLatex: formatted,
        decimalLatex: formatted,
        numericValue: val,
        isApproximate: true,
        actions: ['evaluate'],
        steps: [
          {
            title: 'Evaluate definite integral numerically (Browser Engine)',
            rule: "Simpson's Quadrature",
            latex: `\\approx ${formatted}`,
            detail: 'Computed locally in your browser using adaptive Simpson integration.',
          },
        ],
        graphHints: [],
        engine: 'local',
      };
    }
  }

  if (compiled.kind === 'numeric' && compiled.evalExplicit) {
    const val = compiled.evalExplicit(0, ctx);
    if (Number.isFinite(val)) {
      const formatted = Number(val.toPrecision(12)).toString();
      return {
        ok: true,
        kind: 'numeric',
        inputLatex: latex,
        exactLatex: formatted,
        decimalLatex: formatted,
        numericValue: val,
        actions: ['evaluate'],
        steps: [
          {
            title: 'Evaluate numerically (Browser Engine)',
            rule: 'Local Evaluation',
            latex: `${latex} = ${formatted}`,
          },
        ],
        graphHints: [],
        engine: 'local',
      };
    }
  }

  try {
    const simplified = ce.parse(normalizeForCe(latex)).simplify();
    const simTex = simplified.latex;
    return {
      ok: true,
      kind: compiled.kind,
      inputLatex: latex,
      exactLatex: simTex,
      actions: ['simplify'],
      steps: [],
      graphHints: [],
      engine: 'local',
    };
  } catch (err) {
    return {
      ok: false,
      kind: 'error',
      inputLatex: latex,
      exactLatex: '',
      actions: [],
      steps: [],
      graphHints: [],
      error: err instanceof Error ? err.message : 'Unable to evaluate locally',
      engine: 'local',
    };
  }
}
