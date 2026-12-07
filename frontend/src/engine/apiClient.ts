import type { AngleMode, ComputeAction, ComputeResult, OcrResult } from '../types/math';
import { evaluateLocally } from './clientMath';
import { cleanBrowserOcrMath, preprocessImageForBrowserOcr } from './ocrPreprocess';
import {
  detectInstructionFromText,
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

export interface UserProfile {
  sub: string;
  email?: string | null;
  name?: string | null;
  picture?: string | null;
  provider: string;
}

export interface AuthStatus {
  protected: boolean;
  authenticated: boolean;
  requireEmail: boolean;
  googleEnabled?: boolean;
  googleClientId?: string | null;
  inviteCodeEnabled?: boolean;
  user?: string | null;
  profile?: UserProfile | null;
}

export interface HistoryEntry {
  id: string;
  latex: string;
  exactLatex?: string | null;
  decimalLatex?: string | null;
  kind?: string | null;
  action?: string | null;
  source?: string | null;
  createdAt: number;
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
): Promise<{ ok: boolean; user?: string; profile?: UserProfile; error?: string }> {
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
    return { ok: true, user: data.user, profile: data.profile };
  } catch {
    return { ok: false, error: 'Unable to reach authentication server.' };
  }
}

export async function loginWithGoogle(
  credential: string
): Promise<{ ok: boolean; user?: string; profile?: UserProfile; error?: string }> {
  try {
    const res = await fetch('/api/auth/google', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || data.detail || 'Google sign-in failed.' };
    }
    return { ok: true, user: data.user, profile: data.profile };
  } catch {
    return { ok: false, error: 'Unable to verify Google account with server.' };
  }
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // ignore
  }
}

export async function fetchUserHistory(): Promise<{ items: HistoryEntry[]; storage: string }> {
  try {
    const res = await fetch('/api/history', { credentials: 'same-origin' });
    if (!res.ok) return { items: [], storage: 'browser' };
    const data = await res.json();
    return {
      items: Array.isArray(data.items) ? (data.items as HistoryEntry[]) : [],
      storage: typeof data.storage === 'string' ? data.storage : 'sqlite',
    };
  } catch {
    return { items: [], storage: 'browser' };
  }
}

export async function saveHistoryEntry(entry: {
  latex: string;
  exactLatex?: string | null;
  decimalLatex?: string | null;
  kind?: string;
  action?: string;
  source?: string;
}): Promise<HistoryEntry | null> {
  try {
    const res = await fetch('/api/history', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.item ?? null;
  } catch {
    return null;
  }
}

export async function deleteHistoryEntry(id: string): Promise<void> {
  try {
    await fetch(`/api/history/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
  } catch {
    // ignore
  }
}

export async function clearUserHistory(): Promise<void> {
  try {
    await fetch('/api/history', { method: 'DELETE', credentials: 'same-origin' });
  } catch {
    // ignore
  }
}

export async function fetchUserPrefs(): Promise<{
  theme?: 'light' | 'dark';
  angleMode?: AngleMode;
  piGrid?: boolean;
  mode?: 'calculator' | 'studio';
}> {
  try {
    const res = await fetch('/api/prefs', { credentials: 'same-origin' });
    if (!res.ok) return {};
    const data = await res.json();
    return data.prefs || {};
  } catch {
    return {};
  }
}

export async function saveUserPrefs(prefs: {
  theme?: 'light' | 'dark';
  angleMode?: AngleMode;
  piGrid?: boolean;
  mode?: 'calculator' | 'studio';
}): Promise<void> {
  try {
    await fetch('/api/prefs', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
    });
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
  } = options;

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

  // 1. Primary browser engine: 2D Neural Vision Transformer (Xenova/texify2 q8)
  try {
    onProgress?.('Loading 2D Neural Math OCR (cached in browser after first use)…');
    const neural = await recognizeMathWithNeuralBrowser(file, (p: NeuralOcrProgress) => {
      if (p.status === 'recognizing') {
        onProgress?.('Reading 2D math & instructions with Neural Vision…');
      } else if (typeof p.progress === 'number') {
        onProgress?.(`Downloading 2D Math Model (one-time cache): ${p.progress}%`);
      }
    });

    if (neural.latex) {
      onProgress?.('Solving step-by-step with SymPy CAS…');
      const solution = await computeExpression(neural.latex, {
        action: neural.action,
        angleMode,
        parameters: {},
        includeSteps: true,
        backendOnline: true,
      });
      return {
        ok: true,
        recognizedLatex: neural.latex,
        rawText: neural.rawText,
        detectedInstruction: neural.instruction,
        detectedAction: neural.action,
        ocrEngine: 'texify2-neural (browser)',
        elapsedMs: neural.elapsedMs,
        solution,
      };
    }
  } catch {
    // Fall through gracefully to lightweight Tesseract.js if browser WASM runs out of memory
  }

  // 2. Lightweight fallback: Preprocessed Tesseract.js + instruction detector
  try {
    onProgress?.('Running lightweight browser OCR…');
    const preprocessed = await preprocessImageForBrowserOcr(file);
    const Tesseract = await import('tesseract.js');
    const result = await Tesseract.recognize(preprocessed, 'eng');
    const rawText = result.data.text || '';
    const recognized = cleanBrowserOcrMath(rawText);
    const detected = detectInstructionFromText(rawText);
    const effectiveAction: ComputeAction =
      recognized.startsWith('\\int') || recognized.startsWith('\\lim') || recognized.startsWith('\\frac{d')
        ? 'auto'
        : detected.action;
    const elapsedMs = Math.round(performance.now() - t0);

    if (!recognized) {
      return {
        ok: false,
        recognizedLatex: '',
        ocrEngine: 'tesseract.js',
        elapsedMs,
        error: 'No math expression could be detected. Try dragging a tighter crop box around the equation or enabling AI Vision Boost.',
      };
    }

    const solution = await computeExpression(recognized, {
      action: effectiveAction,
      angleMode,
      parameters: {},
      includeSteps: true,
      backendOnline: true,
    });

    return {
      ok: true,
      recognizedLatex: recognized,
      rawText,
      detectedInstruction: detected.instruction,
      detectedAction: effectiveAction,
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
    onProgress?.('Scanning screenshot & reading instructions…');
    const form = new FormData();
    form.append('file', file, filename);
    form.append('angleMode', angleMode);

    const headers: Record<string, string> = {};
    const savedVisionKey = getSavedVisionKey();
    if (savedVisionKey) {
      headers['x-vision-api-key'] = savedVisionKey;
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
    return await runBrowserOcrFallback(file, angleMode, onProgress);
  } catch {
    return await runBrowserOcrFallback(file, angleMode, onProgress);
  }
}
