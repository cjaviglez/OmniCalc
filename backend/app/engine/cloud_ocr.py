from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Optional

from app.schemas import ActionType

_VALID_ACTIONS = {
    "auto",
    "evaluate",
    "simplify",
    "solve",
    "factor",
    "expand",
    "apart",
    "differentiate",
    "integrate",
    "limit",
    "series",
    "det",
    "inverse",
    "transpose",
    "rref",
    "eigenvals",
    "ode",
}

_VISION_PROMPT = """You are an expert Photomath-grade mathematical vision parser.
Look carefully at the screenshot or photo. Read BOTH the written instructions (e.g., "Evaluate the following integral", "Find the derivative of...", "Factor completely", "Find the area under y = ... from 0 to 8", "Solve for x", "Find the eigenvalues") AND the 2D mathematical expression (including integral bounds, floating exponents like x^7, stacked fractions, radicals, limits, matrices, and handwriting).

Return ONLY a valid JSON object (no markdown fences, no commentary) with this exact schema:
{
  "instruction": "short quote of the task instruction shown in the image, or null if only an expression is shown",
  "action": "one of: auto | evaluate | simplify | solve | factor | expand | apart | differentiate | integrate | limit | series | det | inverse | transpose | rref | eigenvals | ode",
  "latex": "the exact clean LaTeX expression to pass into SymPy",
  "variable": "primary variable name like 'x', 't', or null",
  "summary": "one short plain-English sentence describing what will be computed"
}

Critical LaTeX & action rules:
- If the image already contains an integral sign (e.g. \\int_{2}^{8} \\ln x\\,dx or \\int x^7 \\ln(6x)\\,dx), put the full integral in "latex" and set "action": "auto".
- Pay extreme attention to integral bounds (lower bound at the bottom of \\int, upper bound at the top of \\int) and floating exponents (like x^7, x^2, e^{-x^2}).
- If the image shows a system of 2+ equations, join them with a semicolon in "latex" (e.g. "2x + y = 7; x - y = 2") and set "action": "auto".
- If the instruction asks to find the area under f(x) from a to b, write the definite integral \\int_{a}^{b} f(x)\\,dx in "latex" and set "action": "auto".
- If the instruction says "Find the derivative of f(x) = ..." or "Differentiate ...", put the expression in "latex" (or \\frac{d}{dx}(...)) and set "action": "differentiate".
- If the instruction says "Factor ..." set "action": "factor"; "Expand ..." -> "expand"; "Partial fractions" -> "apart"; "Taylor/Maclaurin series" -> "series"; "Solve ..." -> "solve"; "Determinant" -> "det"; "Inverse" -> "inverse"; "RREF / row reduce" -> "rref"; "Eigenvalues" -> "eigenvals".
- Use standard LaTeX: \\frac{a}{b}, \\sqrt{64 - x^2}, \\int_{a}^{b} ...\\,dx, \\ln\\left(6x\\right), \\sin\\left(x\\right), \\pi, \\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}.
- Double-check every exponent, minus sign, radical, and integral bound carefully!
- Ignore problem numbers like "1.", "a)", or watermark/UI chrome."""


@dataclass
class VisionParseResult:
    latex: str
    action: ActionType
    variable: Optional[str]
    instruction: Optional[str]
    summary: Optional[str]
    engine: str
    elapsed_ms: int


def detect_instruction_action(text: Optional[str]) -> tuple[ActionType, Optional[str]]:
    """Infer SymPy action from English instructions found in OCR text."""
    if not text:
        return "auto", None
    low = text.lower()
    patterns: list[tuple[str, ActionType, str]] = [
        (r"\b(?:partial\s+fraction|decompose)\b", "apart", "Partial fraction decomposition"),
        (r"\b(?:taylor|maclaurin)\s+series\b", "series", "Find Taylor/Maclaurin series"),
        (r"\b(?:eigenvalue|eigenvalues)\b", "eigenvals", "Find eigenvalues"),
        (r"\b(?:rref|row\s+reduc|reduced\s+row)\b", "rref", "Compute reduced row echelon form"),
        (r"\b(?:determinant|\bdet\b)\b", "det", "Find determinant"),
        (r"\b(?:inverse\s+matrix|find\s+the\s+inverse)\b", "inverse", "Find matrix inverse"),
        (r"\b(?:transpose)\b", "transpose", "Find transpose"),
        (r"\b(?:second\s+derivative|differentiate|find\s+the\s+derivative|derivative\s+of)\b", "differentiate", "Differentiate"),
        (r"\b(?:antiderivative|indefinite\s+integral|integrate|evaluate\s+the.*integral)\b", "auto", "Evaluate integral"),
        (r"\b(?:factor\s+completely|factorize|factor\s+the)\b", "factor", "Factor expression"),
        (r"\b(?:expand\s+the|multiply\s+out)\b", "expand", "Expand expression"),
        (r"\b(?:simplify)\b", "simplify", "Simplify expression"),
        (r"\b(?:differential\s+equation|\bode\b)\b", "ode", "Solve differential equation"),
        (r"\b(?:solve\s+for|find\s+the\s+roots|find\s+all\s+solutions|solve\s+the\s+equation)\b", "solve", "Solve equation"),
    ]
    for pat, action, label in patterns:
        if re.search(pat, low):
            return action, label
    return "auto", None


def _strip_latex_fences(text: str) -> str:
    s = text.strip()
    s = re.sub(r"^```(?:json|latex|tex)?\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s*```$", "", s)
    s = re.sub(r"^\$+|\$+$", "", s).strip()
    s = re.sub(r"^\\\[|\\\]$", "", s).strip()
    s = re.sub(r"^\\\(|\\\)$", "", s).strip()
    return s.strip()


def _parse_vision_json(raw_text: str, engine: str, elapsed_ms: int) -> VisionParseResult:
    cleaned = _strip_latex_fences(raw_text)
    # Try locating a JSON object in the model output
    json_match = re.search(r"\{[\s\S]*\}", cleaned)
    if json_match:
        try:
            obj = json.loads(json_match.group(0))
            latex = _strip_latex_fences(str(obj.get("latex") or ""))
            raw_act = str(obj.get("action") or "auto").strip().lower()
            action: ActionType = raw_act if raw_act in _VALID_ACTIONS else "auto"  # type: ignore
            # If latex already has \int, \frac{d}{dx}, \lim, keep action="auto" so parser routes cleanly
            if latex.startswith("\\int") or latex.startswith("\\lim") or latex.startswith("\\frac{d"):
                action = "auto"
            var = obj.get("variable")
            if isinstance(var, str):
                var = var.strip() or None
            else:
                var = None
            instr = obj.get("instruction")
            summary = obj.get("summary")
            return VisionParseResult(
                latex=latex,
                action=action,
                variable=var,
                instruction=str(instr).strip() if instr else None,
                summary=str(summary).strip() if summary else None,
                engine=engine,
                elapsed_ms=elapsed_ms,
            )
        except Exception:
            pass

    # Fallback if model returned raw LaTeX instead of JSON
    action, instr = detect_instruction_action(cleaned)
    return VisionParseResult(
        latex=cleaned,
        action=action,
        variable=None,
        instruction=instr,
        summary=None,
        engine=engine,
        elapsed_ms=elapsed_ms,
    )


_DISCOVERED_GEMINI_CACHE: tuple[float, list[str]] = (0.0, [])


def _discover_gemini_flash_models(key: str) -> list[str]:
    """Query Google's models list API to auto-discover live Flash vision models if defaults change."""
    global _DISCOVERED_GEMINI_CACHE
    now = time.time()
    cached_ts, cached_models = _DISCOVERED_GEMINI_CACHE
    if cached_models and (now - cached_ts) < 600:
        return cached_models

    url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100"
    req = urllib.request.Request(
        url,
        headers={"x-goog-api-key": key},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return []

    found: list[tuple[tuple[int, int, int], str]] = []
    for item in data.get("models") or []:
        name = str(item.get("name") or "")
        if name.startswith("models/"):
            name = name[len("models/"):]
        methods = item.get("supportedGenerationMethods") or []
        if "generateContent" not in methods:
            continue
        low = name.lower()
        if "gemini" not in low or "flash" not in low:
            continue
        if any(skip in low for skip in ("tts", "audio", "image", "embed", "live", "2.0", "1.5", "1.0")):
            continue
        m = re.search(r"gemini-(\d+)(?:\.(\d+))?", low)
        major = int(m.group(1)) if m else 0
        minor = int(m.group(2)) if (m and m.group(2)) else 0
        is_lite = 0 if "lite" in low else 1
        found.append(((major, minor, is_lite), name))

    found.sort(key=lambda pair: pair[0], reverse=True)
    discovered = [name for _, name in found[:5]]
    if discovered:
        _DISCOVERED_GEMINI_CACHE = (now, discovered)
    return discovered


def _call_gemini(image_bytes: bytes, mime_type: str, key: str) -> VisionParseResult:
    b64_img = base64.b64encode(image_bytes).decode("ascii")
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": _VISION_PROMPT},
                    {"inline_data": {"mime_type": mime_type, "data": b64_img}},
                ]
            }
        ],
        "generationConfig": {
            "temperature": 0.0,
            "maxOutputTokens": 2048,
            "responseMimeType": "application/json",
        },
    }
    custom_model = os.environ.get("GEMINI_MODEL", "").strip()
    primary_models = [
        m
        for m in [
            custom_model,
            "gemini-3.8-flash",
            "gemini-3.6-flash",
            "gemini-3.5-flash-lite",
            "gemini-2.5-flash",
        ]
        if m
    ]
    tried: set[str] = set()
    queue: list[str] = list(dict.fromkeys(primary_models))
    discovered_once = False
    errors: list[str] = []

    while queue:
        model_name = queue.pop(0)
        if model_name in tried:
            continue
        tried.add(model_name)

        t0 = time.perf_counter()
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model_name}:generateContent"
        )
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": key,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            candidates = body.get("candidates") or []
            parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
            raw_text = "".join(
                p.get("text", "")
                for p in parts
                if isinstance(p, dict) and not p.get("thought")
            )
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            return _parse_vision_json(raw_text, model_name, elapsed_ms)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="ignore")[:240]
            err_msg = f"Gemini Vision ({model_name}) HTTP {exc.code}: {detail}"
            errors.append(err_msg)
            # Invalid API key / forbidden should fail immediately rather than retrying models
            if exc.code in (401, 403):
                raise RuntimeError(err_msg) from exc
            if exc.code == 400 and "api key" in detail.lower():
                raise RuntimeError(err_msg) from exc
            # If a model wasn't found (404), auto-discover live models from Google's API once
            if exc.code == 404 and not discovered_once:
                discovered_once = True
                for live_model in _discover_gemini_flash_models(key):
                    if live_model not in tried and live_model not in queue:
                        queue.append(live_model)
        except Exception as exc:
            errors.append(f"Gemini Vision ({model_name}): {exc}")

    raise RuntimeError(errors[0] if errors else "Gemini Vision failed")


def _call_openai_compat(
    image_bytes: bytes,
    mime_type: str,
    key: str,
    url: str,
    model: str,
    engine_label: str,
    extra_headers: Optional[dict[str, str]] = None,
) -> VisionParseResult:
    t0 = time.perf_counter()
    b64_img = base64.b64encode(image_bytes).decode("ascii")
    data_url = f"data:{mime_type};base64,{b64_img}"
    payload = {
        "model": model,
        "temperature": 0.0,
        "max_tokens": 512,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": _VISION_PROMPT},
                    {"type": "image_url", "image_url": {"url": data_url}},
                ],
            }
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {key}",
    }
    if extra_headers:
        headers.update(extra_headers)

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=16) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")[:240]
        raise RuntimeError(f"{engine_label} HTTP {exc.code}: {detail}") from exc

    choices = body.get("choices") or []
    raw_text = (choices[0].get("message") or {}).get("content", "") if choices else ""
    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return _parse_vision_json(str(raw_text), engine_label, elapsed_ms)


def recognize_with_cloud_vision(
    image_bytes: bytes,
    mime_type: str = "image/png",
    explicit_key: Optional[str] = None,
) -> Optional[VisionParseResult]:
    """
    Auto-detect and call Gemini (AIza...), Groq (gsk_...), OpenRouter (sk-or-...), or OpenAI (sk-...)
    Vision AI to read BOTH screenshot instructions and 2D math expressions into structured SymPy inputs.
    """
    safe_mime = mime_type if mime_type and mime_type.startswith("image/") else "image/png"
    key = (explicit_key or "").strip()

    # Auto-detect provider from user-supplied key prefix
    if key:
        if key.startswith("gsk_"):
            return _call_openai_compat(
                image_bytes,
                safe_mime,
                key,
                "https://api.groq.com/openai/v1/chat/completions",
                os.environ.get("GROQ_VISION_MODEL", "meta-llama/llama-4-scout-17b-16e-instruct"),
                "groq-vision",
            )
        if key.startswith("sk-or-"):
            return _call_openai_compat(
                image_bytes,
                safe_mime,
                key,
                "https://openrouter.ai/api/v1/chat/completions",
                os.environ.get("OPENROUTER_VISION_MODEL", "google/gemini-2.5-flash"),
                "openrouter-vision",
                extra_headers={"X-Title": "OmniCalc"},
            )
        if key.startswith("sk-"):
            return _call_openai_compat(
                image_bytes,
                safe_mime,
                key,
                "https://api.openai.com/v1/chat/completions",
                os.environ.get("OPENAI_VISION_MODEL", "gpt-4o-mini"),
                "openai-vision",
            )
        return _call_gemini(image_bytes, safe_mime, key)

    # Check server environment variables (Vercel Dashboard -> Settings -> Environment Variables)
    gemini_env = os.environ.get("GEMINI_API_KEY", "").strip()
    if gemini_env:
        return _call_gemini(image_bytes, safe_mime, gemini_env)

    groq_env = os.environ.get("GROQ_API_KEY", "").strip()
    if groq_env:
        return _call_openai_compat(
            image_bytes,
            safe_mime,
            groq_env,
            "https://api.groq.com/openai/v1/chat/completions",
            os.environ.get("GROQ_VISION_MODEL", "meta-llama/llama-4-scout-17b-16e-instruct"),
            "groq-vision",
        )

    openrouter_env = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if openrouter_env:
        return _call_openai_compat(
            image_bytes,
            safe_mime,
            openrouter_env,
            "https://openrouter.ai/api/v1/chat/completions",
            os.environ.get("OPENROUTER_VISION_MODEL", "google/gemini-2.5-flash"),
            "openrouter-vision",
            extra_headers={"X-Title": "OmniCalc"},
        )

    openai_env = os.environ.get("OPENAI_API_KEY", "").strip()
    if openai_env:
        return _call_openai_compat(
            image_bytes,
            safe_mime,
            openai_env,
            "https://api.openai.com/v1/chat/completions",
            os.environ.get("OPENAI_VISION_MODEL", "gpt-4o-mini"),
            "openai-vision",
        )

    return None


def has_server_cloud_vision() -> bool:
    return bool(
        os.environ.get("GEMINI_API_KEY", "").strip()
        or os.environ.get("GROQ_API_KEY", "").strip()
        or os.environ.get("OPENROUTER_API_KEY", "").strip()
        or os.environ.get("OPENAI_API_KEY", "").strip()
    )
