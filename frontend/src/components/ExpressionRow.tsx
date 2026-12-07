import React, { useState } from 'react';
import {
  Code2,
  Copy,
  Eye,
  EyeOff,
  ListOrdered,
  Palette,
  Sliders,
  Trash2,
} from 'lucide-react';
import type {
  ComputeAction,
  ExpressionItem,
  LineStyle,
  SliderConfig,
} from '../types/math';
import { CURVE_PALETTE } from '../data/examples';
import { MathInput, type MathInputHandle } from './MathInput';
import { MathDisplay } from './MathDisplay';
import { SliderControl } from './SliderControl';

interface ExpressionRowProps {
  index: number;
  item: ExpressionItem;
  isFocused: boolean;
  missingParams: string[];
  isGraphable: boolean;
  onFocus: (id: string, handle: MathInputHandle) => void;
  onChangeLatex: (id: string, latex: string) => void;
  onUpdate: (id: string, patch: Partial<ExpressionItem>) => void;
  onUpdateSlider: (id: string, patch: Partial<SliderConfig>) => void;
  onSliderValue: (id: string, value: number) => void;
  onRunAction: (id: string, action: ComputeAction) => void;
  onOpenSteps: (id: string) => void;
  onAddSlider: (varName: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onEnter: (id: string) => void;
}

const ACTION_LABELS: Record<string, string> = {
  solve: 'Solve',
  factor: 'Factor',
  expand: 'Expand',
  simplify: 'Simplify',
  differentiate: 'd/dx',
  integrate: '∫ dx',
  series: 'Series',
  det: 'det',
  inverse: 'A⁻¹',
  transpose: 'Aᵀ',
  rref: 'RREF',
  eigenvals: 'Eigen',
};

export const ExpressionRow: React.FC<ExpressionRowProps> = ({
  index,
  item,
  isFocused,
  missingParams,
  isGraphable,
  onFocus,
  onChangeLatex,
  onUpdate,
  onUpdateSlider,
  onSliderValue,
  onRunAction,
  onOpenSteps,
  onAddSlider,
  onDuplicate,
  onDelete,
  onEnter,
}) => {
  const [styleOpen, setStyleOpen] = useState(false);

  const res = item.result;
  const hasDistinctDecimal =
    Boolean(res?.ok && res.decimalLatex && res.exactLatex && res.decimalLatex !== res.exactLatex);
  const displayLatex =
    item.showDecimal && res?.decimalLatex ? res.decimalLatex : res?.exactLatex ?? '';

  const chipActions = (res?.actions ?? []).filter((a) => a in ACTION_LABELS).slice(0, 5);

  return (
    <div
      className={`expr-row ${isFocused ? 'is-focused' : ''}`}
      onClick={() => {
        if (!isFocused) onUpdate(item.id, {});
      }}
    >
      {/* Left Desmos-style color & visibility rail */}
      <div className="expr-gutter">
        <span className="expr-index">{index + 1}</span>
        {isGraphable ? (
          <button
            type="button"
            className={`expr-color-dot ${item.visible ? '' : 'is-hidden'}`}
            style={{
              backgroundColor: item.visible ? item.color : 'transparent',
              borderColor: item.color,
            }}
            title={item.visible ? 'Hide on graph' : 'Show on graph'}
            onClick={(e) => {
              e.stopPropagation();
              onUpdate(item.id, { visible: !item.visible });
            }}
          >
            {item.visible ? <Eye size={11} /> : <EyeOff size={11} />}
          </button>
        ) : (
          <div
            className="expr-kind-badge"
            title={item.sliderVar ? 'Parameter slider' : 'Calculation'}
          >
            {item.sliderVar ? <Sliders size={12} /> : '='}
          </div>
        )}
      </div>

      {/* Main expression body */}
      <div className="expr-body">
        <div className="expr-input-line">
          <div className="expr-math-wrap">
            <MathInput
              id={`expr-input-${item.id}`}
              value={item.latex}
              rawMode={Boolean(item.rawMode)}
              onChange={(val) => onChangeLatex(item.id, val)}
              onFocus={(handle) => onFocus(item.id, handle)}
              onEnter={() => onEnter(item.id)}
              ariaLabel={`Expression ${index + 1}`}
            />
          </div>

          <div className="expr-row-tools">
            {isGraphable && (
              <button
                type="button"
                className="icon-mini-btn"
                title="Curve color & line style"
                onClick={(e) => {
                  e.stopPropagation();
                  setStyleOpen((v) => !v);
                }}
              >
                <Palette size={13} />
              </button>
            )}
            <button
              type="button"
              className={`icon-mini-btn ${item.rawMode ? 'is-active' : ''}`}
              title={item.rawMode ? 'Switch to Visual Math' : 'Edit Raw LaTeX'}
              onClick={(e) => {
                e.stopPropagation();
                onUpdate(item.id, { rawMode: !item.rawMode });
              }}
            >
              <Code2 size={13} />
            </button>
            <button
              type="button"
              className="icon-mini-btn"
              title="Duplicate expression"
              onClick={(e) => {
                e.stopPropagation();
                onDuplicate(item.id);
              }}
            >
              <Copy size={13} />
            </button>
            <button
              type="button"
              className="icon-mini-btn icon-mini-btn--danger"
              title="Delete expression"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(item.id);
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        {/* Inline color & stroke popover */}
        {styleOpen && isGraphable && (
          <div className="style-popover" onClick={(e) => e.stopPropagation()}>
            <div className="style-swatches">
              {CURVE_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`swatch-btn ${item.color === c ? 'is-selected' : ''}`}
                  style={{ backgroundColor: c }}
                  onClick={() => onUpdate(item.id, { color: c })}
                />
              ))}
            </div>
            <div className="style-strokes">
              {(['solid', 'dashed', 'dotted'] as LineStyle[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`stroke-btn ${item.lineStyle === st ? 'is-selected' : ''}`}
                  onClick={() => onUpdate(item.id, { lineStyle: st })}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Desmos-style slider control if this row defines a parameter */}
        {item.slider && item.sliderVar && item.sliderValue !== undefined && (
          <SliderControl
            variable={item.sliderVar}
            value={item.sliderValue}
            config={item.slider}
            color={item.color}
            onValueChange={(v) => onSliderValue(item.id, v)}
            onConfigChange={(patch) => onUpdateSlider(item.id, patch)}
          />
        )}

        {/* Desmos-style "add slider" prompt for unbound parameters */}
        {missingParams.length > 0 && (
          <div className="add-slider-bar">
            <span className="add-slider-label">add slider:</span>
            {missingParams.map((p) => (
              <button
                key={p}
                type="button"
                className="add-slider-pill"
                onClick={() => onAddSlider(p)}
              >
                {p}
              </button>
            ))}
            {missingParams.length > 1 && (
              <button
                type="button"
                className="add-slider-pill add-slider-pill--all"
                onClick={() => missingParams.forEach((p) => onAddSlider(p))}
              >
                all
              </button>
            )}
          </div>
        )}

        {/* Live Result & Photomath Action Chips */}
        {item.latex.trim() && !item.sliderVar && (
          <div className="expr-footer">
            {item.loading ? (
              <div className="expr-result-strip is-loading">Computing…</div>
            ) : res?.ok && displayLatex ? (
              <div className="expr-result-strip">
                <span className="expr-result-eq">{res.isApproximate ? '≈' : '='}</span>
                <div className="expr-result-math">
                  <MathDisplay latex={displayLatex} />
                </div>
                {hasDistinctDecimal && (
                  <button
                    type="button"
                    className="sd-toggle-btn"
                    title="Switch between Exact and Decimal form (Photomath S⇔D)"
                    onClick={() => onUpdate(item.id, { showDecimal: !item.showDecimal })}
                  >
                    {item.showDecimal ? 'Exact' : 'Dec'}
                  </button>
                )}
              </div>
            ) : res && !res.ok && res.error ? (
              <div className="expr-error-strip">{res.error}</div>
            ) : null}

            {/* Action Chips Row */}
            {(chipActions.length > 0 || (res?.steps && res.steps.length > 0)) && (
              <div className="action-chips-row">
                {res?.steps && res.steps.length > 0 && (
                  <button
                    type="button"
                    className="action-chip action-chip--primary"
                    onClick={() => onOpenSteps(item.id)}
                  >
                    <ListOrdered size={12} />
                    <span>Show Steps ({res.steps.length})</span>
                  </button>
                )}
                {chipActions.map((act) => (
                  <button
                    key={act}
                    type="button"
                    className={`action-chip ${item.activeAction === act ? 'is-active' : ''}`}
                    onClick={() => onRunAction(item.id, act as ComputeAction)}
                  >
                    {ACTION_LABELS[act]}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
