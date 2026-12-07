export type AngleMode = 'rad' | 'deg';
export type LineStyle = 'solid' | 'dashed' | 'dotted';
export type WorkspaceMode = 'split' | 'calculator' | 'graph';
export type KeypadTab = '123' | 'fx' | 'calc' | 'matrix' | 'abc';

export type ComputeAction =
  | 'auto'
  | 'evaluate'
  | 'simplify'
  | 'solve'
  | 'factor'
  | 'expand'
  | 'apart'
  | 'differentiate'
  | 'integrate'
  | 'limit'
  | 'series'
  | 'det'
  | 'inverse'
  | 'transpose'
  | 'rref'
  | 'eigenvals'
  | 'ode';

export interface SolutionStep {
  title: string;
  rule: string;
  latex: string;
  detail?: string | null;
}

export interface GraphHint {
  type: 'shaded_integral' | 'curve' | 'point' | 'tangent';
  fnLatex?: string | null;
  lower?: number | null;
  upper?: number | null;
  x?: number | null;
  y?: number | null;
  label?: string | null;
}

export interface ComputeResult {
  ok: boolean;
  kind: string;
  inputLatex: string;
  exactLatex: string;
  decimalLatex?: string | null;
  numericValue?: number | null;
  isApproximate?: boolean;
  actions: string[];
  steps: SolutionStep[];
  graphHints: GraphHint[];
  error?: string | null;
  engine: 'sympy' | 'local';
}

export interface OcrResult {
  ok: boolean;
  recognizedLatex: string;
  rawText?: string | null;
  detectedInstruction?: string | null;
  detectedAction?: ComputeAction | string;
  problemSummary?: string | null;
  ocrEngine: string;
  elapsedMs: number;
  solution?: ComputeResult | null;
  error?: string | null;
}

export interface SliderConfig {
  min: number;
  max: number;
  step: number;
  playing: boolean;
  direction: 1 | -1;
  speed: number; // cycles multiplier: 0.5, 1, 2
}

export interface ExpressionItem {
  id: string;
  latex: string;
  color: string;
  visible: boolean;
  lineStyle: LineStyle;
  showDecimal: boolean;
  rawMode?: boolean;
  slider?: SliderConfig;
  sliderVar?: string;
  sliderValue?: number;
  result?: ComputeResult | null;
  loading?: boolean;
  activeAction?: ComputeAction;
  showTable?: boolean;
  tableXs?: number[];
}

export interface GraphViewport {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export interface GraphSettings {
  showGrid: boolean;
  showMinorGrid: boolean;
  showAxes: boolean;
  showAxisNumbers: boolean;
  showArrows: boolean;
  piGrid: boolean;
  highContrast: boolean;
  angleMode: AngleMode;
}

export type PoiKind = 'root' | 'y-intercept' | 'maximum' | 'minimum' | 'intersection';

export interface PointOfInterest {
  id: string;
  x: number;
  y: number;
  kind: PoiKind;
  exprId: string;
  otherExprId?: string;
  color: string;
}

export type ParsedPlotKind =
  | 'explicit'
  | 'implicit'
  | 'inequality'
  | 'polar'
  | 'parametric'
  | 'point'
  | 'definite_integral'
  | 'slider'
  | 'numeric'
  | 'symbolic';

export type InequalityOp = '<' | '<=' | '>' | '>=';

export interface EvalContext {
  params: Record<string, number>;
  angleMode: AngleMode;
  functions: Record<string, (v: number) => number>;
}

export interface CompiledExpression {
  id: string;
  kind: ParsedPlotKind;
  color: string;
  visible: boolean;
  lineStyle: LineStyle;
  freeParams: string[];
  fnName?: string;
  sliderVar?: string;
  sliderInitial?: number;
  evalExplicit?: (x: number, ctx: EvalContext) => number;
  evalImplicit?: (x: number, y: number, ctx: EvalContext) => number;
  ineqOp?: InequalityOp;
  evalPolar?: (theta: number, ctx: EvalContext) => number;
  evalParametric?: (t: number, ctx: EvalContext) => [number, number];
  paramRange?: [number, number];
  evalPoint?: (ctx: EvalContext) => [number, number];
  integralBounds?: {
    lower: (ctx: EvalContext) => number;
    upper: (ctx: EvalContext) => number;
  };
  tableXs?: number[];
  localNumericValue?: number;
  localLatex?: string;
}
