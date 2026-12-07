from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from typing import Literal, Optional
from fastapi import Depends, FastAPI, File, Form, Header, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.auth import (
    AuthUser,
    clear_session_cookie,
    get_authenticated_user,
    get_effective_user,
    get_google_client_id,
    get_session_profile,
    is_email_required,
    is_google_enabled,
    is_invite_code_enabled,
    is_protection_enabled,
    require_access,
    set_session_cookie,
    verify_credentials,
    verify_google_id_token,
)
from app.engine.cas_solver import solve_request
from app.engine.cloud_ocr import (
    detect_instruction_action,
    has_server_cloud_vision,
    recognize_with_cloud_vision,
)
from app.history_store import (
    add_history,
    clear_history,
    delete_history_item,
    get_user_prefs,
    list_history,
    save_user_prefs,
    storage_backend_name,
)
from app.schemas import ComputeRequest, ComputeResponse, OcrResponse

try:
    from app.engine.ocr_engine import recognize_math_image  # type: ignore

    _LOCAL_OCR_AVAILABLE = True
except Exception:
    recognize_math_image = None
    _LOCAL_OCR_AVAILABLE = False

app = FastAPI(
    title="OmniCalc SymPy CAS & Photo OCR API",
    version="1.3.0",
    description="Symbolic algebra, calculus, linear algebra, step-by-step solving, Vision AI photo OCR, Google Auth, and per-user private history.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()"
    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto", "").lower() == "https"
    )
    if is_https:
        response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


_EXECUTOR = ThreadPoolExecutor(max_workers=4)
_COMPUTE_TIMEOUT_SEC = 6.0
_OCR_TIMEOUT_SEC = 18.0
_MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB


class LoginRequest(BaseModel):
    accessCode: str
    email: Optional[str] = None


class GoogleLoginRequest(BaseModel):
    credential: str


class HistoryCreateRequest(BaseModel):
    latex: str
    exactLatex: Optional[str] = None
    decimalLatex: Optional[str] = None
    kind: Optional[str] = "expression"
    action: Optional[str] = "auto"
    source: Optional[str] = "calculator"


class PrefsUpdateRequest(BaseModel):
    theme: Optional[Literal["light", "dark"]] = None
    angleMode: Optional[Literal["rad", "deg"]] = None
    piGrid: Optional[bool] = None
    mode: Optional[Literal["calculator", "studio"]] = None


@app.get("/api/auth/status")
def auth_status(request: Request) -> dict:
    protected = is_protection_enabled()
    profile = get_session_profile(request)
    user = get_authenticated_user(request)
    return {
        "protected": protected,
        "authenticated": bool(user),
        "requireEmail": is_email_required(),
        "googleEnabled": is_google_enabled(),
        "googleClientId": get_google_client_id() or None,
        "inviteCodeEnabled": is_invite_code_enabled(),
        "user": profile.sub if profile else (user if protected and user else None),
        "profile": profile.to_dict() if profile else None,
    }


@app.post("/api/auth/login")
def auth_login(body: LoginRequest, request: Request, response: Response) -> dict:
    ok, subject, err = verify_credentials(request, body.accessCode, body.email)
    if not ok:
        return JSONResponse(status_code=401, content={"ok": False, "error": err})
    profile = AuthUser(
        sub=subject,
        email=subject if "@" in subject else None,
        name=subject.split("@")[0] if "@" in subject else subject,
        provider="invite",
    )
    set_session_cookie(response, request, subject, profile=profile)
    return {"ok": True, "authenticated": True, "user": subject, "profile": profile.to_dict()}


@app.post("/api/auth/google")
def auth_google(body: GoogleLoginRequest, request: Request, response: Response) -> dict:
    ok, profile, err = verify_google_id_token(request, body.credential)
    if not ok or profile is None:
        status = 403 if "approved access list" in err.lower() else 401
        return JSONResponse(status_code=status, content={"ok": False, "error": err})
    set_session_cookie(response, request, profile.sub, profile=profile)
    return {
        "ok": True,
        "authenticated": True,
        "user": profile.sub,
        "profile": profile.to_dict(),
    }


@app.post("/api/auth/logout")
def auth_logout(response: Response) -> dict:
    clear_session_cookie(response)
    return {"ok": True, "authenticated": False}


@app.get("/api/history")
def api_list_history(user: AuthUser = Depends(get_effective_user)) -> dict:
    items = list_history(user.storage_key(), limit=150)
    return {
        "ok": True,
        "items": items,
        "storage": storage_backend_name(),
        "user": user.email or user.sub,
    }


@app.post("/api/history")
def api_add_history(body: HistoryCreateRequest, user: AuthUser = Depends(get_effective_user)) -> dict:
    if not body.latex.strip():
        return {"ok": False, "error": "Empty expression"}
    item = add_history(
        user_key=user.storage_key(),
        latex=body.latex,
        exact_latex=body.exactLatex,
        decimal_latex=body.decimalLatex,
        kind=body.kind,
        action=body.action,
        source=body.source or "calculator",
    )
    return {"ok": True, "item": item}


@app.delete("/api/history/{item_id}")
def api_delete_history_item(item_id: str, user: AuthUser = Depends(get_effective_user)) -> dict:
    deleted = delete_history_item(user.storage_key(), item_id)
    return {"ok": True, "deleted": deleted}


@app.delete("/api/history")
def api_clear_history(user: AuthUser = Depends(get_effective_user)) -> dict:
    clear_history(user.storage_key())
    return {"ok": True}


@app.get("/api/prefs")
def api_get_prefs(user: AuthUser = Depends(get_effective_user)) -> dict:
    return {"ok": True, "prefs": get_user_prefs(user.storage_key())}


@app.post("/api/prefs")
def api_save_prefs(
    body: PrefsUpdateRequest,
    request: Request,
    response: Response,
    user: AuthUser = Depends(get_effective_user),
) -> dict:
    saved = save_user_prefs(user.storage_key(), body.model_dump(exclude_none=True))
    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto", "").lower() == "https"
    )
    if saved.get("theme") in ("light", "dark"):
        response.set_cookie(
            key="omnicalc_theme",
            value=saved["theme"],
            max_age=365 * 24 * 3600,
            httponly=False,
            secure=is_https,
            samesite="lax",
            path="/",
        )
    return {"ok": True, "prefs": saved}


@app.get("/api/health")
def health() -> dict:
    has_cloud = has_server_cloud_vision()
    return {
        "status": "ok",
        "engine": "sympy",
        "ocr": _LOCAL_OCR_AVAILABLE or has_cloud,
        "cloudVision": has_cloud,
        "protected": is_protection_enabled(),
        "googleAuth": is_google_enabled(),
        "historyStorage": storage_backend_name(),
    }


def _run_with_timeout(req: ComputeRequest) -> ComputeResponse:
    future = _EXECUTOR.submit(solve_request, req)
    try:
        return future.result(timeout=_COMPUTE_TIMEOUT_SEC)
    except FuturesTimeoutError:
        return ComputeResponse(
            ok=False,
            inputLatex=req.latex,
            error="Symbolic computation timed out (>6s). Try simplifying or using numeric bounds.",
        )


@app.post("/api/compute", response_model=ComputeResponse)
def compute(req: ComputeRequest, _user: str = Depends(require_access)) -> ComputeResponse:
    return _run_with_timeout(req)


@app.post("/api/steps", response_model=ComputeResponse)
def steps(req: ComputeRequest, _user: str = Depends(require_access)) -> ComputeResponse:
    req_with_steps = req.model_copy(update={"includeSteps": True})
    return _run_with_timeout(req_with_steps)


@app.post("/api/ocr", response_model=OcrResponse)
async def ocr_solve(
    file: UploadFile = File(...),
    angleMode: Literal["rad", "deg"] = Form("rad"),
    x_vision_api_key: Optional[str] = Header(default=None),
    x_gemini_api_key: Optional[str] = Header(default=None),
    _user: str = Depends(require_access),
):
    image_bytes = await file.read()
    if not image_bytes:
        return OcrResponse(ok=False, error="Uploaded image is empty.")
    if len(image_bytes) > _MAX_IMAGE_BYTES:
        return OcrResponse(ok=False, error="Image exceeds 10 MB limit.")

    # 1. Prefer Instruction-Aware Cloud Vision AI (Gemini / Groq / OpenAI) when configured
    explicit_key = (x_vision_api_key or x_gemini_api_key or "").strip() or None
    if explicit_key or has_server_cloud_vision():
        try:
            vision = recognize_with_cloud_vision(
                image_bytes,
                mime_type=file.content_type or "image/png",
                explicit_key=explicit_key,
            )
            if vision and vision.latex:
                solution = _run_with_timeout(
                    ComputeRequest(
                        latex=vision.latex,
                        action=vision.action,
                        variable=vision.variable,
                        angleMode=angleMode,
                        includeSteps=True,
                    )
                )
                return OcrResponse(
                    ok=True,
                    recognizedLatex=vision.latex,
                    rawText=vision.latex,
                    detectedInstruction=vision.instruction,
                    detectedAction=vision.action,
                    problemSummary=vision.summary,
                    ocrEngine=vision.engine,
                    elapsedMs=vision.elapsed_ms,
                    solution=solution,
                )
        except Exception as exc:
            if not _LOCAL_OCR_AVAILABLE:
                return OcrResponse(ok=False, ocrEngine="cloud-vision", error=str(exc))

    # 2. Local dual-engine OCR (RapidLaTeXOCR + Tesseract) when running locally
    if not _LOCAL_OCR_AVAILABLE or recognize_math_image is None:
        return JSONResponse(
            status_code=501,
            content=OcrResponse(
                ok=False,
                ocrEngine="unavailable",
                error="Server OCR is disabled in serverless mode; browser 2D neural OCR will handle this image.",
            ).model_dump(),
        )

    future = _EXECUTOR.submit(recognize_math_image, image_bytes)
    try:
        recognized_latex, engine_used, raw_text, elapsed_ms = future.result(timeout=_OCR_TIMEOUT_SEC)
    except FuturesTimeoutError:
        return OcrResponse(ok=False, error="Image recognition timed out. Try cropping tightly around the equation.")
    except Exception as exc:
        return OcrResponse(ok=False, error=f"Could not read image: {exc}")

    if not recognized_latex:
        return OcrResponse(
            ok=False,
            ocrEngine=engine_used,
            elapsedMs=elapsed_ms,
            error="No math expression could be detected in the image. Try cropping closely around the equation.",
        )

    detected_action, detected_instr = detect_instruction_action(raw_text)
    solution = _run_with_timeout(
        ComputeRequest(
            latex=recognized_latex,
            action=detected_action,
            angleMode=angleMode,
            includeSteps=True,
        )
    )
    return OcrResponse(
        ok=True,
        recognizedLatex=recognized_latex,
        rawText=raw_text,
        detectedInstruction=detected_instr,
        detectedAction=detected_action,
        ocrEngine=engine_used,
        elapsedMs=elapsed_ms,
        solution=solution,
    )
