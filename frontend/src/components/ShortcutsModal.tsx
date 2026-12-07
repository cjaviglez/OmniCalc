import React from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const KEYBOARD_SHORTCUTS = [
  { keys: 'int', desc: 'Indefinite integral (∫ □ dx)' },
  { keys: 'dint', desc: 'Definite integral with bounds (∫ₐᵇ □ dx)' },
  { keys: 'ddx / d2dx', desc: '1st or 2nd derivative (d/dx, d²/dx²)' },
  { keys: 'lim', desc: 'Limit (lim x → a)' },
  { keys: 'sum / prod', desc: 'Summation (Σ) or Product (Π)' },
  { keys: 'sqrt / ^ / /', desc: 'Square root, exponent, stacked fraction' },
  { keys: 'pi / inf / theta', desc: 'π, ∞, θ symbols' },
  { keys: '<=  >=  !=', desc: 'Inequalities (≤, ≥, ≠)' },
  { keys: 'Alt + K', desc: 'Show / Hide on-screen Math Keypad' },
  { keys: 'Alt + 1 / 2 / 3', desc: 'Switch Calculator / Desmos Graph / Split Studio' },
  { keys: 'Ctrl + V (in Scanner)', desc: 'Paste screenshot directly into Photo Math Scanner' },
];

const GRAPH_SYNTAX = [
  { expr: 'y = a sin(bx + c)', note: 'Auto-creates animated sliders for a, b, c' },
  { expr: 'x^2 + y^2 = 16', note: 'Implicit conics & curves (Marching Squares)' },
  { expr: 'y > 0.25x^2 - 3', note: 'Shaded inequalities with dashed/solid bounds' },
  { expr: 'r = 3 cos(4θ)', note: 'Polar coordinate curves' },
  { expr: '(cos(t), sin(t))', note: 'Parametric curves (t ∈ [0, 2π])' },
  { expr: '∫₀^π sin(x) dx', note: 'Exact integral + shaded area on the graph' },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Keyboard Shortcuts and Guide">
      <div className="shortcuts-modal">
        <header className="photo-modal-header">
          <div className="photo-modal-title">
            <Keyboard size={18} />
            <h2>Shortcuts &amp; Graphing Guide</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </header>

        <div className="shortcuts-modal-body">
          <section>
            <span className="steps-section-label">Physical Keyboard Shortcuts</span>
            <div className="shortcuts-table">
              {KEYBOARD_SHORTCUTS.map((row) => (
                <div key={row.keys} className="shortcut-row">
                  <kbd>{row.keys}</kbd>
                  <span>{row.desc}</span>
                </div>
              ))}
            </div>
          </section>

          <section>
            <span className="steps-section-label">Desmos-Style Graphing Syntax</span>
            <div className="shortcuts-table">
              {GRAPH_SYNTAX.map((row) => (
                <div key={row.expr} className="shortcut-row">
                  <code>{row.expr}</code>
                  <span>{row.note}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
