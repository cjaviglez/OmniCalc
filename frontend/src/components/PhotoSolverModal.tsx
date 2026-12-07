import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ImagePlus,
  Loader2,
  PlusCircle,
  RefreshCw,
  Settings2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { AngleMode, ComputeResult, OcrResult } from '../types/math';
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
  onClose: () => void;
  onAddToWorkspace: (latex: string, solution?: ComputeResult | null) => void;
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
  { label: 'a/b', insert: '\\frac{#0}{#?}' },
  { label: '∫ₐᵇ', insert: '\\int_{#0}^{#?}#?\\,dx' },
  { label: 'd/dx', insert: '\\frac{d}{dx}\\left(#0\\right)' },
  { label: 'π', insert: '\\pi' },
  { label: '=', insert: '=' },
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

export const PhotoSolverModal: React.FC<PhotoSolverModalProps> = ({
  open,
  angleMode,
  backendOnline,
  onClose,
  onAddToWorkspace,
}) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [lastBlob, setLastBlob] = useState<{ blob: Blob; name: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('Recognizing math symbols and generating step-by-step solution…');
  const [solving, setSolving] = useState(false);
  const [ocrResult, setOcrResult] = useState<OcrResult | null>(null);
  const [editedLatex, setEditedLatex] = useState('');
  const [solution, setSolution] = useState<ComputeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [visionSettingsOpen, setVisionSettingsOpen] = useState(false);
  const [visionKeyDraft, setVisionKeyDraft] = useState(() => getSavedVisionKey());

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const editFieldHandleRef = useRef<MathInputHandle | null>(null);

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

  const processBlob = useCallback(
    async (blob: Blob, filename = 'math-photo.png') => {
      stopCamera();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = URL.createObjectURL(blob);
      setPreviewUrl(url);
      setLastBlob({ blob, name: filename });
      setScanning(true);
      setScanStatus('Recognizing math symbols and generating step-by-step solution…');
      setError(null);
      setOcrResult(null);
      setSolution(null);

      try {
        const res = await scanMathPhoto(blob, filename, angleMode, (msg) => setScanStatus(msg));
        setOcrResult(res);
        if (res.ok) {
          setEditedLatex(res.recognizedLatex);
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
    [angleMode, previewUrl, stopCamera]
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
            void processBlob(file, file.name || 'pasted-math.png');
          }
          break;
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [open, processBlob]);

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
      if (blob) void processBlob(blob, 'camera-capture.png');
    }, 'image/png');
  };

  const handleResolveEdited = async () => {
    if (!editedLatex.trim()) return;
    setSolving(true);
    setError(null);
    try {
      const res = await computeExpression(editedLatex, {
        action: 'auto',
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
      await processBlob(blob, `${sample.id}.png`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create sample image');
    }
  };

  const handleSaveVisionKey = () => {
    setSavedVisionKey(visionKeyDraft);
    setVisionSettingsOpen(false);
    if (lastBlob) {
      void processBlob(lastBlob.blob, lastBlob.name);
    }
  };

  if (!open) return null;

  const hasVisionKey = Boolean(getSavedVisionKey());

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Photo Math Scanner">
      <div className="photo-modal">
        <header className="photo-modal-header">
          <div className="photo-modal-title">
            <Camera size={18} />
            <h2>Photo Math Scanner</h2>
            <span className="steps-engine-tag">
              {hasVisionKey ? 'AI Vision OCR + SymPy' : 'Math OCR + SymPy Steps'}
            </span>
          </div>
          <div className="photo-modal-header-actions">
            <button
              type="button"
              className={`secondary-btn secondary-btn--sm ${visionSettingsOpen || hasVisionKey ? 'is-active-vision' : ''}`}
              onClick={() => setVisionSettingsOpen((v) => !v)}
              title="Enable Photomath-grade 2D AI Vision OCR (integrals, fractions, handwriting)"
            >
              <Settings2 size={13} />
              <span>{hasVisionKey ? 'AI Vision On' : 'AI Vision Boost'}</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="Close">
              <X size={18} />
            </button>
          </div>
        </header>

        {visionSettingsOpen && (
          <div className="vision-settings-bar">
            <div className="vision-settings-text">
              <strong>AI Vision Boost (Recommended for integrals, fractions &amp; handwriting):</strong>{' '}
              Paste a free Gemini API key (stored only in your browser) for 99% Photomath-grade 2D LaTeX recognition.
            </div>
            <div className="vision-settings-form">
              <input
                type="password"
                className="vision-key-input"
                placeholder="AIza... (optional Gemini API key)"
                value={visionKeyDraft}
                onChange={(e) => setVisionKeyDraft(e.target.value)}
              />
              <button type="button" className="primary-btn primary-btn--sm" onClick={handleSaveVisionKey}>
                Save &amp; Re-scan
              </button>
            </div>
          </div>
        )}

        <div className="photo-modal-body">
          {/* Upload / Camera / Paste Zone */}
          <div className="photo-left-col">
            {cameraActive ? (
              <div className="camera-stage">
                <video ref={videoRef} className="camera-video" playsInline muted />
                <div className="camera-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={captureFromCamera}
                  >
                    <Camera size={15} />
                    <span>Capture &amp; Solve</span>
                  </button>
                  <button type="button" className="secondary-btn" onClick={stopCamera}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div
                className={`photo-dropzone ${dragging ? 'is-dragging' : ''} ${previewUrl ? 'has-preview' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void processBlob(file, file.name);
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  ref={fileInputRef}
                  id="photo-upload-input"
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void processBlob(file, file.name);
                    e.target.value = '';
                  }}
                />
                {previewUrl ? (
                  <div className="photo-preview-wrap">
                    <img src={previewUrl} alt="Uploaded math problem" className="photo-preview-img" />
                    <span className="photo-replace-hint">Click or drop another image to replace</span>
                  </div>
                ) : (
                  <div className="photo-dropzone-empty">
                    <div className="photo-dropzone-icon">
                      <ImagePlus size={28} />
                    </div>
                    <p className="photo-dropzone-headline">
                      Drop an equation photo, click to browse, or press <kbd>Ctrl+V</kbd>
                    </p>
                    <p className="photo-dropzone-sub">
                      Supports printed &amp; handwritten equations, radicals, fractions, and integrals (PNG, JPG, WebP)
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="photo-input-buttons">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                <span>Upload Image</span>
              </button>
              <button type="button" className="secondary-btn" onClick={startCamera}>
                <Camera size={14} />
                <span>Use Camera</span>
              </button>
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

          {/* Recognition Result + Editable MathLive + Quick Fix Bar + Instant Step-by-Step Solution */}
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
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => void handleResolveEdited()}
                    disabled={solving}
                    title="Re-solve edited expression"
                  >
                    <RefreshCw size={14} className={solving ? 'spin-icon' : ''} />
                    <span>Re-solve</span>
                  </button>
                </div>

                {/* One-tap quick symbol fix chips */}
                <div className="photo-quick-fix-bar">
                  <span className="photo-quick-fix-label">Quick insert:</span>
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
                      Could not solve automatically: {solution.error}. Edit the formula above (or tap{' '}
                      <strong>AI Vision Boost</strong> for handwritten/2D integrals) and click{' '}
                      <strong>Re-solve</strong>.
                    </p>
                  </div>
                )}
              </div>
            )}

            {!editedLatex && !scanning && !error && (
              <div className="photo-placeholder-right">
                <Sparkles size={26} />
                <h3>Instant Photomath-Style Recognition</h3>
                <p>
                  Upload a screenshot, snap a photo, paste with <kbd>Ctrl+V</kbd>, or click a sample photo on the left.
                  For handwritten notes, integrals, or nested fractions, tap <strong>AI Vision Boost</strong> in the header.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
