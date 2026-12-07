import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Keyboard, Plus, Trash2 } from 'lucide-react';
import type {
  AngleMode,
  CompiledExpression,
  ComputeAction,
  ComputeResult,
  EvalContext,
  ExpressionItem,
  GraphSettings,
  GraphViewport,
  KeypadTab,
  SliderConfig,
  WorkspaceMode,
} from './types/math';
import { CURVE_PALETTE, type ExamplePreset } from './data/examples';
import { compileExpressionItem } from './engine/clientMath';
import {
  checkAuthStatus,
  checkBackendHealth,
  computeExpression,
  logoutSession,
  type AuthStatus,
} from './engine/apiClient';
import { AccessGate } from './components/AccessGate';
import { HeaderBar } from './components/HeaderBar';
import { ExpressionRow } from './components/ExpressionRow';
import { GraphCanvas } from './components/GraphCanvas';
import { MathKeypad } from './components/MathKeypad';
import { StepsPanel } from './components/StepsPanel';
import { PhotoSolverModal } from './components/PhotoSolverModal';
import type { MathInputHandle } from './components/MathInput';

let nextIdCounter = 1;
function genId(): string {
  return `expr-${nextIdCounter++}`;
}

const DEFAULT_VIEWPORT: GraphViewport = {
  xMin: -6.5,
  xMax: 6.5,
  yMin: -4.2,
  yMax: 4.2,
};

function createInitialExpressions(): ExpressionItem[] {
  return [
    {
      id: genId(),
      latex: '\\int_{0}^{\\pi} \\sin\\left(x\\right)\\,dx',
      color: CURVE_PALETTE[0],
      visible: true,
      lineStyle: 'solid',
      showDecimal: false,
    },
    {
      id: genId(),
      latex: 'y = a\\cos\\left(x\\right)',
      color: CURVE_PALETTE[1],
      visible: true,
      lineStyle: 'solid',
      showDecimal: false,
    },
    {
      id: genId(),
      latex: 'a = 1',
      color: CURVE_PALETTE[2],
      visible: true,
      lineStyle: 'solid',
      showDecimal: false,
      sliderVar: 'a',
      sliderValue: 1,
      slider: { min: -4, max: 4, step: 0.1, playing: false, direction: 1, speed: 1 },
    },
    {
      id: genId(),
      latex: 'x^2 - 5x + 6 = 0',
      color: CURVE_PALETTE[3],
      visible: true,
      lineStyle: 'solid',
      showDecimal: false,
    },
  ];
}

export function App() {
  const [expressions, setExpressions] = useState<ExpressionItem[]>(createInitialExpressions);
  const [focusedId, setFocusedId] = useState<string | null>(() => null);
  const [mode, setMode] = useState<WorkspaceMode>('split');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [keypadOpen, setKeypadOpen] = useState(true);
  const [keypadTab, setKeypadTab] = useState<KeypadTab>('123');
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [stepsExprId, setStepsExprId] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState(true);
  const [auth, setAuth] = useState<AuthStatus | null>(null);

  const [viewport, setViewport] = useState<GraphViewport>(DEFAULT_VIEWPORT);
  const [graphSettings, setGraphSettings] = useState<GraphSettings>({
    showGrid: true,
    showMinorGrid: true,
    showAxes: true,
    showAxisNumbers: true,
    showArrows: true,
    piGrid: true,
    highContrast: false,
    angleMode: 'rad',
  });

  const activeInputHandleRef = useRef<MathInputHandle | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const debounceTimersRef = useRef<Map<string, number>>(new Map());

  // Check private invite-only access status on mount
  useEffect(() => {
    let mounted = true;
    void checkAuthStatus().then((st) => {
      if (mounted) setAuth(st);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Sync theme attribute on document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Poll backend health on startup & periodically
  useEffect(() => {
    let mounted = true;
    const probe = async () => {
      const h = await checkBackendHealth();
      if (mounted) setBackendOnline(h.online);
    };
    void probe();
    const timer = window.setInterval(probe, 15000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);

  // Global Alt+K shortcut for toggling on-screen math keyboard
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setKeypadOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Collect active slider parameter values
  const paramsMap = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const expr of expressions) {
      if (expr.sliderVar && expr.sliderValue !== undefined && Number.isFinite(expr.sliderValue)) {
        map[expr.sliderVar] = expr.sliderValue;
      }
    }
    return map;
  }, [expressions]);

  // Compile all expressions locally for 60 FPS graphing & parameter detection
  const compiledList = useMemo<CompiledExpression[]>(() => {
    // First pass: gather user-defined function names like f(x) = ...
    const fnNames = new Set<string>();
    for (const item of expressions) {
      const m = item.latex.trim().match(/^([a-zA-Z])\s*(?:\\left)?\(\s*x\s*(?:\\right)?\)\s*=/);
      if (m) fnNames.add(m[1]);
    }
    return expressions.map((item) => compileExpressionItem(item, fnNames));
  }, [expressions]);

  // Build EvalContext including user-defined functions f(x), g(x)
  const evalCtx = useMemo<EvalContext>(() => {
    const functions: Record<string, (v: number) => number> = {};
    const baseCtx: EvalContext = {
      params: paramsMap,
      angleMode: graphSettings.angleMode,
      functions,
    };
    for (const c of compiledList) {
      if (c.fnName && c.evalExplicit) {
        const fn = c.evalExplicit;
        functions[c.fnName] = (x: number) => fn(x, baseCtx);
      }
    }
    return baseCtx;
  }, [compiledList, paramsMap, graphSettings.angleMode]);

  // Animate playing sliders smoothly at 60 FPS
  const hasPlayingSlider = useMemo(
    () => expressions.some((e) => e.slider?.playing),
    [expressions]
  );

  useEffect(() => {
    if (!hasPlayingSlider) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      setExpressions((prev) =>
        prev.map((item) => {
          if (!item.slider?.playing || !item.sliderVar || item.sliderValue === undefined) {
            return item;
          }
          const { min, max, speed, direction } = item.slider;
          const span = Math.max(0.01, max - min);
          const delta = (span / 6) * speed * dt * direction;
          let nextVal = item.sliderValue + delta;
          let nextDir = direction;
          if (nextVal >= max) {
            nextVal = max;
            nextDir = -1;
          } else if (nextVal <= min) {
            nextVal = min;
            nextDir = 1;
          }
          const rounded = Number(nextVal.toFixed(3));
          return {
            ...item,
            sliderValue: rounded,
            latex: `${item.sliderVar} = ${rounded}`,
            slider: { ...item.slider, direction: nextDir },
          };
        })
      );

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [hasPlayingSlider]);

  // Run CAS evaluation for an expression row
  const runComputeForExpr = useCallback(
    (id: string, latex: string, action: ComputeAction = 'auto', immediate = false) => {
      const existingTimer = debounceTimersRef.current.get(id);
      if (existingTimer) window.clearTimeout(existingTimer);

      const trimmed = latex.trim();
      if (!trimmed) {
        setExpressions((prev) =>
          prev.map((e) => (e.id === id ? { ...e, result: null, loading: false } : e))
        );
        return;
      }

      const execute = async () => {
        const prevCtrl = abortControllersRef.current.get(id);
        prevCtrl?.abort();
        const ctrl = new AbortController();
        abortControllersRef.current.set(id, ctrl);

        setExpressions((prev) =>
          prev.map((e) => (e.id === id ? { ...e, loading: true, activeAction: action } : e))
        );

        try {
          const res = await computeExpression(trimmed, {
            action,
            angleMode: graphSettings.angleMode,
            parameters: paramsMap,
            includeSteps: true,
            signal: ctrl.signal,
            backendOnline,
          });
          setExpressions((prev) =>
            prev.map((e) => (e.id === id ? { ...e, result: res, loading: false } : e))
          );
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setExpressions((prev) =>
            prev.map((e) => (e.id === id ? { ...e, loading: false } : e))
          );
        }
      };

      if (immediate) {
        void execute();
      } else {
        const tid = window.setTimeout(() => void execute(), 360);
        debounceTimersRef.current.set(id, tid);
      }
    },
    [graphSettings.angleMode, paramsMap, backendOnline]
  );

  // Trigger initial CAS evaluation for preloaded expressions once authenticated
  const isUnlocked = auth !== null && (!auth.protected || auth.authenticated);
  useEffect(() => {
    if (!isUnlocked) return;
    for (const item of expressions) {
      if (item.latex.trim() && !item.sliderVar && !item.result && !item.loading) {
        runComputeForExpr(item.id, item.latex, item.activeAction ?? 'auto', true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOnline, isUnlocked]);

  const handleAngleModeChange = (nextAngle: AngleMode) => {
    setGraphSettings((s) => ({ ...s, angleMode: nextAngle }));
    expressions.forEach((item) => {
      if (item.latex.trim() && !item.sliderVar) {
        void computeExpression(item.latex, {
          action: item.activeAction ?? 'auto',
          angleMode: nextAngle,
          parameters: paramsMap,
          includeSteps: true,
          backendOnline,
        }).then((res) => {
          setExpressions((prev) =>
            prev.map((e) => (e.id === item.id ? { ...e, result: res } : e))
          );
        });
      }
    });
  };

  const handleChangeLatex = (id: string, latex: string) => {
    // Check if the user typed a slider assignment like "k = 2.5"
    const sliderMatch = latex.trim().match(/^([a-zA-Z])\s*=\s*(-?\d+(?:\.\d+)?)$/);
    const isSliderVar =
      sliderMatch && !['x', 'y', 'r', 't', 'e', 'i'].includes(sliderMatch[1]);

    setExpressions((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (isSliderVar) {
          const val = parseFloat(sliderMatch[2]);
          const existingSlider = item.slider ?? {
            min: Math.min(-10, Math.floor(val - 5)),
            max: Math.max(10, Math.ceil(val + 5)),
            step: 0.1,
            playing: false,
            direction: 1 as const,
            speed: 1,
          };
          return {
            ...item,
            latex,
            sliderVar: sliderMatch[1],
            sliderValue: val,
            slider: existingSlider,
            result: null,
          };
        }
        return {
          ...item,
          latex,
          sliderVar: undefined,
          sliderValue: undefined,
          slider: undefined,
        };
      })
    );

    if (!isSliderVar) {
      runComputeForExpr(id, latex, 'auto', false);
    }
  };

  const handleAddExpression = (latex = '', precomputedResult?: ComputeResult | null) => {
    const newItem: ExpressionItem = {
      id: genId(),
      latex,
      color: CURVE_PALETTE[expressions.length % CURVE_PALETTE.length],
      visible: true,
      lineStyle: 'solid',
      showDecimal: false,
      result: precomputedResult ?? null,
    };
    setExpressions((prev) => [...prev, newItem]);
    setFocusedId(newItem.id);
    if (latex && !precomputedResult) {
      runComputeForExpr(newItem.id, latex, 'auto', true);
    }
    return newItem.id;
  };

  const handleAddSlider = (varName: string) => {
    if (expressions.some((e) => e.sliderVar === varName)) return;
    const newItem: ExpressionItem = {
      id: genId(),
      latex: `${varName} = 1`,
      color: CURVE_PALETTE[expressions.length % CURVE_PALETTE.length],
      visible: true,
      lineStyle: 'solid',
      showDecimal: false,
      sliderVar: varName,
      sliderValue: 1,
      slider: { min: -10, max: 10, step: 0.1, playing: false, direction: 1, speed: 1 },
    };
    setExpressions((prev) => [...prev, newItem]);
  };

  const handleSelectExample = (preset: ExamplePreset) => {
    const created: ExpressionItem[] = preset.expressions.map((ex, idx) => {
      const m = ex.latex.trim().match(/^([a-zA-Z])\s*=\s*(-?\d+(?:\.\d+)?)$/);
      const isSlider = Boolean(ex.slider && m);
      return {
        id: genId(),
        latex: ex.latex,
        color: CURVE_PALETTE[idx % CURVE_PALETTE.length],
        visible: true,
        lineStyle: 'solid',
        showDecimal: false,
        sliderVar: isSlider && m ? m[1] : undefined,
        sliderValue: isSlider && m ? parseFloat(m[2]) : undefined,
        slider: isSlider && ex.slider
          ? {
              min: ex.slider.min,
              max: ex.slider.max,
              step: ex.slider.step,
              playing: Boolean(ex.slider.playing),
              direction: 1,
              speed: 1,
            }
          : undefined,
      };
    });
    setExpressions(created);
    setStepsExprId(null);
    setFocusedId(created[0]?.id ?? null);
    if (preset.viewport) setViewport(preset.viewport);
    if (preset.piGrid !== undefined) {
      setGraphSettings((s) => ({ ...s, piGrid: preset.piGrid! }));
    }
    // Kick off CAS computation for each non-slider row
    created.forEach((item) => {
      if (!item.sliderVar) {
        runComputeForExpr(item.id, item.latex, 'auto', true);
      }
    });
  };

  const handleSliderValue = (id: string, value: number) => {
    setExpressions((prev) =>
      prev.map((item) =>
        item.id === id && item.sliderVar
          ? { ...item, sliderValue: value, latex: `${item.sliderVar} = ${value}` }
          : item
      )
    );
  };

  const handleUpdateSlider = (id: string, patch: Partial<SliderConfig>) => {
    setExpressions((prev) =>
      prev.map((item) =>
        item.id === id && item.slider ? { ...item, slider: { ...item.slider, ...patch } } : item
      )
    );
  };

  const handleRunAction = (id: string, action: ComputeAction) => {
    const target = expressions.find((e) => e.id === id);
    if (!target) return;
    runComputeForExpr(id, target.latex, action, true);
    setStepsExprId(id);
  };

  const handleDuplicate = (id: string) => {
    const idx = expressions.findIndex((e) => e.id === id);
    if (idx === -1) return;
    const src = expressions[idx];
    const copy: ExpressionItem = {
      ...src,
      id: genId(),
      color: CURVE_PALETTE[(expressions.length + 1) % CURVE_PALETTE.length],
    };
    setExpressions((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
  };

  const handleDelete = (id: string) => {
    if (stepsExprId === id) setStepsExprId(null);
    setExpressions((prev) => {
      const next = prev.filter((e) => e.id !== id);
      if (next.length === 0) {
        return [
          {
            id: genId(),
            latex: '',
            color: CURVE_PALETTE[0],
            visible: true,
            lineStyle: 'solid',
            showDecimal: false,
          },
        ];
      }
      return next;
    });
  };

  const handleKeypadInsert = (snippet: string) => {
    if (activeInputHandleRef.current) {
      activeInputHandleRef.current.insert(snippet);
    } else if (expressions.length > 0) {
      const targetId = focusedId ?? expressions[0].id;
      const target = expressions.find((e) => e.id === targetId);
      if (target) {
        const clean = snippet.replace(/#0|#\?/g, '');
        handleChangeLatex(target.id, target.latex + clean);
      }
    }
  };

  const handleKeypadCommand = (cmd: string) => {
    activeInputHandleRef.current?.executeCommand(cmd);
  };

  const handleKeypadEnter = () => {
    const cur = expressions.find((e) => e.id === focusedId);
    if (cur && cur.latex.trim()) {
      runComputeForExpr(cur.id, cur.latex, 'auto', true);
    }
    handleAddExpression('');
  };

  const activeStepsResult = useMemo(() => {
    if (!stepsExprId) return null;
    return expressions.find((e) => e.id === stepsExprId)?.result ?? null;
  }, [stepsExprId, expressions]);

  const definedSliderVars = useMemo(
    () => new Set(expressions.filter((e) => e.sliderVar).map((e) => e.sliderVar!)),
    [expressions]
  );

  // While verifying private access status, render clean blank surface
  if (auth === null) {
    return <div className="access-gate-shell" />;
  }

  // Enforce private invite-only gate before revealing calculator or grapher
  if (auth.protected && !auth.authenticated) {
    return (
      <AccessGate
        requireEmail={auth.requireEmail}
        onAuthenticated={(user) =>
          setAuth({ ...auth, authenticated: true, user })
        }
      />
    );
  }

  return (
    <div className={`studio-shell studio-shell--${mode}`}>
      <HeaderBar
        mode={mode}
        angleMode={graphSettings.angleMode}
        theme={theme}
        backendOnline={backendOnline}
        keypadOpen={keypadOpen}
        protectedMode={auth.protected}
        onLogout={async () => {
          await logoutSession();
          setAuth({ ...auth, authenticated: false, user: null });
        }}
        onModeChange={setMode}
        onAngleModeChange={handleAngleModeChange}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        onToggleKeypad={() => setKeypadOpen((v) => !v)}
        onOpenPhotoModal={() => setPhotoModalOpen(true)}
        onSelectExample={handleSelectExample}
      />

      <main className="studio-main">
        {/* Left Rail: Expressions, Calculations, Sliders, Action Chips */}
        {mode !== 'graph' && (
          <section className="expr-rail" aria-label="Expressions and calculator workspace">
            <div className="expr-rail-header">
              <button
                type="button"
                id="add-expression-btn"
                className="rail-add-btn"
                onClick={() => handleAddExpression('')}
              >
                <Plus size={15} />
                <span>Add Expression</span>
              </button>

              <div className="rail-header-actions">
                <button
                  type="button"
                  className="rail-icon-pill"
                  title="Scan equation from photo"
                  onClick={() => setPhotoModalOpen(true)}
                >
                  <Camera size={14} />
                  <span>Photo</span>
                </button>
                <button
                  type="button"
                  className="rail-icon-pill"
                  title="Clear all expressions"
                  onClick={() => {
                    const fresh = genId();
                    setStepsExprId(null);
                    setFocusedId(fresh);
                    setExpressions([
                      {
                        id: fresh,
                        latex: '',
                        color: CURVE_PALETTE[0],
                        visible: true,
                        lineStyle: 'solid',
                        showDecimal: false,
                      },
                    ]);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            <div className="expr-list">
              {expressions.map((item, idx) => {
                const compiled = compiledList[idx];
                const isGraphable = Boolean(
                  compiled &&
                    ['explicit', 'implicit', 'inequality', 'polar', 'parametric', 'point', 'definite_integral'].includes(
                      compiled.kind
                    )
                );
                const missingParams = (compiled?.freeParams ?? []).filter(
                  (p) => !definedSliderVars.has(p)
                );

                return (
                  <ExpressionRow
                    key={item.id}
                    index={idx}
                    item={item}
                    isFocused={focusedId === item.id}
                    missingParams={missingParams}
                    isGraphable={isGraphable}
                    onFocus={(id, handle) => {
                      setFocusedId(id);
                      activeInputHandleRef.current = handle;
                    }}
                    onChangeLatex={handleChangeLatex}
                    onUpdate={(id, patch) => {
                      setFocusedId(id);
                      if (Object.keys(patch).length > 0) {
                        setExpressions((prev) =>
                          prev.map((e) => (e.id === id ? { ...e, ...patch } : e))
                        );
                      }
                    }}
                    onUpdateSlider={handleUpdateSlider}
                    onSliderValue={handleSliderValue}
                    onRunAction={handleRunAction}
                    onOpenSteps={(id) => setStepsExprId(id)}
                    onAddSlider={handleAddSlider}
                    onDuplicate={handleDuplicate}
                    onDelete={handleDelete}
                    onEnter={(id) => {
                      const target = expressions.find((e) => e.id === id);
                      if (target?.latex.trim()) {
                        runComputeForExpr(id, target.latex, target.activeAction ?? 'auto', true);
                      }
                      handleAddExpression('');
                    }}
                  />
                );
              })}
            </div>

            {!keypadOpen && (
              <button
                type="button"
                className="rail-show-keypad-btn"
                onClick={() => setKeypadOpen(true)}
              >
                <Keyboard size={15} />
                <span>Show Math Keyboard</span>
              </button>
            )}
          </section>
        )}

        {/* Photomath-style Step-by-Step Drawer */}
        {activeStepsResult && (
          <StepsPanel
            result={activeStepsResult}
            onClose={() => setStepsExprId(null)}
          />
        )}

        {/* Right Stage: Desmos-Style Interactive 2D Graphing Engine */}
        {mode !== 'calculator' && (
          <section className="graph-pane" aria-label="Interactive 2D graphing canvas">
            <GraphCanvas
              compiled={compiledList}
              evalCtx={evalCtx}
              viewport={viewport}
              settings={graphSettings}
              theme={theme}
              focusedExprId={focusedId}
              onViewportChange={setViewport}
              onSettingsChange={(patch) => {
                if (patch.angleMode && patch.angleMode !== graphSettings.angleMode) {
                  handleAngleModeChange(patch.angleMode);
                } else {
                  setGraphSettings((prev) => ({ ...prev, ...patch }));
                }
              }}
              onResetViewport={() => setViewport(DEFAULT_VIEWPORT)}
            />
          </section>
        )}
      </main>

      {/* Bottom Docked Interactive Math Keypad */}
      <MathKeypad
        open={keypadOpen}
        activeTab={keypadTab}
        onTabChange={setKeypadTab}
        onClose={() => setKeypadOpen(false)}
        onInsert={handleKeypadInsert}
        onCommand={handleKeypadCommand}
        onEnter={handleKeypadEnter}
      />

      {/* Photomath-style Photo / Camera OCR Scanner Modal */}
      <PhotoSolverModal
        open={photoModalOpen}
        angleMode={graphSettings.angleMode}
        backendOnline={backendOnline}
        onClose={() => setPhotoModalOpen(false)}
        onAddToWorkspace={(latex, sol) => {
          const newId = handleAddExpression(latex, sol);
          if (sol?.ok && sol.steps.length > 0) {
            setStepsExprId(newId);
          }
        }}
      />
    </div>
  );
}

export default App;
