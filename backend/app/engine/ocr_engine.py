from __future__ import annotations

import io
import re
import threading
import time
from typing import Optional, Tuple

from PIL import Image, ImageOps

from app.engine.latex_parser import parse_input

_MODEL_LOCK = threading.Lock()
_LATEX_OCR_MODEL = None
_LATEX_OCR_FAILED = False

_ALLOWED_LATEX_COMMANDS = {
    "frac", "dfrac", "tfrac", "sqrt", "int", "sum", "prod", "lim", "to", "rightarrow",
    "sin", "cos", "tan", "csc", "sec", "cot", "arcsin", "arccos", "arctan",
    "sinh", "cosh", "tanh", "ln", "log", "exp", "det", "abs", "mod",
    "pi", "theta", "alpha", "beta", "gamma", "lambda", "omega", "phi", "sigma", "infty",
    "left", "right", "cdot", "times", "div", "pm", "mp", "le", "leq", "ge", "geq", "neq",
    "partial", "begin", "end", "pmatrix", "bmatrix", "vmatrix", "matrix",
    "lfloor", "rfloor", "lceil", "rceil", "operatorname", "mathrm", "text", "binom",
}


def _get_latex_ocr_model():
    global _LATEX_OCR_MODEL, _LATEX_OCR_FAILED
    if _LATEX_OCR_FAILED:
        return None
    if _LATEX_OCR_MODEL is not None:
        return _LATEX_OCR_MODEL
    with _MODEL_LOCK:
        if _LATEX_OCR_MODEL is not None:
            return _LATEX_OCR_MODEL
        try:
            from rapid_latex_ocr import LaTeXOCR  # type: ignore

            _LATEX_OCR_MODEL = LaTeXOCR()
            return _LATEX_OCR_MODEL
        except Exception:
            _LATEX_OCR_FAILED = True
            return None


def _preprocess_image(image_bytes: bytes) -> Tuple[bytes, Image.Image]:
    """
    Strip faint background lines/shadows/paper tint, isolate crisp dark ink on pure white,
    and tightly crop around the equation with balanced padding.
    """
    img = Image.open(io.BytesIO(image_bytes))
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        bg = Image.new("RGB", img.size, (255, 255, 255))
        rgba = img.convert("RGBA")
        bg.paste(rgba, mask=rgba.split()[3])
        img = bg
    else:
        img = img.convert("RGB")

    # Convert to grayscale and invert dark-mode screenshots
    gray = ImageOps.grayscale(img)
    hist = gray.histogram()
    total_px = sum(hist) or 1
    mean_luma = sum(i * c for i, c in enumerate(hist)) / total_px
    if mean_luma < 110:
        gray = ImageOps.invert(gray)

    # Strip faint notebook lines & off-white tint (> 175 -> pure white)
    cleaned_gray = gray.point(lambda p: 255 if p > 175 else int(max(0, min(255, (p / 175.0) * 210))))

    ink_mask = cleaned_gray.point(lambda p: 255 if p < 200 else 0)
    bbox = ink_mask.getbbox()
    if bbox:
        pad = 22
        x0 = max(0, bbox[0] - pad)
        y0 = max(0, bbox[1] - pad)
        x1 = min(cleaned_gray.width, bbox[2] + pad)
        y1 = min(cleaned_gray.height, bbox[3] + pad)
        cleaned_gray = cleaned_gray.crop((x0, y0, x1, y1))

    cleaned_gray = ImageOps.expand(cleaned_gray, border=18, fill=255)
    rgb = cleaned_gray.convert("RGB")

    max_dim = 1024
    if max(rgb.width, rgb.height) > max_dim:
        rgb.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

    out_buf = io.BytesIO()
    rgb.save(out_buf, format="PNG")
    return out_buf.getvalue(), rgb


def _clean_ocr_latex(raw: str) -> str:
    """Clean common LaTeX OCR formatting quirks into valid MathLive / SymPy LaTeX."""
    s = raw.strip()
    s = re.sub(r"^\$+|\$+$", "", s).strip()
    s = re.sub(r"^\\\[|\\\]$", "", s).strip()
    s = s.replace("\\displaystyle", "")
    s = s.replace("\\textstyle", "")
    s = s.replace("\\scriptscriptstyle", "")
    s = s.replace("\\scriptstyle", "")
    s = re.sub(r"\\(bf|rm|it|sf|tt|cal|mathbb|mathrm|mathbf)\{([^}]*)\}", r"\2", s)
    s = re.sub(
        r"\\text\{([^}]*)\}",
        lambda m: m.group(1) if re.match(r"^[a-zA-Z0-9\s+\-*/=^()]+$", m.group(1)) else m.group(0),
        s,
    )
    s = s.replace("\\,", " ").replace("\\;", " ").replace("\\:", " ")
    s = s.replace("\\quad", " ").replace("\\qquad", " ")
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _has_unknown_latex_commands(latex: str) -> bool:
    """Reject LaTeX containing layout/hallucinated macros like \\makebox, \\subseteq, \\Gamma."""
    for m in re.finditer(r"\\([a-zA-Z]+)", latex):
        cmd = m.group(1)
        if cmd not in _ALLOWED_LATEX_COMMANDS:
            return True
    return False


def _looks_degenerate(latex: str) -> bool:
    """Detect Vision-Transformer repetition loops or non-math hallucinated macros."""
    if not latex or len(latex) > 180:
        return True
    if _has_unknown_latex_commands(latex):
        return True
    if re.search(r"(\\[a-zA-Z]+)\s*(\1\s*){3,}", latex):
        return True
    if re.search(r"(.{2,6})\1{4,}", latex):
        return True
    return False


def _tesseract_to_latex(img: Image.Image) -> str:
    """Fast local OCR via Tesseract with math symbol normalization."""
    import pytesseract  # type: ignore

    work = img
    if work.height < 140:
        scale = max(2, 180 // max(1, work.height))
        work = work.resize((work.width * scale, work.height * scale), Image.Resampling.LANCZOS)

    gray = ImageOps.autocontrast(ImageOps.grayscale(work))
    raw = pytesseract.image_to_string(gray, config="--psm 6").strip()
    if not raw:
        return ""

    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    best = max(lines, key=lambda ln: sum(ch in "0123456789+-*/=^()xXyY" for ch in ln)) if lines else raw

    s = best
    s = s.replace("—", "-").replace("–", "-").replace("−", "-")
    s = s.replace("×", "*").replace("÷", "/")
    s = s.replace("²", "^2").replace("³", "^3").replace("⁴", "^4")
    s = s.replace("π", "\\pi ").replace("√", "\\sqrt")
    s = s.replace("≤", "\\le ").replace("≥", "\\ge ")
    # Fix common Tesseract superscript flattening/misreads like "x2" or "x?" -> "x^2"
    s = re.sub(r"([a-zA-Z])\?(?=\s*[+\-=)]|\s*$)", r"\1^2", s)
    s = re.sub(r"([a-zA-Z])([2-9])(?=\s*[+\-=)]|\s*$)", r"\1^\2", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _can_parse(latex: str) -> bool:
    if not latex or len(latex.strip()) == 0:
        return False
    try:
        parse_input(latex)
        return True
    except Exception:
        return False


def _score_candidate(latex: str, is_rapid: bool) -> int:
    """Score valid math candidates so 2D formulas prefer RapidLaTeXOCR and clean equations win."""
    if not latex or _looks_degenerate(latex) or not _can_parse(latex):
        return -100
    score = 10
    if any(tok in latex for tok in ("\\frac", "\\int", "\\sqrt", "\\sum", "\\lim", "\\begin{")):
        score += 30 if is_rapid else 10
    if "=" in latex:
        score += 12
    if any(ch.isdigit() for ch in latex):
        score += 8
    if any(op in latex for op in ("+", "-", "*", "/", "^")):
        score += 6
    # Penalize unexpected uppercase variables like X, D, Q when not a matrix
    if re.search(r"\b[A-Z]\b", latex) and "\\begin{" not in latex:
        score -= 5
    return score


def recognize_math_image(image_bytes: bytes) -> Tuple[str, str, Optional[str], int]:
    """
    Dual-engine math recognition: runs RapidLaTeXOCR (for 2D LaTeX: fractions, integrals, roots,
    matrices) and Tesseract (fast, high-accuracy inline equations), validates against strict math
    whitelists and SymPy parsing, and picks the strongest candidate.
    """
    t0 = time.perf_counter()
    clean_bytes, pil_img = _preprocess_image(image_bytes)

    rapid_latex = ""
    model = _get_latex_ocr_model()
    if model is not None:
        try:
            raw_res, _ = model(clean_bytes)
            candidate = _clean_ocr_latex(str(raw_res or ""))
            if not _looks_degenerate(candidate):
                rapid_latex = candidate
        except Exception:
            rapid_latex = ""

    tess_latex = ""
    try:
        tess_latex = _tesseract_to_latex(pil_img)
    except Exception:
        tess_latex = ""

    rapid_score = _score_candidate(rapid_latex, is_rapid=True)
    tess_score = _score_candidate(tess_latex, is_rapid=False)

    elapsed = int((time.perf_counter() - t0) * 1000)

    if rapid_score > tess_score and rapid_score > 0:
        return rapid_latex, "rapid_latex_ocr", rapid_latex, elapsed
    if tess_score >= rapid_score and tess_score > 0:
        return tess_latex, "tesseract", tess_latex, elapsed

    # Fallback: return whichever non-empty text exists so user can edit in MathLive
    chosen = rapid_latex or tess_latex
    engine = "rapid_latex_ocr" if rapid_latex else "tesseract"
    return chosen, engine, chosen, elapsed
