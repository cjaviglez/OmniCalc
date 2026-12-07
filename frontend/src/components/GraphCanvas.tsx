import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Home, Maximize2, Minus, Plus, Wrench } from 'lucide-react';
import type {
  CompiledExpression,
  EvalContext,
  GraphSettings,
  GraphViewport,
  PointOfInterest,
} from '../types/math';
import {
  renderGraph,
  screenToWorldX,
  screenToWorldY,
  worldToScreenX,
  worldToScreenY,
  type TraceState,
} from '../graph/graphRenderer';
import { findPointsOfInterest } from '../graph/poiFinder';

interface GraphCanvasProps {
  compiled: CompiledExpression[];
  evalCtx: EvalContext;
  viewport: GraphViewport;
  settings: GraphSettings;
  theme: 'light' | 'dark';
  focusedExprId: string | null;
  onViewportChange: (vp: GraphViewport) => void;
  onSettingsChange: (patch: Partial<GraphSettings>) => void;
  onResetViewport: () => void;
}

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  compiled,
  evalCtx,
  viewport,
  settings,
  theme,
  focusedExprId,
  onViewportChange,
  onSettingsChange,
  onResetViewport,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hoveredPoiId, setHoveredPoiId] = useState<string | null>(null);
  const [pinnedPoiIds, setPinnedPoiIds] = useState<Set<string>>(() => new Set());
  const [trace, setTrace] = useState<TraceState | null>(null);

  const dragRef = useRef<{
    mode: 'pan' | 'trace';
    startX: number;
    startY: number;
    moved: boolean;
    startVp: GraphViewport;
    traceCurve?: CompiledExpression;
  } | null>(null);

  // Measure container responsively
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, Math.floor(entry.contentRect.width));
        const h = Math.max(100, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep viewport aspect ratio square-ish when container size changes dramatically? No — Desmos preserves bounds smoothly,
  // and zoom/home keeps equal aspect ratio.
  const pois: PointOfInterest[] = useMemo(() => {
    return findPointsOfInterest(compiled, viewport, evalCtx, focusedExprId);
  }, [compiled, viewport, evalCtx, focusedExprId]);

  // Draw on every state update (60 FPS smooth with sliders/pan/zoom)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderGraph(ctx, {
      width: size.width,
      height: size.height,
      dpr,
      viewport,
      settings,
      theme,
      compiled,
      evalCtx,
      pois,
      hoveredPoiId,
      pinnedPoiIds,
      trace,
    });
  }, [size, viewport, settings, theme, compiled, evalCtx, pois, hoveredPoiId, pinnedPoiIds, trace]);

  const zoomAt = useCallback(
    (factor: number, anchorPxX?: number, anchorPxY?: number) => {
      const px = anchorPxX ?? size.width / 2;
      const py = anchorPxY ?? size.height / 2;
      const wx = screenToWorldX(px, viewport, size.width);
      const wy = screenToWorldY(py, viewport, size.height);
      const next: GraphViewport = {
        xMin: wx + (viewport.xMin - wx) * factor,
        xMax: wx + (viewport.xMax - wx) * factor,
        yMin: wy + (viewport.yMin - wy) * factor,
        yMax: wy + (viewport.yMax - wy) * factor,
      };
      if (next.xMax - next.xMin < 1e-6 || next.xMax - next.xMin > 1e8) return;
      onViewportChange(next);
    },
    [viewport, size, onViewportChange]
  );

  // Wheel zoom anchored at cursor
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const factor = e.deltaY > 0 ? 1.12 : 1 / 1.12;
      zoomAt(factor, px, py);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const findNearestPoi = (px: number, py: number): PointOfInterest | null => {
    let best: PointOfInterest | null = null;
    let bestDist = 14;
    for (const poi of pois) {
      const sx = worldToScreenX(poi.x, viewport, size.width);
      const sy = worldToScreenY(poi.y, viewport, size.height);
      const d = Math.hypot(sx - px, sy - py);
      if (d < bestDist) {
        bestDist = d;
        best = poi;
      }
    }
    return best;
  };

  const findNearestCurve = (px: number, py: number): { curve: CompiledExpression; x: number; y: number } | null => {
    const wx = screenToWorldX(px, viewport, size.width);
    let best: { curve: CompiledExpression; x: number; y: number } | null = null;
    let bestDist = 11;
    for (const c of compiled) {
      if (!c.visible || !c.evalExplicit) continue;
      if (c.kind !== 'explicit' && c.kind !== 'definite_integral') continue;
      const y = c.evalExplicit(wx, evalCtx);
      if (!Number.isFinite(y)) continue;
      const sy = worldToScreenY(y, viewport, size.height);
      const d = Math.abs(sy - py);
      if (d < bestDist) {
        bestDist = d;
        best = { curve: c, x: wx, y };
      }
    }
    return best;
  };

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startVp: GraphViewport;
    midX: number;
    midY: number;
  } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    activePointersRef.current.set(e.pointerId, { x: px, y: py });
    e.currentTarget.setPointerCapture(e.pointerId);

    // Start 2-finger pinch-to-zoom on touchscreens
    if (activePointersRef.current.size === 2) {
      dragRef.current = null;
      setTrace(null);
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchRef.current = {
        startDist: dist,
        startVp: viewport,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      return;
    }

    // Check POI click first
    const hitPoi = findNearestPoi(px, py);
    if (hitPoi) {
      setPinnedPoiIds((prev) => {
        const next = new Set(prev);
        if (next.has(hitPoi.id)) next.delete(hitPoi.id);
        else next.add(hitPoi.id);
        return next;
      });
      return;
    }

    // Check if pressing directly on a curve -> live curve trace
    const hitCurve = findNearestCurve(px, py);
    if (hitCurve && e.button === 0 && !e.shiftKey) {
      setTrace({
        x: hitCurve.x,
        y: hitCurve.y,
        color: hitCurve.curve.color,
        exprId: hitCurve.curve.id,
      });
      dragRef.current = {
        mode: 'trace',
        startX: px,
        startY: py,
        moved: false,
        startVp: viewport,
        traceCurve: hitCurve.curve,
      };
      return;
    }

    // Otherwise pan the canvas
    dragRef.current = {
      mode: 'pan',
      startX: px,
      startY: py,
      moved: false,
      startVp: viewport,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: px, y: py });
    }

    // Active 2-finger pinch-to-zoom
    if (pinchRef.current && activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const curDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const scale = pinchRef.current.startDist / curDist;
      const { startVp, midX, midY } = pinchRef.current;
      const wx = screenToWorldX(midX, startVp, size.width);
      const wy = screenToWorldY(midY, startVp, size.height);
      const next: GraphViewport = {
        xMin: wx + (startVp.xMin - wx) * scale,
        xMax: wx + (startVp.xMax - wx) * scale,
        yMin: wy + (startVp.yMin - wy) * scale,
        yMax: wy + (startVp.yMax - wy) * scale,
      };
      if (next.xMax - next.xMin >= 1e-6 && next.xMax - next.xMin <= 1e8) {
        onViewportChange(next);
      }
      return;
    }

    const drag = dragRef.current;
    if (drag) {
      if (Math.hypot(px - drag.startX, py - drag.startY) > 3) {
        drag.moved = true;
      }
      if (drag.mode === 'trace' && drag.traceCurve?.evalExplicit) {
        const wx = screenToWorldX(px, viewport, size.width);
        const wy = drag.traceCurve.evalExplicit(wx, evalCtx);
        if (Number.isFinite(wy)) {
          setTrace({
            x: wx,
            y: wy,
            color: drag.traceCurve.color,
            exprId: drag.traceCurve.id,
          });
        }
        return;
      }
      if (drag.mode === 'pan') {
        const dxWorld = ((px - drag.startX) / size.width) * (drag.startVp.xMax - drag.startVp.xMin);
        const dyWorld = ((py - drag.startY) / size.height) * (drag.startVp.yMax - drag.startVp.yMin);
        onViewportChange({
          xMin: drag.startVp.xMin - dxWorld,
          xMax: drag.startVp.xMax - dxWorld,
          yMin: drag.startVp.yMin + dyWorld,
          yMax: drag.startVp.yMax + dyWorld,
        });
        return;
      }
    }

    // Hover POI highlight
    const hitPoi = findNearestPoi(px, py);
    setHoveredPoiId(hitPoi ? hitPoi.id : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (dragRef.current) {
      if (dragRef.current.mode === 'trace') {
        setTrace(null);
      }
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragRef.current = null;
    }
  };

  const handleFitSquare = () => {
    const cx = (viewport.xMin + viewport.xMax) / 2;
    const cy = (viewport.yMin + viewport.yMax) / 2;
    const xSpan = viewport.xMax - viewport.xMin;
    const ySpan = (xSpan * size.height) / Math.max(1, size.width);
    onViewportChange({
      xMin: cx - xSpan / 2,
      xMax: cx + xSpan / 2,
      yMin: cy - ySpan / 2,
      yMax: cy + ySpan / 2,
    });
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = 'omnicalc-graph.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div ref={containerRef} className="graph-stage">
      <canvas
        ref={canvasRef}
        id="omni-graph-canvas"
        className="graph-canvas"
        style={{ width: size.width, height: size.height, cursor: hoveredPoiId ? 'pointer' : 'grab' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setHoveredPoiId(null);
          if (!dragRef.current) setTrace(null);
        }}
      />

      {/* Floating right-side Graph Lab controls */}
      <div className="graph-controls-stack">
        <button
          type="button"
          id="graph-settings-btn"
          className={`graph-ctrl-btn ${settingsOpen ? 'is-active' : ''}`}
          title="Graph Settings"
          onClick={() => setSettingsOpen((v) => !v)}
        >
          <Wrench size={16} />
        </button>

        <button
          type="button"
          id="graph-axis-scale-btn"
          className={`graph-ctrl-btn graph-ctrl-btn--text ${settings.piGrid ? 'is-active' : ''}`}
          title={
            settings.piGrid
              ? 'X-Axis: π Radians (click for regular 1, 2, 3 coordinates)'
              : 'X-Axis: Regular 1, 2, 3 (click for π Radians)'
          }
          aria-label="Toggle X-Axis between regular numbers and π radians"
          onClick={() => onSettingsChange({ piGrid: !settings.piGrid })}
        >
          {settings.piGrid ? 'π' : '123'}
        </button>

        <div className="graph-zoom-group">
          <button
            type="button"
            id="graph-zoom-in-btn"
            className="graph-ctrl-btn"
            title="Zoom In"
            onClick={() => zoomAt(0.75)}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            id="graph-zoom-out-btn"
            className="graph-ctrl-btn"
            title="Zoom Out"
            onClick={() => zoomAt(1.33)}
          >
            <Minus size={16} />
          </button>
        </div>

        <button
          type="button"
          id="graph-home-btn"
          className="graph-ctrl-btn"
          title="Default Zoom (Home)"
          onClick={onResetViewport}
        >
          <Home size={16} />
        </button>
        <button
          type="button"
          className="graph-ctrl-btn"
          title="Square Aspect Ratio (1:1)"
          onClick={handleFitSquare}
        >
          <Maximize2 size={15} />
        </button>
        <button
          type="button"
          id="graph-export-png-btn"
          className="graph-ctrl-btn"
          title="Export Graph as PNG"
          onClick={handleExportPng}
        >
          <Download size={15} />
        </button>
      </div>

      {/* Wrench Graph Settings Popover */}
      {settingsOpen && (
        <div className="graph-settings-popover">
          <div className="gsp-header">
            <span>Graph Settings</span>
            <button
              type="button"
              className="gsp-close"
              onClick={() => setSettingsOpen(false)}
            >
              Done
            </button>
          </div>

          <div className="gsp-toggles">
            <label className="gsp-check">
              <input
                type="checkbox"
                checked={settings.showGrid}
                onChange={(e) => onSettingsChange({ showGrid: e.target.checked })}
              />
              <span>Grid</span>
            </label>
            <label className="gsp-check">
              <input
                type="checkbox"
                checked={settings.showMinorGrid}
                onChange={(e) => onSettingsChange({ showMinorGrid: e.target.checked })}
              />
              <span>Minor Grid</span>
            </label>
            <label className="gsp-check">
              <input
                type="checkbox"
                checked={settings.showArrows}
                onChange={(e) => onSettingsChange({ showArrows: e.target.checked })}
              />
              <span>Axis Arrows</span>
            </label>
            <label className="gsp-check">
              <input
                type="checkbox"
                checked={settings.showAxisNumbers}
                onChange={(e) => onSettingsChange({ showAxisNumbers: e.target.checked })}
              />
              <span>Axis Numbers</span>
            </label>
            <label className="gsp-check">
              <input
                type="checkbox"
                checked={settings.highContrast}
                onChange={(e) => onSettingsChange({ highContrast: e.target.checked })}
              />
              <span>Projector Mode</span>
            </label>
          </div>

          <div className="gsp-bounds">
            <span className="gsp-sublabel">X-Axis Scale</span>
            <div className="gsp-angle-row">
              <button
                type="button"
                id="gsp-xaxis-regular-btn"
                className={`gsp-seg ${!settings.piGrid ? 'is-active' : ''}`}
                onClick={() => onSettingsChange({ piGrid: false })}
              >
                1, 2, 3
              </button>
              <button
                type="button"
                id="gsp-xaxis-pi-btn"
                className={`gsp-seg ${settings.piGrid ? 'is-active' : ''}`}
                onClick={() => onSettingsChange({ piGrid: true })}
              >
                π (Radians)
              </button>
            </div>
          </div>

          <div className="gsp-bounds">
            <span className="gsp-sublabel">X-Axis Bounds</span>
            <div className="gsp-bound-row">
              <input
                type="number"
                value={Number(viewport.xMin.toFixed(2))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v) && v < viewport.xMax) onViewportChange({ ...viewport, xMin: v });
                }}
              />
              <span>≤ x ≤</span>
              <input
                type="number"
                value={Number(viewport.xMax.toFixed(2))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v) && v > viewport.xMin) onViewportChange({ ...viewport, xMax: v });
                }}
              />
            </div>

            <span className="gsp-sublabel">Y-Axis Bounds</span>
            <div className="gsp-bound-row">
              <input
                type="number"
                value={Number(viewport.yMin.toFixed(2))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v) && v < viewport.yMax) onViewportChange({ ...viewport, yMin: v });
                }}
              />
              <span>≤ y ≤</span>
              <input
                type="number"
                value={Number(viewport.yMax.toFixed(2))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v) && v > viewport.yMin) onViewportChange({ ...viewport, yMax: v });
                }}
              />
            </div>
          </div>

          <div className="gsp-bounds">
            <span className="gsp-sublabel">Trig Angle Mode</span>
            <div className="gsp-angle-row">
              <button
                type="button"
                className={`gsp-seg ${settings.angleMode === 'rad' ? 'is-active' : ''}`}
                onClick={() => onSettingsChange({ angleMode: 'rad' })}
              >
                Radians
              </button>
              <button
                type="button"
                className={`gsp-seg ${settings.angleMode === 'deg' ? 'is-active' : ''}`}
                onClick={() => onSettingsChange({ angleMode: 'deg' })}
              >
                Degrees
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle hint pill */}
      <div className="graph-hint-pill">
        Drag to pan · Scroll to zoom · Click dots for intercepts/intersections · Drag curve to trace
      </div>
    </div>
  );
};
