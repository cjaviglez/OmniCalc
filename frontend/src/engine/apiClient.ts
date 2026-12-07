import type { AngleMode, ComputeAction, ComputeResult, OcrResult } from '../types/math';
import { evaluateLocally } from './clientMath';

export async function checkBackendHealth(): Promise<{ online: boolean; ocr: boolean }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch('/api/health', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { online: false, ocr: false };
    const data = await res.json();
    return { online: data.status === 'ok', ocr: Boolean(data.ocr) };
  } catch {
    return { online: false, ocr: false };
  }
}

export async function computeExpression(
  latex: string,
  options: {
    action?: ComputeAction;
    angleMode: AngleMode;
    parameters: Record<string, number>;
    includeSteps?: boolean;
    signal?: AbortSignal;
    backendOnline: boolean;
  }
): Promise<ComputeResult> {
  const {
    action = 'auto',
    angleMode,
    parameters,
    includeSteps = true,
    signal,
    backendOnline,
  } = options;

  if (!backendOnline) {
    return evaluateLocally(latex, angleMode, parameters);
  }

  try {
    const endpoint = includeSteps ? '/api/steps' : '/api/compute';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        latex,
        action,
        angleMode,
        parameters,
        includeSteps,
      }),
      signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as ComputeResult;
    return { ...data, engine: 'sympy' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return evaluateLocally(latex, angleMode, parameters);
  }
}

function cleanBrowserOcrText(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  const best = lines.reduce((a, b) => {
    const score = (s: string) => (s.match(/[0-9+\-*/=^()xXyY]/g) ?? []).length;
    return score(b) > score(a) ? b : a;
  });

  return best
    .replace(/[—–−]/g, '-')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/π/g, '\\pi ')
    .replace(/√/g, '\\sqrt')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/([a-zA-Z])\?(?=\s*[+\-=)]|\s*$)/g, '$1^2')
    .replace(/([a-zA-Z])([2-9])(?=\s*[+\-=)]|\s*$)/g, '$1^$2')
    .replace(/\s+/g, ' ')
    .trim();
}

async function runBrowserOcrFallback(file: Blob, angleMode: AngleMode): Promise<OcrResult> {
  const t0 = performance.now();
  try {
    const Tesseract = await import('tesseract.js');
    const result = await Tesseract.recognize(file, 'eng');
    const recognized = cleanBrowserOcrText(result.data.text || '');
    const elapsedMs = Math.round(performance.now() - t0);

    if (!recognized) {
      return {
        ok: false,
        recognizedLatex: '',
        ocrEngine: 'tesseract.js',
        elapsedMs,
        error: 'No math expression could be detected in the image. Try cropping closer to the equation.',
      };
    }

    const solution = await computeExpression(recognized, {
      action: 'auto',
      angleMode,
      parameters: {},
      includeSteps: true,
      backendOnline: true,
    });

    return {
      ok: true,
      recognizedLatex: recognized,
      rawText: result.data.text,
      ocrEngine: 'tesseract.js (browser)',
      elapsedMs,
      solution,
    };
  } catch (err) {
    return {
      ok: false,
      recognizedLatex: '',
      ocrEngine: 'tesseract.js',
      elapsedMs: Math.round(performance.now() - t0),
      error: err instanceof Error ? err.message : 'Browser OCR failed.',
    };
  }
}

export async function scanMathPhoto(
  file: Blob,
  filename: string,
  angleMode: AngleMode
): Promise<OcrResult> {
  try {
    const form = new FormData();
    form.append('file', file, filename);
    form.append('angleMode', angleMode);

    const res = await fetch('/api/ocr', {
      method: 'POST',
      body: form,
    });
    if (res.ok) {
      return (await res.json()) as OcrResult;
    }
    // In serverless deployments (e.g. Vercel), /api/ocr returns 501 -> use browser tesseract.js OCR!
    if (res.status === 501 || res.status === 404 || res.status === 405) {
      return await runBrowserOcrFallback(file, angleMode);
    }
    return await runBrowserOcrFallback(file, angleMode);
  } catch {
    return await runBrowserOcrFallback(file, angleMode);
  }
}
