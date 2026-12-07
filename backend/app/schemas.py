from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


ActionType = Literal[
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
]


class ComputeRequest(BaseModel):
    latex: str = Field(..., description="MathLive or standard LaTeX input string")
    action: ActionType = Field("auto", description="Requested symbolic/numeric operation")
    variable: Optional[str] = Field(None, description="Target variable, e.g. 'x'")
    angleMode: Literal["rad", "deg"] = Field("rad", description="Angle mode for trig functions")
    parameters: Dict[str, float] = Field(default_factory=dict, description="Active slider parameter values")
    includeSteps: bool = Field(True, description="Whether to generate Photomath-style step-by-step solutions")


class SolutionStep(BaseModel):
    title: str
    rule: str
    latex: str
    detail: Optional[str] = None


class GraphHint(BaseModel):
    type: Literal["shaded_integral", "curve", "point", "tangent"]
    fnLatex: Optional[str] = None
    lower: Optional[float] = None
    upper: Optional[float] = None
    x: Optional[float] = None
    y: Optional[float] = None
    label: Optional[str] = None


class ComputeResponse(BaseModel):
    ok: bool = True
    kind: str = "expression"
    inputLatex: str = ""
    exactLatex: str = ""
    decimalLatex: Optional[str] = None
    numericValue: Optional[float] = None
    isApproximate: bool = False
    actions: List[str] = Field(default_factory=list)
    steps: List[SolutionStep] = Field(default_factory=list)
    graphHints: List[GraphHint] = Field(default_factory=list)
    error: Optional[str] = None
    engine: str = "sympy"


class OcrResponse(BaseModel):
    ok: bool = True
    recognizedLatex: str = ""
    rawText: Optional[str] = None
    detectedInstruction: Optional[str] = None
    detectedAction: str = "auto"
    problemSummary: Optional[str] = None
    ocrEngine: str = "rapid_latex_ocr"
    elapsedMs: int = 0
    solution: Optional[ComputeResponse] = None
    error: Optional[str] = None
