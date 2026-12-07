import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Crop,
  ImagePlus,
  Loader2,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AngleMode, ComputeAction, ComputeResult, OcrResult } from '../types/math';
import {
  computeExpression,
  getSavedVisionKey,
  scanMathPhoto,
  setSavedVisionKey,
} from '../engine/apiClient';
import { MathInput, type MathInputHandle } from './MathInput';
import { MathDisplay } from './MathDisplay';

interface PhotoSolverModalProps {
  open: boolean;
  angleMode: AngleMode;
  backendOnline: boolean;
  serverCloudVision?: boolean;
  onClose: () => void;
  onAddToWorkspace: (latex: string, solution?: ComputeResult | null) => void;
}

interface CropRect {
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
}

interface SampleCard {
  id: string;
  label: string;
  drawText: string;
  sub: string;
}

const SAMPLE_PHOTOS: SampleCard[] = [
  { id: 'linear', label: 'Linear Equation', drawText: '2x + 6 = 14', sub: 'Solve for x' },
  { id: 'quadratic', label: 'Quadratic', drawText: 'x² - 5x + 6 = 0', sub: 'Factor & roots' },
  { id: 'radical', label: 'Radical', drawText: '√(64 - x²)', sub: 'Square root' },
];

const QUICK_FIX_KEYS: Array<{ label: string; insert: string }> = [
  { label: '√□', insert: '\\sqrt{#0}' },
  { label: 'x²', insert: '^2' },
  { label: 'xⁿ', insert: '^{#0}' },
  { label: 'a/b', insert: '\\frac{#0}{#?}' },
  { label: '∫ₐᵇ', insert: '\\int_{#0}^{#?}#?\\,dx' },
  { label: '∫', insert: '\\int #0\\,dx' },
  { label: 'd/dx', insert: '\\frac{d}{dx}\\left(#0\\right)' },
  { label: 'ln', insert: '\\ln\\left(#0\\right)' },
  { label: '=', insert: '=' },
];

const ACTION_OPTIONS: Array<{ value: ComputeAction; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'solve', label: 'Solve' },
  { value: 'differentiate', label: 'Differentiate' },
  { value: 'integrate', label: 'Integrate' },
  { value: 'factor', label: 'Factor' },
  { value: 'expand', label: 'Expand' },
  { value: 'simplify', label: 'Simplify' },
  { value: 'apart', label: 'Partial Fractions' },
  { value: 'series', label: 'Taylor Series' },
  { value: 'det', label: 'Determinant' },
  { value: 'inverse', label: 'Inverse' },
  { value: 'rref', label: 'RREF' },
  { value: 'eigenvals', label: 'Eigenvalues' },
];

function createSampleMathImageBlob(text: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = 560;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    if (!ctx) return reject(new Error('Canvas unavailable'));

    ctx.fillStyle = '#fcfbf8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(59, 130, 246, 0.14)';
    ctx.lineWidth = 1;
    for (let y = 36; y < canvas.height; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    ctx.fillStyle = '#18181b';
    ctx.font = '56px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG'));
    }, 'image/png');
  });
}

async function cropImageBlob(source: Blob, rect: CropRect): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  const sx = Math.max(0, Math.round(rect.x * bitmap.width));
  const sy = Math.max(0, Math.round(rect.y * bitmap.height));
  const sw = Math.max(12, Math.round(rect.w * bitmap.width));
  const sh = Math.max(12, Math.round(rect.h * bitmap.height));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return source;
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  bitmap.close();

  return await new Promise<Blob>((resolve) => {
    canvas.toBlob((b) => resolve(b ?? source), 'image/png');
  });
}

export const PhotoSolverModal: React.FC<PhotoSolverModalProps> = ({
  open,
  angleMode,
  backendOnline,
  serverCloudVision = false,
  onClose,
  onAddToWorkspace,
}) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [lastBlob, setLastBlob] = useState<{ blob: Blob; name: string } | null>(null);
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('Scanning screenshot & reading instructions…');
  const [solving, setSolving] = useState(false);
  const [ocrResult, setOcrResult] = useState<OcrResult | null>(null);
  const [editedLatex, setEditedLatex] = useState('');
  const [selectedAction, setSelectedAction] = useState<ComputeAction>('auto');
  const [solution, setSolution] = useState<ComputeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [visionSettingsOpen, setVisionSettingsOpen] = useState(false);
  const [visionKeyDraft, setVisionKeyDraft] = useState(() => getSavedVisionKey());

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const editFieldHandleRef = useRef<MathInputHandle | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const cropDragRef = useRef<{ startX: number; startY: number } | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
    }
  }, [open, stopCamera]);

  const runScanOnBlob = useCallback(
    async (blob: Blob, filename: string) => {
      setScanning(true);
      setScanStatus('Scanning screenshot & reading instructions…');
      setError(null);
      setOcrResult(null);
      setSolution(null);

      try {
        const res = await scanMathPhoto(blob, filename, angleMode, (msg) => setScanStatus(msg));
        setOcrResult(res);
        if (res.ok) {
          setEditedLatex(res.recognizedLatex);
          setSelectedAction((res.detectedAction as ComputeAction) || 'auto');
          setSolution(res.solution ?? null);
        } else {
          setError(res.error ?? 'Unable to recognize math in this image.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to reach OCR backend.');
      } finally {
        setScanning(false);
      }
    },
    [angleMode]
  );

  const processNewImage = useCallback(
    async (blob: Blob, filename = 'math-photo.png') => {
      stopCamera();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = URL.createObjectURL(blob);
      setPreviewUrl(url);
      setLastBlob({ blob, name: filename });
      setCropRect(null);
      await runScanOnBlob(blob, filename);
    },
    [previewUrl, runScanOnBlob, stopCamera]
  );

  useEffect(() => {
    if (!open) return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void processNewImage(file, file.name || 'pasted-math.png');
          }
          break;
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [open, processNewImage]);

  const startCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      setError('Camera access was denied or no webcam is available. You can upload or paste an image instead.');
    }
  };

  const captureFromCamera = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (blob) void processNewImage(blob, 'camera-capture.png');
    }, 'image/png');
  };

  const handleResolveEdited = async (overrideAction?: ComputeAction) => {
    if (!editedLatex.trim()) return;
    const act = overrideAction ?? selectedAction;
    setSolving(true);
    setError(null);
    try {
      const res = await computeExpression(editedLatex, {
        action: act,
        angleMode,
        parameters: {},
        includeSteps: true,
        backendOnline,
      });
      setSolution(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to solve expression.');
    } finally {
      setSolving(false);
    }
  };

  const handleSampleClick = async (sample: SampleCard) => {
    try {
      const blob = await createSampleMathImageBlob(sample.drawText);
      await processNewImage(blob, `${sample.id}.png`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create sample image');
    }
  };

  const handleSaveVisionKey = () => {
    setSavedVisionKey(visionKeyDraft);
    setVisionSettingsOpen(false);
    if (lastBlob) {
      void (async () => {
        const target = cropRect ? await cropImageBlob(lastBlob.blob, cropRect) : lastBlob.blob;
        await runScanOnBlob(target, lastBlob.name);
      })();
    }
  };

  const handleScanCrop = async () => {
    if (!lastBlob || !cropRect) return;
    const cropped = await cropImageBlob(lastBlob.blob, cropRect);
    await runScanOnBlob(cropped, lastBlob.name);
  };

  const handleClearPhoto = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(null);
    setLastBlob(null);
    setCropRect(null);
    setOcrResult(null);
    setEditedLatex('');
    setSelectedAction('auto');
    setSolution(null);
    setError(null);
    setScanning(false);
    setSolving(false);
  };

  // Interactive drag-to-crop pointer handlers over the image preview
  const handleCropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const box = cropStageRef.current?.getBoundingClientRect();
    if (!box || box.width < 10 || box.height < 10) return;
    const x = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    const y = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
    cropDragRef.current = { startX: x, startY: y };
    setCropRect({ x, y, w: 0, h: 0 });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropDragRef.current) return;
    const box = cropStageRef.current?.getBoundingClientRect();
    if (!box) return;
    const cx = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    const cy = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
    const { startX, startY } = cropDragRef.current;
    setCropRect({
      x: Math.min(startX, cx),
      y: Math.min(startY, cy),
      w: Math.abs(cx - startX),
      h: Math.abs(cy - startY),
    });
  };

  const handleCropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropDragRef.current) return;
    cropDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setCropRect((r) => (r && r.w > 0.04 && r.h > 0.04 ? r : null));
  };

  if (!open) return null;

  const hasLocalVisionKey = Boolean(getSavedVisionKey());
  const aiVisionActive = serverCloudVision || hasLocalVisionKey;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Photo Math Scanner">
      <div className="photo-modal">
        <header className="photo-modal-header">
          <div className="photo-modal-title">
            <Camera size={18} />
            <h2>Photo Math Scanner</h2>
            <span className="steps-engine-tag">
              {aiVisionActive ? 'AI Vision + SymPy' : '2D Math OCR + SymPy'}
            </span>
          </div>
          <div className="photo-modal-header-actions">
            <button
              type="button"
              className={`secondary-btn secondary-btn--sm ${visionSettingsOpen || aiVisionActive ? 'is-active-vision' : ''}`}
              onClick={() => setVisionSettingsOpen((v) => !v)}
              title="Enable Photomath-grade AI Vision (reads written instructions, integrals, exponents & handwriting)"
            >
              <Settings2 size={13} />
              <span>{aiVisionActive ? 'AI Vision On' : 'AI Vision Boost'}</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Close">
              <X size={18} />
            </button>
          </div>
        </header>

        {visionSettingsOpen && (
          <div className="vision-settings-bar">
            <div className="vision-settings-text">
              {serverCloudVision ? (
                <>
                  <strong>Server AI Vision Connected:</strong> Every device automatically reads written instructions,
                  integrals, exponents &amp; handwriting with Cloud Vision AI. You can optionally override with a
                  personal key below.
                </>
              ) : (
                <>
                  <strong>AI Vision Boost:</strong> Paste an API key from{' '}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: 'var(--accent)', fontWeight: 600 }}
                  >
                    Google AI Studio (free Gemini key)
                  </a>{' '}
                  (<code>AIza…</code>), <strong>Groq</strong> (<code>gsk_…</code>), <strong>OpenRouter</strong> (
                  <code>sk-or-…</code>), or <strong>OpenAI</strong> (<code>sk-…</code>). Stored only in your browser.
                </>
              )}
            </div>
            <div className="vision-settings-form">
              <input
                type="text"
                name="omnicalc_api_token_field"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-bwignore="true"
                data-lpignore="true"
                data-1p-ignore="true"
                className="vision-key-input"
                placeholder="Paste AIza… / gsk_… / sk-…"
                value={visionKeyDraft}
                onChange={(e) => setVisionKeyDraft(e.target.value)}
              />
              <button type="button" className="primary-btn primary-btn--sm" onClick={handleSaveVisionKey}>
                Save &amp; Re-scan
              </button>
              {hasLocalVisionKey && (
                <button
                  type="button"
                  className="secondary-btn secondary-btn--sm"
                  onClick={() => {
                    setVisionKeyDraft('');
                    setSavedVisionKey('');
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        <div className="photo-modal-body">
          {/* Upload / Camera / Interactive Drag-to-Crop Stage */}
          <div className="photo-left-col">
            <input
              ref={fileInputRef}
              id="photo-upload-input"
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void processNewImage(file, file.name);
                e.target.value = '';
              }}
            />
            <input
              ref={mobileCameraInputRef}
              id="photo-mobile-camera-input"
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void processNewImage(file, file.name || 'camera-photo.jpg');
                e.target.value = '';
              }}
            />

            {cameraActive ? (
              <div className="camera-stage">
                <video ref={videoRef} className="camera-video" playsInline muted />
                <div className="camera-actions">
                  <button type="button" className="primary-btn" onClick={captureFromCamera}>
                    <Camera size={15} />
                    <span>Capture &amp; Solve</span>
                  </button>
                  <button type="button" className="secondary-btn" onClick={stopCamera}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : previewUrl ? (
              <div className="photo-crop-card">
                <div
                  ref={cropStageRef}
                  className="photo-crop-stage"
                  onPointerDown={handleCropPointerDown}
                  onPointerMove={handleCropPointerMove}
                  onPointerUp={handleCropPointerUp}
                  title="Drag a box over the exact equation to crop and re-scan"
                >
                  <img
                    src={previewUrl}
                    alt="Uploaded math problem"
                    className="photo-preview-img"
                    draggable={false}
                  />
                  {cropRect && cropRect.w > 0.01 && cropRect.h > 0.01 && (
                    <div
                      className="crop-selection-box"
                      style={{
                        left: `${cropRect.x * 100}%`,
                        top: `${cropRect.y * 100}%`,
                        width: `${cropRect.w * 100}%`,
                        height: `${cropRect.h * 100}%`,
                      }}
                    />
                  )}
                </div>

                <div className="crop-toolbar">
                  <span className="crop-hint">
                    <Crop size={12} /> Drag over the image to crop a single problem
                  </span>
                  <div className="crop-toolbar-btns">
                    {cropRect && (
                      <>
                        <button
                          type="button"
                          className="primary-btn primary-btn--sm"
                          onClick={() => void handleScanCrop()}
                          disabled={scanning}
                        >
                          <Crop size={12} />
                          <span>Scan Selection</span>
                        </button>
                        <button
                          type="button"
                          className="secondary-btn secondary-btn--sm"
                          onClick={() => {
                            setCropRect(null);
                            if (lastBlob) void runScanOnBlob(lastBlob.blob, lastBlob.name);
                          }}
                          title="Reset crop to full image"
                        >
                          <RotateCcw size={12} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={`photo-dropzone ${draggingFile ? 'is-dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDraggingFile(true);
                }}
                onDragLeave={() => setDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDraggingFile(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void processNewImage(file, file.name);
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                <div className="photo-dropzone-empty">
                  <div className="photo-dropzone-icon">
                    <ImagePlus size={28} />
                  </div>
                  <p className="photo-dropzone-headline">
                    Drop a homework screenshot, click to browse, or press <kbd>Ctrl+V</kbd>
                  </p>
                  <p className="photo-dropzone-sub">
                    Reads written instructions (&ldquo;Find the derivative&rdquo;, &ldquo;Evaluate the integral&rdquo;) and 2D math formulas
                  </p>
                </div>
              </div>
            )}

            <div className="photo-input-buttons">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                <span>{previewUrl ? 'Replace Image' : 'Upload Image'}</span>
              </button>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => {
                  if (window.innerWidth <= 768 && mobileCameraInputRef.current) {
                    mobileCameraInputRef.current.click();
                  } else {
                    void startCamera();
                  }
                }}
              >
                <Camera size={14} />
                <span>Use Camera</span>
              </button>
              {previewUrl && (
                <button
                  type="button"
                  id="photo-clear-btn"
                  className="secondary-btn secondary-btn--danger"
                  onClick={handleClearPhoto}
                  title="Clear current photo and solution"
                >
                  <Trash2 size={14} />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <div className="sample-photos-box">
              <span className="steps-section-label">Try a Sample Math Photo</span>
              <div className="sample-photos-grid">
                {SAMPLE_PHOTOS.map((sp) => (
                  <button
                    key={sp.id}
                    id={`sample-photo-${sp.id}`}
                    type="button"
                    className="sample-photo-chip"
                    onClick={() => void handleSampleClick(sp)}
                  >
                    <strong>{sp.drawText}</strong>
                    <span>{sp.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Recognition Result + Instruction Badge + Editable MathLive + Step-by-Step Solution */}
          <div className="photo-right-col">
            {scanning ? (
              <div className="photo-status-box">
                <Loader2 size={24} className="spin-icon" />
                <p>{scanStatus}</p>
              </div>
            ) : error ? (
              <div className="photo-error-box">
                <p>{error}</p>
              </div>
            ) : null}

            {editedLatex && !scanning && (
              <div className="photo-recognized-card">
                <div className="photo-recognized-header">
                  <span className="steps-section-label">
                    <CheckCircle2 size={13} /> Recognized Problem (Editable)
                  </span>
                  {ocrResult && (
                    <span className="ocr-meta-badge">
                      {ocrResult.ocrEngine} · {ocrResult.elapsedMs}ms
                    </span>
                  )}
                </div>

                {(ocrResult?.detectedInstruction || ocrResult?.problemSummary) && (
                  <div className="detected-instruction-pill">
                    <Sparkles size={12} />
                    <span>
                      <strong>Task:</strong>{' '}
                      {ocrResult.detectedInstruction || ocrResult.problemSummary}
                    </span>
                  </div>
                )}

                <div className="photo-editable-row">
                  <div className="photo-editable-field">
                    <MathInput
                      id="photo-recognized-input"
                      value={editedLatex}
                      onChange={setEditedLatex}
                      onFocus={(h) => {
                        editFieldHandleRef.current = h;
                      }}
                      onEnter={() => void handleResolveEdited()}
                      ariaLabel="Edit recognized math expression"
                    />
                  </div>
                  <select
                    className="photo-action-select"
                    aria-label="Math operation"
                    value={selectedAction}
                    onChange={(e) => {
                      const nextAct = e.target.value as ComputeAction;
                      setSelectedAction(nextAct);
                      void handleResolveEdited(nextAct);
                    }}
                  >
                    {ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => void handleResolveEdited()}
                    disabled={solving}
                    title="Re-solve edited expression"
                  >
                    <RefreshCw size={14} className={solving ? 'spin-icon' : ''} />
                    <span>Solve</span>
                  </button>
                </div>

                {/* One-tap quick symbol fix chips */}
                <div className="photo-quick-fix-bar">
                  <span className="photo-quick-fix-label">Insert:</span>
                  {QUICK_FIX_KEYS.map((k) => (
                    <button
                      key={k.label}
                      type="button"
                      className="action-chip"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (editFieldHandleRef.current) {
                          editFieldHandleRef.current.insert(k.insert);
                        } else {
                          setEditedLatex((prev) => prev + k.insert.replace(/#0|#\?/g, ''));
                        }
                      }}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {solution && !scanning && (
              <div className="photo-solution-panel">
                {solution.ok ? (
                  <>
                    <div className="steps-answer-card">
                      <div className="steps-answer-top">
                        <span className="steps-section-label">
                          <Sparkles size={12} /> Solution
                        </span>
                        <button
                          type="button"
                          id="photo-add-workspace-btn"
                          className="primary-btn primary-btn--sm"
                          onClick={() => {
                            onAddToWorkspace(editedLatex, solution);
                            onClose();
                          }}
                        >
                          <PlusCircle size={14} />
                          <span>Add to Workspace &amp; Graph</span>
                        </button>
                      </div>
                      <div className="steps-math-scroll">
                        <MathDisplay latex={solution.exactLatex} displayMode />
                      </div>
                      {solution.decimalLatex && solution.decimalLatex !== solution.exactLatex && (
                        <div className="photo-decimal-sub">
                          <span className="photo-decimal-prefix">≈</span>
                          <MathDisplay latex={solution.decimalLatex} />
                        </div>
                      )}
                    </div>

                    <div className="steps-list">
                      <span className="steps-section-label">
                        Step-by-Step Breakdown ({solution.steps.length})
                      </span>
                      {solution.steps.map((step, i) => (
                        <article key={i} className="step-card">
                          <div className="step-card-header">
                            <span className="step-num">{i + 1}</span>
                            <div className="step-title-group">
                              <h3 className="step-title">{step.title}</h3>
                              <span className="step-rule-badge">{step.rule}</span>
                            </div>
                          </div>
                          <div className="step-math-body">
                            <MathDisplay latex={step.latex} displayMode />
                          </div>
                          {step.detail && <p className="step-detail-text">{step.detail}</p>}
                        </article>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="photo-error-box">
                    <p>
                      Could not solve automatically: {solution.error}. Drag a tighter crop box over the equation, edit
                      the formula above, or tap <strong>AI Vision Boost</strong> for handwritten/instruction screenshots.
                    </p>
                  </div>
                )}
              </div>
            )}

            {!editedLatex && !scanning && !error && (
              <div className="photo-placeholder-right">
                <Sparkles size={26} />
                <h3>Photomath-Style Screenshot &amp; Instruction Solver</h3>
                <p>
                  Paste a homework screenshot with <kbd>Ctrl+V</kbd>, drag-and-drop an image, or use your camera.
                  Drag a crop box to isolate any single problem — or click <strong>AI Vision Boost</strong> to read
                  complex instructions, floating exponents, and handwriting with 99% accuracy.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
