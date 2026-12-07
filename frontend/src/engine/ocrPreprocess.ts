/**
 * Client-side Canvas image preprocessing and math-aware OCR cleanup
 * to dramatically improve browser Tesseract.js accuracy on math equations.
 */

function computeOtsuThreshold(histogram: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 165;

  for (let t = 0; t < 256; t++) {
    wB += histogram[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * histogram[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }
  return Math.max(90, Math.min(200, threshold));
}

export async function preprocessImageForBrowserOcr(blob: Blob): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return blob;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    if (srcW < 4 || srcH < 4) return blob;

    // 1. Draw onto white background canvas
    const work = document.createElement('canvas');
    work.width = srcW;
    work.height = srcH;
    const wctx = work.getContext('2d', { willReadFrequently: true });
    if (!wctx) return blob;
    wctx.fillStyle = '#ffffff';
    wctx.fillRect(0, 0, srcW, srcH);
    wctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    const imgData = wctx.getImageData(0, 0, srcW, srcH);
    const data = imgData.data;
    const totalPx = srcW * srcH;

    // 2. Grayscale + luminance histogram
    const gray = new Uint8Array(totalPx);
    const hist = new Uint32Array(256);
    let lumaSum = 0;
    for (let i = 0; i < totalPx; i++) {
      const idx = i * 4;
      const l = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
      gray[i] = l;
      lumaSum += l;
    }

    // Auto-invert dark-mode math screenshots
    const isDarkBg = lumaSum / totalPx < 120;
    for (let i = 0; i < totalPx; i++) {
      const g = isDarkBg ? 255 - gray[i] : gray[i];
      gray[i] = g;
      hist[g]++;
    }

    // 3. Adaptive Otsu cutoff strips faint notebook lines & off-white paper tint
    const thresh = computeOtsuThreshold(hist, totalPx);
    let minX = srcW;
    let minY = srcH;
    let maxX = 0;
    let maxY = 0;

    for (let y = 0; y < srcH; y++) {
      const rowOff = y * srcW;
      for (let x = 0; x < srcW; x++) {
        const i = rowOff + x;
        const g = gray[i];
        const clean = g > thresh ? 255 : Math.max(0, Math.min(255, Math.round((g / thresh) * 180)));
        const idx = i * 4;
        data[idx] = clean;
        data[idx + 1] = clean;
        data[idx + 2] = clean;
        data[idx + 3] = 255;

        if (clean < 185) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    wctx.putImageData(imgData, 0, 0);

    // 4. Tightly crop around dark ink with generous white padding + upscale small equations
    const hasInk = maxX > minX && maxY > minY;
    const cropX = hasInk ? Math.max(0, minX - 16) : 0;
    const cropY = hasInk ? Math.max(0, minY - 16) : 0;
    const cropW = hasInk ? Math.min(srcW - cropX, maxX - minX + 32) : srcW;
    const cropH = hasInk ? Math.min(srcH - cropY, maxY - minY + 32) : srcH;

    const scale = cropH < 120 ? Math.min(3, Math.max(1.5, 180 / Math.max(1, cropH))) : 1;
    const border = 28;

    const out = document.createElement('canvas');
    out.width = Math.round(cropW * scale) + border * 2;
    out.height = Math.round(cropH * scale) + border * 2;
    const octx = out.getContext('2d');
    if (!octx) return blob;
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(
      work,
      cropX,
      cropY,
      cropW,
      cropH,
      border,
      border,
      Math.round(cropW * scale),
      Math.round(cropH * scale)
    );

    return await new Promise<Blob>((resolve) => {
      out.toBlob((res) => resolve(res ?? blob), 'image/png');
    });
  } catch {
    return blob;
  }
}

/**
 * Gentle image preparation for 2D Neural Vision Transformers (e.g. Xenova/texify2):
 * composites transparency onto pure white, auto-inverts dark screenshots, adds breathing room,
 * and scales cleanly without harsh binary thresholding that erodes anti-aliased math strokes.
 */
export async function prepareImageForNeuralOcr(blob: Blob): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return blob;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(8, Math.round(bitmap.width * scale));
    const h = Math.max(8, Math.round(bitmap.height * scale));
    const pad = 24;

    const canvas = document.createElement('canvas');
    canvas.width = w + pad * 2;
    canvas.height = h + pad * 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      bitmap.close();
      return blob;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, pad, pad, w, h);
    bitmap.close();

    // Auto-invert dark-mode math screenshots so neural ViT sees dark ink on white paper
    const imgData = ctx.getImageData(pad, pad, w, h);
    const d = imgData.data;
    let sum = 0;
    const step = Math.max(1, Math.floor((w * h) / 4000));
    let samples = 0;
    for (let i = 0; i < w * h; i += step) {
      const idx = i * 4;
      sum += 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      samples++;
    }
    if (samples > 0 && sum / samples < 110) {
      const full = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const fd = full.data;
      for (let i = 0; i < fd.length; i += 4) {
        fd[i] = 255 - fd[i];
        fd[i + 1] = 255 - fd[i + 1];
        fd[i + 2] = 255 - fd[i + 2];
      }
      ctx.putImageData(full, 0, 0);
    }

    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((res) => resolve(res ?? blob), 'image/png');
    });
  } catch {
    return blob;
  }
}

/**
 * Math-aware postprocessor fixing common Tesseract.js confusions on equations,
 * multi-line integral bounds, radicals (V / \/ -> \sqrt{...}), superscripts (x* / x? / x° / x2 -> x^2), and stray operators.
 */
export function cleanBrowserOcrMath(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';

  const mentionsIntegral = /integral/i.test(raw);
  // Filter out pure English instruction lines like "Evaluate the following integral."
  const mathLines = lines.filter(
    (l) => !/^(?:evaluate|find|solve|compute|calculate|simplify|differentiate|integrate)\b/i.test(l)
  );
  const candidates = mathLines.length > 0 ? mathLines : lines;

  // Detect 3-line definite integral layout from Tesseract: upper bound line, integrand line, lower bound line
  let detectedUpper: string | null = null;
  let detectedLower: string | null = null;
  const boundToken = /^-?(?:\d+(?:\.\d+)?|\\?pi|π|∞|inf)$/i;
  if (candidates.length >= 3) {
    const first = candidates[0];
    const last = candidates[candidates.length - 1];
    if (boundToken.test(first) && boundToken.test(last)) {
      detectedUpper = first.replace(/π|pi/gi, '\\pi').replace(/∞|inf/gi, '\\infty');
      detectedLower = last.replace(/π|pi/gi, '\\pi').replace(/∞|inf/gi, '\\infty');
    }
  }

  // Pick the line with the highest density of math characters
  const best = candidates.reduce((a, b) => {
    const score = (s: string) =>
      (s.match(/[0-9+\-*/=^()xXyY√∫π]/g) ?? []).length -
      (s.match(/[a-zA-Z]{5,}/g) ?? []).length * 2;
    return score(b) > score(a) ? b : a;
  });

  let s = best
    .replace(/[—–−]/g, '-')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/π/g, '\\pi ')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/\s+/g, ' ')
    .trim();

  // Detect integral glyph misread by Tesseract (e.g. "[xIn6xdx", "/ ln x dx", "fx^2 dx", "Sx dx")
  const hasDifferential = /d\s*[a-zA-Z]\s*$/.test(s);
  if (mentionsIntegral || hasDifferential) {
    const intPrefix =
      detectedLower !== null && detectedUpper !== null
        ? `\\int_{${detectedLower}}^{${detectedUpper}} `
        : '\\int ';
    // Replace misread leading integral symbol: [, {, |, /, f, S, I, J, ∫
    s = s.replace(/^(?:∫|\[|\{|\||\/|[fSIJ])\s*(?=[0-9a-zA-Z(\\])/, intPrefix);
    if ((mentionsIntegral || detectedLower !== null) && !s.startsWith('\\int')) {
      s = `${intPrefix}${s}`;
    }
    // Format trailing differential cleanly as \,dx
    s = s.replace(/(?<!\\)\s*d\s*([a-zA-Z])\s*$/, '\\,d$1');
  }

  // Fix Tesseract misreading "ln" as "In", "1n", "|n", "ln" (e.g. "xIn6x" -> "x \ln(6x)")
  s = s.replace(/(?:In|1n|\|n|\bln)\s*\(([^)]+)\)/g, ' \\ln\\left($1\\right) ');
  s = s.replace(/(?:In|1n|\|n|\bln)\s*([0-9]*[a-zA-Z](?:\^[0-9]+)?)/g, ' \\ln\\left($1\\right) ');
  // Normalize bare trig functions like "sin x" -> "\sin\left(x\right)"
  s = s.replace(/(?<!\\)\b(sin|cos|tan)\s+([0-9]*[a-zA-Z](?:\^[0-9]+)?)/g, '\\$1\\left($2\\right)');

  // Fix common Tesseract superscript-2 misreads: "x *" or "x*" or "x?" or "x°" or "x2"
  s = s.replace(/([a-zA-Z])\s*[*?°](?=\s*[+\-=),]|$)/g, '$1^2');
  s = s.replace(/([a-zA-Z])([2-9])(?=\s*[+\-=),\\]|$)/g, '$1^$2');

  // Fix Tesseract radical misreads:
  const leadingZeroRadical = s.match(/^0\s*(?:V|\\\/|√)\s*(.+)$/);
  if (leadingZeroRadical) {
    s = `\\sqrt{${leadingZeroRadical[1].trim()}}`;
  } else {
    s = s.replace(/(^|[=+\-*/(\s])(?:V|\\\/|√)\s*\(([^)]+)\)/g, '$1\\sqrt{$2}');
    s = s.replace(
      /(^|[=+\-*/(\s])(?:V|\\\/|√)\s*([0-9a-zA-Z^]+(?:\s*[+\-]\s*[0-9a-zA-Z^]+)*)/g,
      '$1\\sqrt{$2}'
    );
  }

  // Strip stray dangling binary operators at the very end
  s = s.replace(/\s*[+\-*/·•]\s*$/, '').trim();
  // Strip accidental leading punctuation/bullets
  s = s.replace(/^[•·.,:;]+\s*/, '').trim();
  // Balance accidental unclosed '[' if not an integral
  if (s.startsWith('[') && !s.includes(']')) {
    s = s.slice(1).trim();
  }

  return s.replace(/\s+/g, ' ').trim();
}
