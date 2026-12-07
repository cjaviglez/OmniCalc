# OmniCalc — Universal Math Calculator, Step-by-Step Solver & Graphing Studio

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/cjaviglez/OmniCalc)

**OmniCalc** combines the natural math input and step-by-step solving of **Photomath**, the 60 FPS interactive 2D graphing and animated sliders of **Desmos**, and the symbolic computer algebra power of **Python / SymPy** in one unified studio.

---

## Features

- **Universal Symbolic & Numerical Engine**
  - Arithmetic, exact rational fractions (`S⇔D` Exact / Decimal toggle), complex numbers, percentages, factorials, `nCr`/`nPr`, deg/rad trigonometry.
  - Algebra: equation solving, systems of equations, inequalities, factoring, expansion, simplification, partial fractions.
  - Calculus: indefinite & definite integrals (with shaded area on the graph + numerical quadrature fallback), 1st/2nd/partial derivatives, limits (including one-sided, `∞`, and L'Hôpital's rule), summations, products, Taylor/Maclaurin series, and ODEs (`y'' + y = 0`).
  - Linear Algebra: 2×2 / 3×3 / N×M matrices, determinants, inverses, transposes, RREF, and eigenvalues.
- **Dual Input (Physical Keyboard + Custom On-Screen Math Keypad)**
  - WYSIWYG natural math input powered by **MathLive** (`int`, `dint`, `ddx`, `lim`, `sum`, `sqrt`, `pi`, `<=`, `>=`, raw LaTeX toggle).
  - Collapsible 5-tab interactive math keyboard (`123`, `f(x)`, `∫ dx`, `[M]`, `ABC`) with undo/redo and cursor navigation (`Alt+K`).
- **Photomath-Style Step-by-Step Solutions & Photo Math Scanner**
  - Expandable rule-by-rule solution cards rendered in **KaTeX**.
  - **Scan Photo** modal supporting drag-and-drop upload, clipboard paste (`Ctrl+V`), webcam capture, and built-in sample math photos — converts equation images into editable LaTeX and immediately solves step-by-step (uses `RapidLaTeXOCR` + `Tesseract` locally, and automatic browser-side `tesseract.js` OCR on Vercel serverless).
- **Desmos-Style 2D Graphing Canvas**
  - Adaptive grid & axes (including `π` radian ticks), smooth pan & cursor-anchored zoom, and Wrench Graph Settings popover.
  - Explicit curves (with asymptote handling), implicit conics (Marching Squares), shaded inequalities, polar & parametric curves, points, and shaded definite integrals.
  - Clickable **Points of Interest** (roots, y-intercepts, local extrema, curve intersections), drag-to-trace coordinates, and animated parameter sliders.
  - Daylight Paper & Slate Dark themes.

---

## Architecture

- `frontend/` — Vite + React + TypeScript + Vanilla CSS (`MathLive`, `KaTeX`, `@cortex-js/compute-engine`, `tesseract.js`)
- `backend/` — Python 3.12 + FastAPI + SymPy CAS + Step-by-Step Rule Engine + Dual-Engine Photo OCR
- `vercel.json` — Vercel Multi-Service configuration deploying `frontend/` (Vite) and `backend/` (FastAPI SymPy CAS via `app.main:app`) in one unified project

---

## Local Development

```bash
# 1. Install backend dependencies (including optional local Vision OCR + pytest)
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements-local-ocr.txt

# 2. Install frontend dependencies
cd ../frontend
npm install

# 3. Run both servers together
cd ..
./dev.sh
```

Open `http://localhost:5173` (Vite proxies `/api/*` to the FastAPI backend on port `8000`).

## Tests

```bash
# Backend SymPy CAS, Step-by-Step, Photo OCR & Security tests
cd backend && PYTHONPATH=. .venv/bin/pytest -v

# Frontend Math Compiler, OCR Preprocessor & Desmos POI tests
cd frontend && npm test && npm run build
```

---

## Vercel Environment Variables (Security & AI Vision OCR)

Configure these in **Vercel Dashboard → Project → Settings → Environment Variables** (then redeploy):

| Variable | Required | Description |
| :--- | :--- | :--- |
| `OMNICALC_ACCESS_CODES` | Recommended | Comma-separated invite passcodes (e.g. `my-secret-pass,friend-code-1`). When set, OmniCalc locks behind a private invite screen and blocks all unauthenticated `/api/*` requests with `401`. Remove a code anytime to revoke access. |
| `OMNICALC_ALLOWED_EMAILS` | Optional | Comma-separated email allowlist (e.g. `you@gmail.com,friend@gmail.com`). When set, users must enter both an approved email and a valid access code. |
| `OMNICALC_ADMIN_SECRET` | Optional | Custom random string used to HMAC-sign `HttpOnly` session cookies (auto-derived if omitted). |
| `GEMINI_API_KEY` | Recommended | Free Google AI Studio key (`https://aistudio.google.com/apikey`) enabling Photomath-grade 2D AI Vision OCR for integrals, radicals, stacked fractions, and handwritten math on Vercel. |

