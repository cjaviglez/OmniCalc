import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Keyboard,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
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
  clearUserHistory,
  computeExpression,
  deleteHistoryEntry,
  fetchUserHistory,
  fetchUserPrefs,
  logoutSession,
  saveHistoryEntry,
  saveUserPrefs,
  type AuthStatus,
  type HistoryEntry,
  type UserProfile,
} from './engine/apiClient';
import { readPrefsCookie, writePrefsCookie } from './utils/cookies';
import { AccessGate } from './components/AccessGate';
import { HeaderBar } from './components/HeaderBar';
import { ExpressionRow } from './components/ExpressionRow';
import { GraphCanvas } from './components/GraphCanvas';
import { MathKeypad } from './components/MathKeypad';
import { StepsPanel } from './components/StepsPanel';
import { PhotoSolverModal } from './components/PhotoSolverModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { ShortcutsModal } from './components/ShortcutsModal';
import type { MathInputHandle } from './components/MathInput';

const STORAGE_KEY = 'omnicalc_workspace_v2';
const LOCAL_HISTORY_PREFIX = 'omnicalc_history_v1_';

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
      latex: '',
      color: CURVE_PALETTE[0],
      visible: true,
      lineStyle: 'solid',
      showDecimal: false,
    },
  ];
}

function loadSavedWorkspace(): {
  expressions: ExpressionItem[];
  theme: 'light' | 'dark';
  mode: WorkspaceMode;
  angleMode: AngleMode;
  piGrid: boolean;
} {
  const cookiePrefs = readPrefsCookie();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const exprs: ExpressionItem[] =
      parsed && Array.isArray(parsed.expressions) && parsed.expressions.length > 0
        ? parsed.expressions.map((e: ExpressionItem) => ({
            ...e,
            id: genId(),
            result: null,
            loading: false,
            slider: e.slider ? { ...e.slider, playing: false } : undefined,
          }))
        : createInitialExpressions();
    const theme: 'light' | 'dark' =
      cookiePrefs.theme ?? (parsed?.theme === 'dark' ? 'dark' : 'light');
    const mode: WorkspaceMode =
      cookiePrefs.mode ?? (parsed?.mode === 'studio' ? 'studio' : 'calculator');
    const angleMode: AngleMode = cookiePrefs.angleMode ?? 'rad';
    const piGrid = typeof cookiePrefs.piGrid === 'boolean' ? cookiePrefs.piGrid : false;
    return { expressions: exprs, theme, mode, angleMode, piGrid };
  } catch {
    return {
      expressions: createInitialExpressions(),
      theme: cookiePrefs.theme ?? 'light',
      mode: cookiePrefs.mode ?? 'calculator',
      angleMode: cookiePrefs.angleMode ?? 'rad',
      piGrid: typeof cookiePrefs.piGrid === 'boolean' ? cookiePrefs.piGrid : false,
    };
  }
}

function readLocalUserHistory(userKey: string): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_HISTORY_PREFIX}${userKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocalUserHistory(userKey: string, items: HistoryEntry[]): void {
  try {
    localStorage.setItem(`${LOCAL_HISTORY_PREFIX}${userKey}`, JSON.stringify(items.slice(0, 150)));
  } catch {
    // ignore quota errors
  }
}

export function App() {
  const initial = useMemo(() => loadSavedWorkspace(), []);
  const [expressions, setExpressions] = useState<ExpressionItem[]>(initial.expressions);
  const [focusedId, setFocusedId] = useState<string | null>(() => initial.expressions[0]?.id ?? null);
  const [mode, setMode] = useState<WorkspaceMode>(initial.mode);
  const [graphRailOpen, setGraphRailOpen] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(initial.theme);
  const [keypadOpen, setKeypadOpen] = useState(true);
  const [keypadTab, setKeypadTab] = useState<KeypadTab>('123');
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [stepsExprId, setStepsExprId] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState(true);
  const [serverCloudVision, setServerCloudVision] = useState(false);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [historyItems, setHistoryItems] = useState<HistoryEntry[]>([]);
  const [historyStorage, setHistoryStorage] = useState<string>('browser');

  const [viewport, setViewport] = useState<GraphViewport>(DEFAULT_VIEWPORT);
  const [graphSettings, setGraphSettings] = useState<GraphSettings>({
    showGrid: true,
    showMinorGrid: true,
    showAxes: true,
    showAxisNumbers: true,
    showArrows: true,
    piGrid: initial.piGrid,
    highContrast: false,
    angleMode: initial.angleMode,
  });

  const activeInputHandleRef = useRef<MathInputHandle | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const debounceTimersRef = useRef<Map<string, number>>(new Map());

  const activeUserKey = (auth?.profile?.email || auth?.user || 'local').toLowerCase();

  // Persist workspace cleanly in localStorage + real browser cookies for instant theme/pref recall
  useEffect(() => {
    writePrefsCookie({
      theme,
      mode,
      angleMode: graphSettings.angleMode,
      piGrid: graphSettings.piGrid,
    });
    try {
      const compact = expressions.map(({ result: _r, loading: _l, ...rest }) => rest);
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ expressions: compact, theme, mode })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [expressions, theme, mode, graphSettings.angleMode, graphSettings.piGrid]);

  // Check private access & Google Sign-In status on mount
  useEffect(() => {
    let mounted = true;
    void checkAuthStatus().then((st) => {
      if (mounted) setAuth(st);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Sync theme attribute on document root + mobile browser status bar theme-color
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0f1116' : '#ffffff');
    }
  }, [theme]);

  // Poll backend health on startup & periodically
  useEffect(() => {
    let mounted = true;
    const probe = async () => {
      const h = await checkBackendHealth();
      if (mounted) {
        setBackendOnline(h.online);
        setServerCloudVision(Boolean(h.cloudVision));
      }
    };
    void probe();
    const timer = window.setInterval(probe, 15000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);

  // Global keyboard shortcuts: Alt+K (keypad), Alt+1/2 (Calculator / Studio)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        setKeypadOpen((v) => !v);
      } else if (k === '1') {
        e.preventDefault();
        setMode('calculator');
      } else if (k === '2') {
        e.preventDefault();
        setMode('studio');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const paramsMap = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const expr of expressions) {
      if (expr.sliderVar && expr.sliderValue !== undefined && Number.isFinite(expr.sliderValue)) {
        map[expr.sliderVar] = expr.sliderValue;
      }
    }
    return map;
  }, [expressions]);

  const compiledList = useMemo<CompiledExpression[]>(() => {
    const fnNames = new Set<string>();
    for (const item of expressions) {
      const m = item.latex.trim().match(/^([a-zA-Z])\s*(?:\\left)?\(\s*x\s*(?:\\right)?\)\s*=/);
      if (m) fnNames.add(m[1]);
    }
    return expressions.map((item) => compileExpressionItem(item, fnNames));
  }, [expressions]);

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

  const isUnlocked = auth !== null && (!auth.protected || auth.authenticated);

  const recordHistory = useCallback(
    (
      latex: string,
      res: ComputeResult,
      action: ComputeAction,
      source: 'calculator' | 'graph' | 'photo'
    ) => {
      const trimmed = latex.trim();
      if (!trimmed || !res.ok || !res.exactLatex) return;
      const optimistic: HistoryEntry = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        latex: trimmed,
        exactLatex: res.exactLatex,
        decimalLatex: res.decimalLatex ?? null,
        kind: res.kind,
        action,
        source,
        createdAt: Date.now(),
      };
      setHistoryItems((prev) => {
        if (prev[0] && prev[0].latex === trimmed && prev[0].exactLatex === res.exactLatex) {
          return prev;
        }
        const next = [optimistic, ...prev].slice(0, 150);
        writeLocalUserHistory(activeUserKey, next);
        return next;
      });
      void saveHistoryEntry({
        latex: trimmed,
        exactLatex: res.exactLatex,
        decimalLatex: res.decimalLatex ?? null,
        kind: res.kind,
        action,
        source,
      }).then((saved) => {
        if (!saved) return;
        setHistoryItems((prev) => {
          const next = prev.map((it) => (it.id === optimistic.id ? saved : it));
          writeLocalUserHistory(activeUserKey, next);
          return next;
        });
      });
    },
    [activeUserKey]
  );

  // Load per-user saved history & server preferences once authenticated / signed in
  useEffect(() => {
    if (!isUnlocked) return;
    let active = true;
    const localBackup = readLocalUserHistory(activeUserKey);
    setHistoryItems(localBackup);

    void fetchUserHistory().then(({ items, storage }) => {
      if (!active) return;
      setHistoryStorage(storage);
      if (items.length > 0) {
        setHistoryItems(items);
        writeLocalUserHistory(activeUserKey, items);
      }
    });

    void fetchUserPrefs().then((prefs) => {
      if (!active) return;
      if (prefs.theme === 'dark' || prefs.theme === 'light') {
        setTheme(prefs.theme);
      }
      if (prefs.angleMode === 'rad' || prefs.angleMode === 'deg') {
        setGraphSettings((s) => ({ ...s, angleMode: prefs.angleMode! }));
      }
      if (typeof prefs.piGrid === 'boolean') {
        setGraphSettings((s) => ({ ...s, piGrid: prefs.piGrid! }));
      }
    });

    return () => {
      active = false;
    };
  }, [isUnlocked, activeUserKey]);

  // Sync user preferences to backend + HTTP cookie when signed in
  useEffect(() => {
    if (!isUnlocked) return;
    const tid = window.setTimeout(() => {
      void saveUserPrefs({
        theme,
        mode,
        angleMode: graphSettings.angleMode,
        piGrid: graphSettings.piGrid,
      });
    }, 450);
    return () => window.clearTimeout(tid);
  }, [isUnlocked, theme, mode, graphSettings.angleMode, graphSettings.piGrid]);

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
          if (res.ok && res.exactLatex && trimmed.length >= 2) {
            recordHistory(trimmed, res, action, mode === 'studio' ? 'graph' : 'calculator');
          }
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
    [graphSettings.angleMode, paramsMap, backendOnline, recordHistory, mode]
  );

  useEffect(() => {
    if (!isUnlocked) return;
    for (const item of expressions) {
      const needsUpgrade = !item.result || (backendOnline && item.result.engine === 'local');
      if (item.latex.trim() && !item.sliderVar && needsUpgrade && !item.loading) {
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

  // On desktop Calculator mode, show focused steps inline; on mobile phones open Steps only on explicit tap
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false
  );

  useEffect(() => {
    const onResize = () => setIsCompactViewport(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const activeStepsResult = useMemo(() => {
    const explicit = stepsExprId ? expressions.find((e) => e.id === stepsExprId)?.result : null;
    if (explicit) return explicit;
    if (mode === 'calculator' && !isCompactViewport) {
      const focusedRes = focusedId ? expressions.find((e) => e.id === focusedId)?.result : null;
      if (focusedRes?.ok) return focusedRes;
      return expressions.find((e) => e.result?.ok)?.result ?? null;
    }
    return null;
  }, [stepsExprId, expressions, mode, focusedId, isCompactViewport]);

  const definedSliderVars = useMemo(
    () => new Set(expressions.filter((e) => e.sliderVar).map((e) => e.sliderVar!)),
    [expressions]
  );

  if (auth === null) {
    return <div className="access-gate-shell" />;
  }

  if (auth.protected && !auth.authenticated) {
    return (
      <AccessGate
        requireEmail={auth.requireEmail}
        googleClientId={auth.googleClientId}
        inviteCodeEnabled={auth.inviteCodeEnabled ?? true}
        theme={theme}
        onAuthenticated={(user, profile) =>
          setAuth({ ...auth, authenticated: true, user, profile: profile ?? null })
        }
      />
    );
  }

  const showRail = mode === 'calculator' || graphRailOpen;

  const handleLogout = async () => {
    await logoutSession();
    setHistoryOpen(false);
    setAuth((prev) =>
      prev
        ? {
            ...prev,
            authenticated: !prev.protected,
            user: null,
            profile: null,
          }
        : prev
    );
  };

  return (
    <div className={`studio-shell studio-shell--${mode}`}>
      <HeaderBar
        mode={mode}
        angleMode={graphSettings.angleMode}
        theme={theme}
        backendOnline={backendOnline}
        keypadOpen={keypadOpen}
        protectedMode={auth.protected || Boolean(auth.profile)}
        userProfile={auth.profile ?? null}
        historyCount={historyItems.length}
        onLogout={handleLogout}
        onModeChange={(nextMode) => {
          setMode(nextMode);
          if (nextMode === 'studio') {
            setGraphRailOpen(true);
            if (isCompactViewport) setKeypadOpen(false);
          }
        }}
        onAngleModeChange={handleAngleModeChange}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        onToggleKeypad={() => setKeypadOpen((v) => !v)}
        onOpenPhotoModal={() => setPhotoModalOpen(true)}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onSelectExample={handleSelectExample}
      />

      <main className="studio-main">
        {/* Left Expression & Calculator Tape Rail (collapsible in Studio mode!) */}
        {showRail && (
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
                {mode === 'studio' && (
                  <button
                    type="button"
                    className="rail-icon-pill"
                    title="Collapse expression list for full-screen graph"
                    onClick={() => setGraphRailOpen(false)}
                  >
                    <PanelLeftClose size={14} />
                  </button>
                )}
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
                    evalExplicit={compiled?.evalExplicit}
                    evalCtx={evalCtx}
                    showGraphJump={mode === 'calculator'}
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
                    onOpenInGraph={(id) => {
                      setFocusedId(id);
                      setMode('studio');
                      setGraphRailOpen(true);
                    }}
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

        {/* Step-by-Step Panel (inline side-by-side in Calculator mode, drawer in Studio) */}
        {activeStepsResult ? (
          <StepsPanel
            result={activeStepsResult}
            onClose={() => setStepsExprId(null)}
          />
        ) : mode === 'calculator' ? (
          <aside className="calc-empty-steps">
            <Sparkles size={28} />
            <h2>Calculator &amp; Step-by-Step Workspace</h2>
            <p>
              Enter any calculation, equation, derivative, integral, limit, or matrix on the left — exact results,
              decimals, and step-by-step explanations appear right here.
            </p>
            <button
              type="button"
              className="primary-btn"
              onClick={() => setPhotoModalOpen(true)}
            >
              <Camera size={15} />
              <span>Scan a Math Screenshot</span>
            </button>
          </aside>
        ) : null}

        {/* Right Stage: Interactive 2D Graphing Canvas */}
        {mode === 'studio' && (
          <section className="graph-pane" aria-label="Interactive 2D graphing canvas">
            {!graphRailOpen && (
              <button
                type="button"
                className="graph-reopen-rail-btn"
                title="Show expression list"
                onClick={() => setGraphRailOpen(true)}
              >
                <PanelLeftOpen size={16} />
                <span>Expressions</span>
              </button>
            )}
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
        serverCloudVision={serverCloudVision}
        onClose={() => setPhotoModalOpen(false)}
        onAddToWorkspace={(latex, sol) => {
          const newId = handleAddExpression(latex, sol);
          if (sol?.ok) {
            recordHistory(latex, sol, 'auto', 'photo');
            if (sol.steps.length > 0) {
              setStepsExprId(newId);
            }
          }
        }}
      />

      {/* Per-User Calculation & Photo Scan History Drawer */}
      <HistoryDrawer
        open={historyOpen}
        items={historyItems}
        storageKind={historyStorage}
        profile={auth.profile ?? null}
        googleClientId={auth.googleClientId}
        theme={theme}
        onClose={() => setHistoryOpen(false)}
        onLoadItem={(item) => {
          const newId = handleAddExpression(item.latex);
          setFocusedId(newId);
        }}
        onDeleteItem={(id) => {
          setHistoryItems((prev) => {
            const next = prev.filter((it) => it.id !== id);
            writeLocalUserHistory(activeUserKey, next);
            return next;
          });
          void deleteHistoryEntry(id);
        }}
        onClearAll={() => {
          setHistoryItems([]);
          writeLocalUserHistory(activeUserKey, []);
          void clearUserHistory();
        }}
        onGoogleSignedIn={(user: string, profile: UserProfile) => {
          setAuth((prev) =>
            prev ? { ...prev, authenticated: true, user, profile } : prev
          );
        }}
        onLogout={handleLogout}
      />

      {/* Keyboard Shortcuts & Graphing Guide Modal */}
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

export default App;
