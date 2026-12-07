import React, { useEffect, useRef } from 'react';
import 'mathlive';
import type { MathfieldElement } from 'mathlive';

export interface MathInputHandle {
  insert: (latex: string) => void;
  executeCommand: (cmd: string) => void;
  focus: () => void;
}

interface MathInputProps {
  id: string;
  value: string;
  onChange: (latex: string) => void;
  onFocus?: (handle: MathInputHandle) => void;
  onEnter?: () => void;
  placeholder?: string;
  rawMode?: boolean;
  ariaLabel?: string;
}

const CUSTOM_SHORTCUTS: Record<string, string> = {
  int: '\\int #0\\,dx',
  dint: '\\int_{#0}^{#?}#?\\,dx',
  ddx: '\\frac{d}{dx}\\left(#0\\right)',
  d2dx: '\\frac{d^2}{dx^2}\\left(#0\\right)',
  lim: '\\lim_{x\\to #0}#?',
  sum: '\\sum_{k=#0}^{#?}#?',
  prod: '\\prod_{k=#0}^{#?}#?',
  sqrt: '\\sqrt{#0}',
  pi: '\\pi',
  inf: '\\infty',
  theta: '\\theta',
  alpha: '\\alpha',
  beta: '\\beta',
  lambda: '\\lambda',
  '<=': '\\le',
  '>=': '\\ge',
  '!=': '\\neq',
  '->': '\\to',
};

export const MathInput: React.FC<MathInputProps> = ({
  id,
  value,
  onChange,
  onFocus,
  onEnter,
  placeholder = 'Type math, e.g. \\int_0^\\pi sin(x) dx or x^2 - 4',
  rawMode = false,
  ariaLabel = 'Mathematical expression input',
}) => {
  const mfRef = useRef<MathfieldElement | null>(null);
  const textRef = useRef<HTMLInputElement | null>(null);
  const latestValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onEnterRef = useRef(onEnter);
  const onFocusRef = useRef(onFocus);

  onChangeRef.current = onChange;
  onEnterRef.current = onEnter;
  onFocusRef.current = onFocus;

  const makeHandle = (): MathInputHandle => ({
    insert: (snippet: string) => {
      if (rawMode && textRef.current) {
        const el = textRef.current;
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? el.value.length;
        const clean = snippet.replace(/#0|#\?/g, '');
        const next = el.value.slice(0, start) + clean + el.value.slice(end);
        latestValueRef.current = next;
        onChangeRef.current(next);
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(start + clean.length, start + clean.length);
        });
        return;
      }
      const mf = mfRef.current;
      if (!mf) return;
      mf.focus();
      mf.insert(snippet, { insertionMode: 'replaceSelection', selectionMode: 'placeholder' });
      const next = mf.getValue('latex');
      latestValueRef.current = next;
      onChangeRef.current(next);
    },
    executeCommand: (cmd: string) => {
      if (rawMode && textRef.current) {
        const el = textRef.current;
        if (cmd === 'deleteBackward') {
          const start = el.selectionStart ?? el.value.length;
          if (start > 0) {
            const next = el.value.slice(0, start - 1) + el.value.slice(start);
            latestValueRef.current = next;
            onChangeRef.current(next);
          }
        }
        el.focus();
        return;
      }
      const mf = mfRef.current;
      if (!mf) return;
      mf.focus();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (mf as any).executeCommand(cmd);
      const next = mf.getValue('latex');
      latestValueRef.current = next;
      onChangeRef.current(next);
    },
    focus: () => {
      if (rawMode) textRef.current?.focus();
      else mfRef.current?.focus();
    },
  });

  useEffect(() => {
    if (rawMode) return;
    const mf = mfRef.current;
    if (!mf) return;

    // Disable MathLive's built-in mobile popup keyboard in favor of OmniCalc's docked keypad
    mf.mathVirtualKeyboardPolicy = 'manual';
    mf.smartFence = true;
    mf.smartSuperscript = true;
    mf.inlineShortcuts = {
      ...mf.inlineShortcuts,
      ...CUSTOM_SHORTCUTS,
    };

    if (mf.getValue('latex') !== value) {
      mf.setValue(value, { silenceNotifications: true });
      latestValueRef.current = value;
    }

    const handleInput = () => {
      const next = mf.getValue('latex');
      latestValueRef.current = next;
      onChangeRef.current(next);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        onEnterRef.current?.();
      }
    };

    const handleFocus = () => {
      onFocusRef.current?.(makeHandle());
    };

    mf.addEventListener('input', handleInput);
    mf.addEventListener('keydown', handleKeyDown);
    mf.addEventListener('focus', handleFocus);

    return () => {
      mf.removeEventListener('input', handleInput);
      mf.removeEventListener('keydown', handleKeyDown);
      mf.removeEventListener('focus', handleFocus);
    };
  }, [rawMode]);

  // Keep MathLive in sync when external value updates (e.g. preset load, slider drag, OCR paste)
  useEffect(() => {
    if (rawMode) return;
    const mf = mfRef.current;
    if (!mf) return;
    if (value !== latestValueRef.current && mf.getValue('latex') !== value) {
      mf.setValue(value, { silenceNotifications: true });
      latestValueRef.current = value;
    }
  }, [value, rawMode]);

  if (rawMode) {
    return (
      <input
        ref={textRef}
        id={id}
        type="text"
        className="raw-latex-input"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(e) => {
          latestValueRef.current = e.target.value;
          onChange(e.target.value);
        }}
        onFocus={() => onFocus?.(makeHandle())}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onEnter?.();
          }
        }}
      />
    );
  }

  return React.createElement('math-field', {
    ref: mfRef,
    id,
    class: 'omni-math-field',
    'aria-label': ariaLabel,
    placeholder,
  });
};
