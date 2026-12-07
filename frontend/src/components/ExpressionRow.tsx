import React, { useState } from 'react';
import {
  Code2,
  Copy,
  Eye,
  EyeOff,
  LineChart,
  ListOrdered,
  Palette,
  Plus,
  Sliders,
  Table2,
  Trash2,
} from 'lucide-react';
import type {
  ComputeAction,
  EvalContext,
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
  evalExplicit?: (x: number, ctx: EvalContext) => number;
  evalCtx?: EvalContext;
  showGraphJump?: boolean;
  onFocus: (id: string, handle: MathInputHandle) => void;
  onChangeLatex: (id: string, latex: string) => void;
  onUpdate: (id: string, patch: Partial<ExpressionItem>) => void;
  onUpdateSlider: (id: string, patch: Partial<SliderConfig>) => void;
  onSliderValue: (id: string, value: number) => void;
  onRunAction: (id: string, action: ComputeAction) => void;
  onOpenSteps: (id: string) => void;
  onOpenInGraph?: (id: string) => void;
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

const DEFAULT_TABLE_XS = [-2, -1, 0, 1, 2];

export const ExpressionRow: React.FC<ExpressionRowProps> = ({
  index,
  item,
  isFocused,
  missingParams,
  isGraphable,
  evalExplicit,
  evalCtx,
  showGraphJump = false,
  onFocus,
  onChangeLatex,
  onUpdate,
  onUpdateSlider,
  onSliderValue,
  onRunAction,
  onOpenSteps,
  onOpenInGraph,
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
  const canTable = Boolean(evalExplicit && evalCtx && isGraphable && !item.sliderVar);
  const tableXs = item.tableXs ?? DEFAULT_TABLE_XS;

  const toggleTable = () => {
    if (!item.showTable) {
      onUpdate(item.id, { showTable: true, tableXs: item.tableXs ?? DEFAULT_TABLE_XS });
    } else {
      onUpdate(item.id, { showTable: false });
    }
  };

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
            {canTable && (
              <button
                type="button"
                className={`icon-mini-btn ${item.showTable ? 'is-active' : ''}`}
                title="Table of Values (x | f(x))"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleTable();
                }}
              >
                <Table2 size={13} />
              </button>
            )}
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

        {/* Desmos-style Table of Values (x | f(x)) */}
        {item.showTable && canTable && evalExplicit && evalCtx && (
          <div className="values-table-wrap" onClick={(e) => e.stopPropagation()}>
            <table className="values-table">
              <thead>
                <tr>
                  <th>x</th>
                  <th>f(x)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tableXs.map((xVal, rIdx) => {
                  const yVal = evalExplicit(xVal, evalCtx);
                  const yText = Number.isFinite(yVal) ? Number(yVal.toFixed(4)).toString() : 'undef';
                  return (
                    <tr key={rIdx}>
                      <td>
                        <input
                          type="number"
                          step="any"
                          value={xVal}
                          onChange={(e) => {
                            const next = parseFloat(e.target.value);
                            if (!Number.isFinite(next)) return;
                            const arr = [...tableXs];
                            arr[rIdx] = next;
                            onUpdate(item.id, { tableXs: arr });
                          }}
                        />
                      </td>
                      <td className="values-table-y">{yText}</td>
                      <td>
                        <button
                          type="button"
                          className="icon-mini-btn"
                          title="Remove row"
                          onClick={() => {
                            const arr = tableXs.filter((_, i) => i !== rIdx);
                            onUpdate(item.id, { tableXs: arr });
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button
              type="button"
              className="values-table-add"
              onClick={() => {
                const nextX = tableXs.length > 0 ? tableXs[tableXs.length - 1] + 1 : 0;
                onUpdate(item.id, { tableXs: [...tableXs, nextX] });
              }}
            >
              <Plus size={11} />
              <span>Add x value</span>
            </button>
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
            {(chipActions.length > 0 || (res?.steps && res.steps.length > 0) || (showGraphJump && isGraphable)) && (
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
                {showGraphJump && isGraphable && onOpenInGraph && (
                  <button
                    type="button"
                    className="action-chip"
                    onClick={() => onOpenInGraph(item.id)}
                  >
                    <LineChart size={12} />
                    <span>Graph Lab</span>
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
