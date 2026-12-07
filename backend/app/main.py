from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from typing import Literal
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.engine.cas_solver import solve_request
from app.schemas import ComputeRequest, ComputeResponse, OcrResponse

try:
    from app.engine.ocr_engine import recognize_math_image  # type: ignore

    _OCR_AVAILABLE = True
except Exception:
    recognize_math_image = None
    _OCR_AVAILABLE = False

app = FastAPI(
    title="OmniCalc SymPy CAS & Photo OCR API",
    version="1.0.0",
    description="Symbolic algebra, calculus, linear algebra, Photomath-style step-by-step solving, and image math recognition.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_EXECUTOR = ThreadPoolExecutor(max_workers=4)
_COMPUTE_TIMEOUT_SEC = 6.0
_OCR_TIMEOUT_SEC = 18.0
_MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "engine": "sympy", "ocr": _OCR_AVAILABLE}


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
def compute(req: ComputeRequest) -> ComputeResponse:
    return _run_with_timeout(req)


@app.post("/api/steps", response_model=ComputeResponse)
def steps(req: ComputeRequest) -> ComputeResponse:
    req_with_steps = req.model_copy(update={"includeSteps": True})
    return _run_with_timeout(req_with_steps)


@app.post("/api/ocr", response_model=OcrResponse)
async def ocr_solve(
    file: UploadFile = File(...),
    angleMode: Literal["rad", "deg"] = Form("rad"),
):
    if not _OCR_AVAILABLE or recognize_math_image is None:
        return JSONResponse(
            status_code=501,
            content=OcrResponse(
                ok=False,
                ocrEngine="unavailable",
                error="Server OCR is disabled in serverless mode; client browser OCR will handle this image.",
            ).model_dump(),
        )

    image_bytes = await file.read()
    if not image_bytes:
        return OcrResponse(ok=False, error="Uploaded image is empty.")
    if len(image_bytes) > _MAX_IMAGE_BYTES:
        return OcrResponse(ok=False, error="Image exceeds 10 MB limit.")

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
            error="No math expression could be detected in the image. Try a clearer crop with dark text on a light background.",
        )

    solution = _run_with_timeout(
        ComputeRequest(
            latex=recognized_latex,
            action="auto",
            angleMode=angleMode,
            includeSteps=True,
        )
    )
    return OcrResponse(
        ok=True,
        recognizedLatex=recognized_latex,
        rawText=raw_text,
        ocrEngine=engine_used,
        elapsedMs=elapsed_ms,
        solution=solution,
    )
