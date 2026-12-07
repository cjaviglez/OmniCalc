export const CURVE_PALETTE = [
  '#2563eb', // Cobalt Blue
  '#dc2626', // Crimson Red
  '#059669', // Emerald Green
  '#d97706', // Warm Amber
  '#0891b2', // Deep Cyan
  '#db2777', // Berry Rose
  '#4f46e5', // Indigo
  '#65a30d', // Olive Lime
];

export interface ExamplePreset {
  id: string;
  title: string;
  category: string;
  description: string;
  expressions: Array<{
    latex: string;
    slider?: { min: number; max: number; step: number; playing?: boolean };
  }>;
  viewport?: { xMin: number; xMax: number; yMin: number; yMax: number };
  piGrid?: boolean;
}

export const EXAMPLE_PRESETS: ExamplePreset[] = [
  {
    id: 'definite-integral',
    title: 'Definite Integral & Area',
    category: 'Calculus',
    description: 'Compute ∫₀^π sin(x) dx with FTC steps and shaded area',
    expressions: [
      { latex: '\\int_{0}^{\\pi} \\sin\\left(x\\right)\\,dx' },
      { latex: 'y = \\cos\\left(x\\right)' },
    ],
    viewport: { xMin: -2.2, xMax: 5.5, yMin: -2.2, yMax: 2.2 },
    piGrid: true,
  },
  {
    id: 'wave-sliders',
    title: 'Animated Wave Sliders',
    category: 'Graphing Studio',
    description: 'Dynamic parameters a, b, c with live animation',
    expressions: [
      { latex: 'y = a\\sin\\left(bx + c\\right)' },
      { latex: 'a = 2', slider: { min: -5, max: 5, step: 0.1, playing: true } },
      { latex: 'b = 1.5', slider: { min: 0.2, max: 5, step: 0.1 } },
      { latex: 'c = 0', slider: { min: -6.28, max: 6.28, step: 0.1 } },
    ],
    viewport: { xMin: -8, xMax: 8, yMin: -5, yMax: 5 },
  },
  {
    id: 'quadratic-steps',
    title: 'Quadratic Solver & Roots',
    category: 'Algebra',
    description: 'Step-by-step factoring + interactive intercepts & vertex',
    expressions: [
      { latex: 'x^2 - 5x + 6 = 0' },
      { latex: 'y = x^2 - 5x + 6' },
      { latex: 'y = x - 1' },
    ],
    viewport: { xMin: -2, xMax: 7, yMin: -3, yMax: 7 },
  },
  {
    id: 'implicit-inequality',
    title: 'Implicit Circle & Inequality',
    category: 'Conics',
    description: 'Marching Squares implicit circle + shaded parabola region',
    expressions: [
      { latex: 'x^2 + y^2 = 16' },
      { latex: 'y > \\frac{1}{4}x^2 - 3' },
    ],
    viewport: { xMin: -7, xMax: 7, yMin: -6, yMax: 6 },
  },
  {
    id: 'polar-rose',
    title: 'Polar Rose Curve',
    category: 'Polar',
    description: 'r = 3 cos(4θ) with interactive parameter k',
    expressions: [
      { latex: 'r = 3\\cos\\left(k\\theta\\right)' },
      { latex: 'k = 4', slider: { min: 1, max: 8, step: 1 } },
    ],
    viewport: { xMin: -5, xMax: 5, yMin: -4, yMax: 4 },
  },
  {
    id: 'calculus-suite',
    title: 'Derivative, Limit & ODE',
    category: 'Advanced CAS',
    description: "Product rule, L'Hôpital's limit, and 2nd-order ODE",
    expressions: [
      { latex: '\\frac{d}{dx}\\left(x^2 \\sin\\left(x\\right)\\right)' },
      { latex: '\\lim_{x\\to 0} \\frac{\\sin\\left(x\\right)}{x}' },
      { latex: "y'' + y = 0" },
    ],
    viewport: { xMin: -6, xMax: 6, yMin: -6, yMax: 6 },
  },
  {
    id: 'matrix-algebra',
    title: 'Matrix Determinant & Eigenvalues',
    category: 'Linear Algebra',
    description: 'Exact determinant, inverse, RREF, and eigenvalues',
    expressions: [
      { latex: '\\det\\begin{pmatrix} 4 & 1 \\\\ 2 & 3 \\end{pmatrix}' },
      { latex: '\\begin{pmatrix} 2 & 1 \\\\ 1 & 2 \\end{pmatrix}' },
    ],
  },
];
