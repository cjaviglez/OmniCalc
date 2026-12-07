import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Sparkles, X } from 'lucide-react';
import type { ComputeResult } from '../types/math';
import { MathDisplay } from './MathDisplay';

interface StepsPanelProps {
  result: ComputeResult | null;
  onClose: () => void;
}

export const StepsPanel: React.FC<StepsPanelProps> = ({ result, onClose }) => {
  const [showDecimal, setShowDecimal] = useState(false);
  const [expandedDetail, setExpandedDetail] = useState<Record<number, boolean>>({});
  const [copied, setCopied] = useState(false);

  if (!result) return null;

  const hasDecimal = Boolean(
    result.decimalLatex && result.exactLatex && result.decimalLatex !== result.exactLatex
  );
  const answerLatex =
    showDecimal && result.decimalLatex ? result.decimalLatex : result.exactLatex;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(answerLatex);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <aside className="steps-drawer" aria-label="Step-by-step solution">
      <div className="steps-header">
        <div className="steps-header-title">
          <Sparkles size={16} />
          <h2>Step-by-Step Solution</h2>
          <span className="steps-engine-tag">
            {result.engine === 'sympy' ? 'SymPy CAS' : 'Local Engine'}
          </span>
        </div>
        <button
          type="button"
          className="icon-btn"
          title="Close steps"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>

      <div className="steps-scroll">
        {/* Problem card */}
        <div className="steps-problem-card">
          <span className="steps-section-label">Problem</span>
          <div className="steps-math-scroll">
            <MathDisplay latex={result.inputLatex} displayMode />
          </div>
        </div>

        {/* Highlighted Final Answer card */}
        <div className="steps-answer-card">
          <div className="steps-answer-top">
            <span className="steps-section-label">
              {result.isApproximate ? 'Approximate Result' : 'Exact Solution'}
            </span>
            <div className="steps-answer-actions">
              {hasDecimal && (
                <button
                  type="button"
                  className="sd-toggle-btn"
                  onClick={() => setShowDecimal((v) => !v)}
                >
                  {showDecimal ? 'Exact Form' : 'Decimal'}
                </button>
              )}
              <button
                type="button"
                className="icon-mini-btn"
                title="Copy LaTeX result"
                onClick={handleCopy}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          </div>
          <div className="steps-math-scroll">
            <MathDisplay latex={answerLatex} displayMode />
          </div>
        </div>

        {/* Photomath-style numbered rule cards */}
        <div className="steps-list">
          <span className="steps-section-label">
            Solving Steps ({result.steps.length})
          </span>
          {result.steps.length === 0 ? (
            <p className="steps-empty">
              No intermediate steps available for this expression. Try choosing a specific action like Solve, Factor, Differentiate, or Integrate.
            </p>
          ) : (
            result.steps.map((step, idx) => {
              const isOpen = expandedDetail[idx] ?? true;
              return (
                <article key={idx} className="step-card">
                  <div className="step-card-header">
                    <span className="step-num">{idx + 1}</span>
                    <div className="step-title-group">
                      <h3 className="step-title">{step.title}</h3>
                      <span className="step-rule-badge">{step.rule}</span>
                    </div>
                    {step.detail && (
                      <button
                        type="button"
                        className="icon-mini-btn"
                        title={isOpen ? 'Hide explanation' : 'Show explanation'}
                        onClick={() =>
                          setExpandedDetail((prev) => ({ ...prev, [idx]: !isOpen }))
                        }
                      >
                        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                    )}
                  </div>
                  <div className="step-math-body">
                    <MathDisplay latex={step.latex} displayMode />
                  </div>
                  {step.detail && isOpen && (
                    <p className="step-detail-text">{step.detail}</p>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
};
