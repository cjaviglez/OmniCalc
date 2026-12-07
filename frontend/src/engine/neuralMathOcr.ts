/**
 * Browser-side 2D Neural Math-to-LaTeX OCR powered by Transformers.js + Xenova/texify2.
 * Runs 100% client-side in WebAssembly/WebGPU with zero API keys and caches weights
 * in the browser after first download.
 */

export type NeuralOcrProgress = {
  status: string;
  progress?: number; // 0..100
  file?: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedPipePromise: Promise<any> | null = null;

/**
 * Extract pure LaTeX from Texify2 output which may include prose and $...$ / $$...$$ wrappers,
 * e.g. "Evaluate the following integral. $$\int x^7 \ln 6x\,dx$$" -> "\int x^7 \ln 6x\,dx".
 */
export function extractLatexFromTexify(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';

  // 1. Prefer content inside $$ ... $$ or \[ ... \]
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

  // 2. Otherwise prefer content inside single $ ... $ or \( ... \)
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

  // 3. Strip leading English sentence if raw LaTeX follows it
  const stripped = s.replace(
    /^(?:evaluate|find|solve|compute|calculate|simplify|differentiate|integrate)[^\\$]*?:\s*/i,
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

      return await pipeline('image-to-text', 'Xenova/texify2', {
        dtype: 'q4f16',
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
): Promise<{ latex: string; rawText: string; elapsedMs: number }> {
  const t0 = performance.now();
  const pipe = await getTexifyPipeline(onProgress);

  onProgress?.({ status: 'recognizing' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const out = await pipe(objectUrl, { max_new_tokens: 192 });
    const rawText = Array.isArray(out)
      ? String(out[0]?.generated_text ?? '')
      : String(out?.generated_text ?? '');
    const latex = extractLatexFromTexify(rawText);
    return {
      latex,
      rawText,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
