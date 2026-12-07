import type { AngleMode, ComputeAction, ComputeResult, OcrResult } from '../types/math';
import { evaluateLocally } from './clientMath';
import { cleanBrowserOcrMath, preprocessImageForBrowserOcr } from './ocrPreprocess';
import {
  recognizeMathWithNeuralBrowser,
  type NeuralOcrProgress,
} from './neuralMathOcr';

const GEMINI_KEY_STORAGE = 'omnicalc_gemini_vision_key';

export function getSavedVisionKey(): string {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function setSavedVisionKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch {
    // ignore storage errors
  }
}

export interface AuthStatus {
  protected: boolean;
  authenticated: boolean;
  requireEmail: boolean;
  user?: string | null;
}

export async function checkAuthStatus(): Promise<AuthStatus> {
  try {
    const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
    if (!res.ok) {
      return { protected: false, authenticated: true, requireEmail: false };
    }
    return (await res.json()) as AuthStatus;
  } catch {
    return { protected: false, authenticated: true, requireEmail: false };
  }
}

export async function loginWithInvite(
  accessCode: string,
  email?: string
): Promise<{ ok: boolean; user?: string; error?: string }> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessCode, email }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || data.detail || 'Invalid access code.' };
    }
    return { ok: true, user: data.user };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // ignore
  }
}

export async function checkBackendHealth(): Promise<{
  online: boolean;
  ocr: boolean;
  cloudVision?: boolean;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch('/api/health', {
      signal: controller.signal,
      credentials: 'same-origin',
    });
    clearTimeout(timer);
    if (!res.ok) return { online: false, ocr: false };
    const data = await res.json();
    return {
      online: data.status === 'ok',
      ocr: Boolean(data.ocr),
      cloudVision: Boolean(data.cloudVision),
    };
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
      credentials: 'same-origin',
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

async function runBrowserOcrFallback(
  file: Blob,
  angleMode: AngleMode,
  onProgress?: (msg: string) => void
): Promise<OcrResult> {
  const t0 = performance.now();

  // 1. Primary browser engine: 2D Neural Vision Transformer (Xenova/texify2) — handles integrals, bounds, exponents, radicals, fractions!
  try {
    onProgress?.('Loading 2D Neural Math OCR (cached in browser after first use)…');
    const neural = await recognizeMathWithNeuralBrowser(file, (p: NeuralOcrProgress) => {
      if (p.status === 'recognizing') {
        onProgress?.('Reading 2D math formula with Neural Vision…');
      } else if (typeof p.progress === 'number') {
        onProgress?.(`Downloading 2D Math Model (one-time cache): ${p.progress}%`);
      }
    });

    if (neural.latex) {
      onProgress?.('Solving step-by-step with SymPy CAS…');
      const solution = await computeExpression(neural.latex, {
        action: 'auto',
        angleMode,
        parameters: {},
        includeSteps: true,
        backendOnline: true,
      });
      return {
        ok: true,
        recognizedLatex: neural.latex,
        rawText: neural.rawText,
        ocrEngine: 'texify2-neural (browser)',
        elapsedMs: neural.elapsedMs,
        solution,
      };
    }
  } catch {
    // Fall through gracefully to lightweight Tesseract.js if browser lacks WebAssembly/cache space
  }

  // 2. Lightweight fallback: Preprocessed Tesseract.js for simple inline equations
  try {
    onProgress?.('Running lightweight browser OCR…');
    const preprocessed = await preprocessImageForBrowserOcr(file);
    const Tesseract = await import('tesseract.js');
    const result = await Tesseract.recognize(preprocessed, 'eng');
    const recognized = cleanBrowserOcrMath(result.data.text || '');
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
  angleMode: AngleMode,
  onProgress?: (msg: string) => void
): Promise<OcrResult> {
  try {
    onProgress?.('Scanning math photo…');
    const form = new FormData();
    form.append('file', file, filename);
    form.append('angleMode', angleMode);

    const headers: Record<string, string> = {};
    const savedVisionKey = getSavedVisionKey();
    if (savedVisionKey) {
      headers['x-gemini-api-key'] = savedVisionKey;
    }

    const res = await fetch('/api/ocr', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: form,
    });
    if (res.ok) {
      return (await res.json()) as OcrResult;
    }
    // On Vercel serverless without GEMINI_API_KEY, /api/ocr returns 501 -> use 2D Neural Browser OCR!
    return await runBrowserOcrFallback(file, angleMode, onProgress);
  } catch {
    return await runBrowserOcrFallback(file, angleMode, onProgress);
  }
}
