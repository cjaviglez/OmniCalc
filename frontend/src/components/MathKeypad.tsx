import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  CornerDownLeft,
  Delete,
  Redo2,
  Undo2,
} from 'lucide-react';
import type { KeypadTab } from '../types/math';

interface KeyDef {
  label: string;
  sub?: string;
  insert?: string;
  command?: string;
  variant?: 'num' | 'op' | 'fn' | 'accent' | 'muted';
  wide?: boolean;
}

interface MathKeypadProps {
  open: boolean;
  activeTab: KeypadTab;
  onTabChange: (tab: KeypadTab) => void;
  onClose: () => void;
  onInsert: (latex: string) => void;
  onCommand: (cmd: string) => void;
  onEnter: () => void;
}

const TAB_LABELS: Array<{ id: KeypadTab; label: string }> = [
  { id: '123', label: '123' },
  { id: 'fx', label: 'f(x)' },
  { id: 'calc', label: '∫ dx' },
  { id: 'matrix', label: '[M]' },
  { id: 'abc', label: 'ABC' },
];

const KEYS_123: KeyDef[] = [
  { label: 'x', insert: 'x', variant: 'fn' },
  { label: 'y', insert: 'y', variant: 'fn' },
  { label: 'a²', insert: '^2', variant: 'fn' },
  { label: 'aᵇ', insert: '^{#0}', variant: 'fn' },
  { label: '7', insert: '7', variant: 'num' },
  { label: '8', insert: '8', variant: 'num' },
  { label: '9', insert: '9', variant: 'num' },
  { label: '÷', insert: '\\frac{#0}{#?}', variant: 'op' },
  { label: '(', insert: '\\left(#0\\right)', variant: 'fn' },
  { label: ')', insert: ')', variant: 'fn' },

  { label: '√', insert: '\\sqrt{#0}', variant: 'fn' },
  { label: 'ⁿ√', insert: '\\sqrt[#0]{#?}', variant: 'fn' },
  { label: '|a|', insert: '\\left|#0\\right|', variant: 'fn' },
  { label: 'a/b', insert: '\\frac{#0}{#?}', variant: 'fn' },
  { label: '4', insert: '4', variant: 'num' },
  { label: '5', insert: '5', variant: 'num' },
  { label: '6', insert: '6', variant: 'num' },
  { label: '×', insert: '\\cdot ', variant: 'op' },
  { label: '<', insert: '<', variant: 'fn' },
  { label: '>', insert: '>', variant: 'fn' },

  { label: 'π', insert: '\\pi', variant: 'fn' },
  { label: 'e', insert: 'e', variant: 'fn' },
  { label: '≤', insert: '\\le ', variant: 'fn' },
  { label: '≥', insert: '\\ge ', variant: 'fn' },
  { label: '1', insert: '1', variant: 'num' },
  { label: '2', insert: '2', variant: 'num' },
  { label: '3', insert: '3', variant: 'num' },
  { label: '−', insert: '-', variant: 'op' },
  { label: ',', insert: ',', variant: 'fn' },
  { label: '%', insert: '\\%', variant: 'fn' },

  { label: '∫', insert: '\\int_{#0}^{#?}#?\\,dx', variant: 'fn' },
  { label: 'd/dx', insert: '\\frac{d}{dx}\\left(#0\\right)', variant: 'fn' },
  { label: 'sin', insert: '\\sin\\left(#0\\right)', variant: 'fn' },
  { label: 'ln', insert: '\\ln\\left(#0\\right)', variant: 'fn' },
  { label: '0', insert: '0', variant: 'num' },
  { label: '.', insert: '.', variant: 'num' },
  { label: '=', insert: '=', variant: 'op' },
  { label: '+', insert: '+', variant: 'op' },
];

const KEYS_FX: KeyDef[] = [
  { label: 'sin', insert: '\\sin\\left(#0\\right)', variant: 'fn' },
  { label: 'cos', insert: '\\cos\\left(#0\\right)', variant: 'fn' },
  { label: 'tan', insert: '\\tan\\left(#0\\right)', variant: 'fn' },
  { label: 'csc', insert: '\\csc\\left(#0\\right)', variant: 'fn' },
  { label: 'sec', insert: '\\sec\\left(#0\\right)', variant: 'fn' },
  { label: 'cot', insert: '\\cot\\left(#0\\right)', variant: 'fn' },
  { label: 'sin⁻¹', insert: '\\arcsin\\left(#0\\right)', variant: 'fn' },
  { label: 'cos⁻¹', insert: '\\arccos\\left(#0\\right)', variant: 'fn' },

  { label: 'tan⁻¹', insert: '\\arctan\\left(#0\\right)', variant: 'fn' },
  { label: 'sinh', insert: '\\sinh\\left(#0\\right)', variant: 'fn' },
  { label: 'cosh', insert: '\\cosh\\left(#0\\right)', variant: 'fn' },
  { label: 'tanh', insert: '\\tanh\\left(#0\\right)', variant: 'fn' },
  { label: 'ln', insert: '\\ln\\left(#0\\right)', variant: 'fn' },
  { label: 'log₁₀', insert: '\\log\\left(#0\\right)', variant: 'fn' },
  { label: 'log_b', insert: '\\log_{#0}\\left(#?\\right)', variant: 'fn' },
  { label: 'eˣ', insert: 'e^{#0}', variant: 'fn' },

  { label: 'n!', insert: '!', variant: 'fn' },
  { label: 'nCr', insert: '\\operatorname{nCr}\\left(#0,#?\\right)', variant: 'fn' },
  { label: 'nPr', insert: '\\operatorname{nPr}\\left(#0,#?\\right)', variant: 'fn' },
  { label: '⌊x⌋', insert: '\\lfloor #0 \\rfloor', variant: 'fn' },
  { label: '⌈x⌉', insert: '\\lceil #0 \\rceil', variant: 'fn' },
  { label: 'mod', insert: '\\operatorname{mod}\\left(#0,#?\\right)', variant: 'fn' },
  { label: 'gcd', insert: '\\operatorname{gcd}\\left(#0,#?\\right)', variant: 'fn' },
  { label: 'lcm', insert: '\\operatorname{lcm}\\left(#0,#?\\right)', variant: 'fn' },
];

const KEYS_CALC: KeyDef[] = [
  { label: '∫ f dx', sub: 'Indefinite', insert: '\\int #0\\,dx', variant: 'fn' },
  { label: '∫ₐᵇ f dx', sub: 'Definite', insert: '\\int_{#0}^{#?}#?\\,dx', variant: 'fn' },
  { label: 'd/dx', sub: '1st Deriv', insert: '\\frac{d}{dx}\\left(#0\\right)', variant: 'fn' },
  { label: 'd²/dx²', sub: '2nd Deriv', insert: '\\frac{d^2}{dx^2}\\left(#0\\right)', variant: 'fn' },
  { label: '∂/∂x', sub: 'Partial', insert: '\\frac{\\partial}{\\partial x}\\left(#0\\right)', variant: 'fn' },
  { label: 'lim', sub: 'x → a', insert: '\\lim_{x\\to #0}#?', variant: 'fn' },

  { label: 'lim⁺', sub: 'Right', insert: '\\lim_{x\\to #0^{+}}#?', variant: 'fn' },
  { label: 'lim⁻', sub: 'Left', insert: '\\lim_{x\\to #0^{-}}#?', variant: 'fn' },
  { label: 'Σ', sub: 'Sum', insert: '\\sum_{k=#0}^{#?}#?', variant: 'fn' },
  { label: 'Π', sub: 'Product', insert: '\\prod_{k=#0}^{#?}#?', variant: 'fn' },
  { label: '∞', sub: 'Infinity', insert: '\\infty', variant: 'fn' },
  { label: '→', sub: 'Arrow', insert: '\\to ', variant: 'fn' },

  { label: "y'", sub: 'ODE 1st', insert: "y'", variant: 'fn' },
  { label: "y''", sub: 'ODE 2nd', insert: "y''", variant: 'fn' },
  { label: 'dx', sub: 'Diff x', insert: '\\,dx', variant: 'fn' },
  { label: 'dt', sub: 'Diff t', insert: '\\,dt', variant: 'fn' },
  { label: 'θ', sub: 'Polar', insert: '\\theta', variant: 'fn' },
  { label: 'r =', sub: 'Polar eq', insert: 'r = ', variant: 'fn' },
];

const KEYS_MATRIX: KeyDef[] = [
  {
    label: '2×2',
    sub: 'Matrix',
    insert: '\\begin{pmatrix}#0 & #? \\\\ #? & #?\\end{pmatrix}',
    variant: 'fn',
  },
  {
    label: '3×3',
    sub: 'Matrix',
    insert: '\\begin{pmatrix}#0 & #? & #? \\\\ #? & #? & #? \\\\ #? & #? & #?\\end{pmatrix}',
    variant: 'fn',
  },
  {
    label: '2×3',
    sub: 'Augment',
    insert: '\\begin{pmatrix}#0 & #? & #? \\\\ #? & #? & #?\\end{pmatrix}',
    variant: 'fn',
  },
  { label: 'det(A)', sub: 'Determinant', insert: '\\det\\begin{pmatrix}#0 & #? \\\\ #? & #?\\end{pmatrix}', variant: 'fn' },
  { label: 'A⁻¹', sub: 'Inverse', insert: '^{-1}', variant: 'fn' },
  { label: 'Aᵀ', sub: 'Transpose', insert: '^{T}', variant: 'fn' },

  { label: 'rref', sub: 'Row Reduce', insert: '\\operatorname{rref}\\left(#0\\right)', variant: 'fn' },
  { label: 'eigen', sub: 'Eigenvalues', insert: '\\operatorname{eigen}\\left(#0\\right)', variant: 'fn' },
  { label: 'i', sub: 'Imaginary', insert: 'i', variant: 'fn' },
  { label: 'Re(z)', sub: 'Real part', insert: '\\operatorname{Re}\\left(#0\\right)', variant: 'fn' },
  { label: 'Im(z)', sub: 'Imag part', insert: '\\operatorname{Im}\\left(#0\\right)', variant: 'fn' },
  { label: ';', sub: 'System sep', insert: '; ', variant: 'fn' },
];

const KEYS_ABC: KeyDef[] = [
  ...'qwertyuiop'.split('').map((c): KeyDef => ({ label: c, insert: c, variant: 'num' })),
  ...'asdfghjkl'.split('').map((c): KeyDef => ({ label: c, insert: c, variant: 'num' })),
  { label: 'θ', insert: '\\theta', variant: 'fn' },
  ...'zxcvbnm'.split('').map((c): KeyDef => ({ label: c, insert: c, variant: 'num' })),
  { label: 'α', insert: '\\alpha', variant: 'fn' },
  { label: 'β', insert: '\\beta', variant: 'fn' },
  { label: 'λ', insert: '\\lambda', variant: 'fn' },
  { label: 'ω', insert: '\\omega', variant: 'fn' },
  { label: 'φ', insert: '\\phi', variant: 'fn' },
  { label: 'σ', insert: '\\sigma', variant: 'fn' },
  { label: 'f(x)=', insert: 'f\\left(x\\right)=', variant: 'op' },
];

export const MathKeypad: React.FC<MathKeypadProps> = ({
  open,
  activeTab,
  onTabChange,
  onClose,
  onInsert,
  onCommand,
  onEnter,
}) => {
  if (!open) return null;

  const keys =
    activeTab === '123'
      ? KEYS_123
      : activeTab === 'fx'
        ? KEYS_FX
        : activeTab === 'calc'
          ? KEYS_CALC
          : activeTab === 'matrix'
            ? KEYS_MATRIX
            : KEYS_ABC;

  const gridClass =
    activeTab === '123'
      ? 'keypad-grid--10'
      : activeTab === 'fx'
        ? 'keypad-grid--8'
        : activeTab === 'calc' || activeTab === 'matrix'
          ? 'keypad-grid--6'
          : 'keypad-grid--10';

  return (
    <section className="keypad-dock" aria-label="Interactive math keyboard">
      <div className="keypad-toolbar">
        <div className="keypad-tabs" role="tablist">
          {TAB_LABELS.map((tab) => (
            <button
              key={tab.id}
              id={`keypad-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`keypad-tab ${activeTab === tab.id ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTabChange(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="keypad-nav-controls">
          <button
            type="button"
            className="keypad-util-btn"
            title="Undo"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onCommand('undo')}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="keypad-util-btn"
            title="Redo"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onCommand('redo')}
          >
            <Redo2 size={15} />
          </button>
          <button
            type="button"
            className="keypad-util-btn"
            title="Move cursor left"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onCommand('moveToPreviousChar')}
          >
            <ArrowLeft size={15} />
          </button>
          <button
            type="button"
            className="keypad-util-btn"
            title="Move cursor right"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onCommand('moveToNextChar')}
          >
            <ArrowRight size={15} />
          </button>
          <button
            type="button"
            className="keypad-util-btn"
            title="Backspace"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onCommand('deleteBackward')}
          >
            <Delete size={15} />
          </button>
          <button
            type="button"
            className="keypad-util-btn keypad-util-btn--enter"
            title="Evaluate / New Line"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onEnter}
          >
            <CornerDownLeft size={15} />
            <span>Enter</span>
          </button>
          <button
            type="button"
            id="keypad-hide-btn"
            className="keypad-util-btn"
            title="Hide keypad (Alt+K)"
            onClick={onClose}
          >
            <ChevronDown size={16} />
          </button>
        </div>
      </div>

      <div className={`keypad-grid ${gridClass}`}>
        {keys.map((k, idx) => (
          <button
            key={`${activeTab}-${idx}-${k.label}`}
            type="button"
            className={`keypad-key keypad-key--${k.variant ?? 'fn'}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (k.insert) onInsert(k.insert);
              else if (k.command) onCommand(k.command);
            }}
          >
            <span className="keypad-key-main">{k.label}</span>
            {k.sub && <span className="keypad-key-sub">{k.sub}</span>}
          </button>
        ))}
      </div>
    </section>
  );
};
