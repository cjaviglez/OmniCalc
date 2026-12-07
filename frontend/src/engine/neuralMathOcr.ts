/**
 * Browser-side 2D Neural Math-to-LaTeX OCR powered by Transformers.js + Xenova/texify2.
 * Uses CPU-compatible q8 quantization (works across Chrome, Safari, Edge, Firefox WASM)
 * and extracts both the written instruction action and clean LaTeX formula.
 */
import type { ComputeAction } from '../types/math';
import { prepareImageForNeuralOcr } from './ocrPreprocess';

export type NeuralOcrProgress = {
  status: string;
  progress?: number; // 0..100
  file?: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedPipePromise: Promise<any> | null = null;

/**
 * Detect mathematical instruction keywords from screenshot text (e.g. "Find the derivative of...",
 * "Factor completely", "Find the eigenvalues") and map to the exact SymPy CAS action.
 */
export function detectInstructionFromText(raw: string): {
  action: ComputeAction;
  instruction: string | null;
} {
  if (!raw) return { action: 'auto', instruction: null };
  const low = raw.toLowerCase();
  const rules: Array<[RegExp, ComputeAction, string]> = [
    [/\b(?:partial\s+fraction|decompose)\b/, 'apart', 'Partial fraction decomposition'],
    [/\b(?:taylor|maclaurin)\s+series\b/, 'series', 'Find Taylor / Maclaurin series'],
    [/\b(?:eigenvalue|eigenvalues)\b/, 'eigenvals', 'Find eigenvalues'],
    [/\b(?:rref|row\s+reduc|reduced\s+row)\b/, 'rref', 'Reduced row echelon form (RREF)'],
    [/\b(?:determinant|\bdet\b)\b/, 'det', 'Compute determinant'],
    [/\b(?:inverse\s+matrix|find\s+the\s+inverse)\b/, 'inverse', 'Find matrix inverse'],
    [/\b(?:transpose)\b/, 'transpose', 'Find transpose'],
    [/\b(?:differentiate|find\s+the\s+derivative|derivative\s+of)\b/, 'differentiate', 'Differentiate expression'],
    [/\b(?:antiderivative|indefinite\s+integral|evaluate\s+the.*integral|integrate)\b/, 'auto', 'Evaluate integral'],
    [/\b(?:factor\s+completely|factorize|factor\s+the)\b/, 'factor', 'Factor expression'],
    [/\b(?:expand\s+the|multiply\s+out)\b/, 'expand', 'Expand expression'],
    [/\b(?:simplify)\b/, 'simplify', 'Simplify expression'],
    [/\b(?:differential\s+equation|\bode\b)\b/, 'ode', 'Solve differential equation'],
    [/\b(?:solve\s+for|find\s+the\s+roots|find\s+all\s+solutions|solve\s+the\s+equation)\b/, 'solve', 'Solve equation'],
  ];

  for (const [re, action, label] of rules) {
    if (re.test(low)) return { action, instruction: label };
  }
  return { action: 'auto', instruction: null };
}

/**
 * Extract pure LaTeX from Texify2 output which may include prose and $...$ / $$...$$ wrappers,
 * e.g. "Evaluate the following integral. $$\int x^7 \ln 6x\,dx$$" -> "\int x^7 \ln 6x\,dx".
 */
export function extractLatexFromTexify(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';

  const displayMatches = [
    ...s.matchAll(/\$\$([\s\S]*?)\$\$/g),
    ...s.matchAll(/\\\[([\s\S]*?)\\\]/g),
  ];
  if (displayMatches.length > 0) {
    const longest = displayMatches
      .map((m) => m[1].trim())
      .sort((a, b) => b.length - a.length)[0];
    if (longest) return cleanTexifyLatex(longest);
  }

  const inlineMatches = [
    ...s.matchAll(/\$([^$]+)\$/g),
    ...s.matchAll(/\\\(([\s\S]*?)\\\)/g),
  ];
  if (inlineMatches.length > 0) {
    const longest = inlineMatches
      .map((m) => m[1].trim())
      .sort((a, b) => b.length - a.length)[0];
    if (longest) return cleanTexifyLatex(longest);
  }

  const stripped = s.replace(
    /^(?:evaluate|find|solve|compute|calculate|simplify|differentiate|integrate)[^\\$]*?[:.]\s*/i,
    ''
  );
  return cleanTexifyLatex(stripped);
}

function cleanTexifyLatex(latex: string): string {
  return latex
    .replace(/\\displaystyle\b/g, '')
    .replace(/\\textstyle\b/g, '')
    .replace(/\\limits\b/g, '')
    .replace(/\\mathrm\{d\}\s*([a-zA-Z])/g, '\\,d$1')
    .replace(/\\operatorname\{d\}\s*([a-zA-Z])/g, '\\,d$1')
    .replace(/\\mathbf\{([^}]*)\}/g, '$1')
    .replace(/\\textbf\{([^}]*)\}/g, '$1')
    .replace(/\\quad|\\qquad/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function getTexifyPipeline(onProgress?: (p: NeuralOcrProgress) => void) {
  if (!cachedPipePromise) {
    cachedPipePromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.allowLocalModels = false;
      env.useBrowserCache = true;

      // Use q8 (int8) which runs reliably on CPU WebAssembly across all browsers (unlike q4f16)
      return await pipeline('image-to-text', 'Xenova/texify2', {
        dtype: 'q8',
        progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
          onProgress?.({
            status: info.status || 'loading',
            progress: typeof info.progress === 'number' ? Math.round(info.progress) : undefined,
            file: info.file,
          });
        },
      });
    })().catch((err) => {
      cachedPipePromise = null;
      throw err;
    });
  }
  return cachedPipePromise;
}

export async function recognizeMathWithNeuralBrowser(
  blob: Blob,
  onProgress?: (p: NeuralOcrProgress) => void
): Promise<{
  latex: string;
  rawText: string;
  action: ComputeAction;
  instruction: string | null;
  elapsedMs: number;
}> {
  const t0 = performance.now();
  const pipe = await getTexifyPipeline(onProgress);

  onProgress?.({ status: 'recognizing' });
  const prepped = await prepareImageForNeuralOcr(blob);
  const objectUrl = URL.createObjectURL(prepped);
  try {
    const out = await pipe(objectUrl, { max_new_tokens: 192 });
    const rawText = Array.isArray(out)
      ? String(out[0]?.generated_text ?? '')
      : String(out?.generated_text ?? '');
    const latex = extractLatexFromTexify(rawText);
    const detected = detectInstructionFromText(rawText);
    const effectiveAction: ComputeAction =
      latex.startsWith('\\int') || latex.startsWith('\\lim') || latex.startsWith('\\frac{d')
        ? 'auto'
        : detected.action;

    return {
      latex,
      rawText,
      action: effectiveAction,
      instruction: detected.instruction,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
