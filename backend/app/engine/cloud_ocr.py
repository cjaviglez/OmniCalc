from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from typing import Optional, Tuple

_SYSTEM_PROMPT = (
    "You are a precise mathematical OCR engine like Photomath. "
    "Transcribe the mathematical expression, equation, integral, derivative, limit, or matrix "
    "shown in the image into a single clean standard LaTeX string.\n"
    "Rules:\n"
    "- Return ONLY the raw LaTeX expression. No markdown fences, no $ signs, no explanation, no prose.\n"
    "- Use standard LaTeX: \\frac{a}{b}, \\sqrt{x}, \\int_{a}^{b} f(x)\\,dx, \\frac{d}{dx}(...), "
    "\\lim_{x\\to a}, \\sum_{k=a}^{b}, \\begin{pmatrix}...\\end{pmatrix}, \\sin, \\cos, \\pi.\n"
    "- Preserve exponents (x^2), radicals (\\sqrt{64 - x^2}), bounds, and differentials (dx) accurately.\n"
    "- Ignore problem numbers (like '1.' or 'a)') or ruled notebook lines."
)


def _strip_latex_fences(text: str) -> str:
    s = text.strip()
    s = re.sub(r"^```(?:latex|tex)?\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s*```$", "", s)
    s = re.sub(r"^\$+|\$+$", "", s).strip()
    s = re.sub(r"^\\\[|\\\]$", "", s).strip()
    s = re.sub(r"^\\\(|\\\)$", "", s).strip()
    return s.strip()


def recognize_with_gemini_vision(
    image_bytes: bytes,
    mime_type: str = "image/png",
    api_key: Optional[str] = None,
) -> Optional[Tuple[str, str, int]]:
    """
    Zero-dependency Gemini Vision Math-to-LaTeX OCR using Python stdlib urllib.
    Works natively on Vercel Python Serverless Functions with 0 extra pip packages.
    Returns (latex, engine_name, elapsed_ms) or None if no key is configured.
    """
    key = (api_key or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not key:
        return None

    t0 = time.perf_counter()
    b64_img = base64.b64encode(image_bytes).decode("ascii")
    safe_mime = mime_type if mime_type and mime_type.startswith("image/") else "image/png"

    payload = {
        "contents": [
            {
                "parts": [
                    {"text": _SYSTEM_PROMPT},
                    {"inline_data": {"mime_type": safe_mime, "data": b64_img}},
                ]
            }
        ],
        "generationConfig": {
            "temperature": 0.0,
            "maxOutputTokens": 256,
        },
    }

    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.5-flash:generateContent?key={key}"
    )
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=14) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")[:240]
        raise RuntimeError(f"Vision API HTTP {exc.code}: {detail}") from exc
    except Exception as exc:
        raise RuntimeError(f"Vision API request failed: {exc}") from exc

    candidates = body.get("candidates") or []
    parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
    raw_text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    latex = _strip_latex_fences(raw_text)
    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return latex, "gemini-vision", elapsed_ms
