from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Set, Tuple

import sympy as sp
from sympy.parsing.latex import parse_latex
from sympy.parsing.sympy_parser import (
    convert_xor,
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)


@dataclass
class ParsedInput:
    kind: str
    expr: Any = None
    variable: Optional[sp.Symbol] = None
    lower: Any = None
    upper: Any = None
    order: int = 1
    direction: str = "+-"
    point: Any = None
    matrix_op: Optional[str] = None
    equations: Optional[List[sp.Eq]] = None
    inequality: Any = None
    raw_cleaned: str = ""


def _extract_braced(s: str, start: int) -> Tuple[str, int]:
    """Extract content inside balanced {...} starting at s[start] == '{'."""
    if start >= len(s) or s[start] != "{":
        raise ValueError(f"Expected '{{' at index {start} in {s!r}")
    depth = 0
    i = start
    while i < len(s):
        ch = s[i]
        if ch == "{" and (i == 0 or s[i - 1] != "\\"):
            depth += 1
        elif ch == "}" and (i == 0 or s[i - 1] != "\\"):
            depth -= 1
            if depth == 0:
                return s[start + 1 : i], i + 1
        i += 1
    raise ValueError(f"Unclosed '{{' at index {start} in {s!r}")


def _extract_atom_or_braced(s: str, idx: int) -> Tuple[str, int]:
    """Extract either a {...} group, a \\command token, or a single character."""
    while idx < len(s) and s[idx].isspace():
        idx += 1
    if idx >= len(s):
        return "", idx
    if s[idx] == "{":
        return _extract_braced(s, idx)
    if s[idx] == "\\":
        m = re.match(r"\\[a-zA-Z]+", s[idx:])
        if m:
            return m.group(0), idx + len(m.group(0))
    return s[idx], idx + 1


def normalize_latex(latex: str) -> str:
    """Normalize MathLive & standard LaTeX quirks into clean canonical LaTeX."""
    s = latex.strip()
    if not s:
        return ""

    # Remove MathLive placeholders and cosmetic spacing commands
    s = re.sub(r"\\placeholder\{[^}]*\}", "", s)
    s = s.replace("\\displaystyle", "")
    s = s.replace("\\limits", "")
    s = s.replace("\\!", "")
    s = s.replace("\\,", " ")
    s = s.replace("\\;", " ")
    s = s.replace("\\:", " ")
    s = s.replace("\\quad", " ")
    s = s.replace("\\qquad", " ")
    s = re.sub(r"(?<!\\)\\ ", " ", s)

    # Normalize MathLive constants & unicode symbols
    s = s.replace("\\exponentialE", "e")
    s = s.replace("\\imaginaryI", "i")
    s = s.replace("\\differentialD", "d")
    s = s.replace("\\mathrm{d}", "d")
    s = s.replace("\\operatorname{d}", "d")
    s = s.replace("\\dfrac", "\\frac")
    s = s.replace("\\tfrac", "\\frac")
    s = s.replace("−", "-")
    s = s.replace("×", "\\cdot ")
    s = s.replace("÷", "/")
    s = s.replace("π", "\\pi ")
    s = s.replace("∞", "\\infty ")
    s = s.replace("≤", "\\le ")
    s = s.replace("≥", "\\ge ")
    s = s.replace("≠", "\\neq ")
    s = s.replace("→", "\\to ")
    s = s.replace("√", "\\sqrt")

    # Normalize \operatorname{fn} -> \fn for known functions
    known_ops = [
        "sin", "cos", "tan", "csc", "sec", "cot",
        "arcsin", "arccos", "arctan", "asin", "acos", "atan",
        "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
        "ln", "log", "exp", "det", "lim", "gcd", "lcm", "abs",
        "floor", "ceil", "mod", "rref", "eigen", "inv", "transpose",
        "nCr", "nPr", "Re", "Im", "mean", "median", "std", "var",
    ]
    for op in known_ops:
        s = re.sub(rf"\\operatorname\{{{op}\}}", rf"\\{op}", s)
        s = re.sub(rf"\\mathrm\{{{op}\}}", rf"\\{op}", s)

    # Convert \sin^{-1} etc. to \arcsin
    s = re.sub(r"\\sin\^\{-1\}|\\sin\^-1", r"\\arcsin", s)
    s = re.sub(r"\\cos\^\{-1\}|\\cos\^-1", r"\\arccos", s)
    s = re.sub(r"\\tan\^\{-1\}|\\tan\^-1", r"\\arctan", s)
    s = re.sub(r"\\sinh\^\{-1\}|\\sinh\^-1", r"\\asinh", s)
    s = re.sub(r"\\cosh\^\{-1\}|\\cosh\^-1", r"\\acosh", s)
    s = re.sub(r"\\tanh\^\{-1\}|\\tanh\^-1", r"\\atanh", s)

    # Convert \left| ... \right| to |...|
    s = s.replace("\\left|", "|").replace("\\right|", "|")
    # Convert \left( ... \right) cleanly for parser consistency
    s = s.replace("\\left(", "(").replace("\\right)", ")")
    s = s.replace("\\left[", "[").replace("\\right]", "]")
    s = s.replace("\\left\\{", "{").replace("\\right\\}", "}")
    s = s.replace("\\cdot", "*")
    s = s.replace("\\times", "*")

    # Percentage: 25\% -> (25/100)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*\\%", r"(\1/100)", s)

    # Degree sign: 30^{\circ} -> (30*\pi/180)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*\^\{?\\circ\}?", r"(\1*\\pi/180)", s)

    return re.sub(r"\s+", " ", s).strip()


def _substitute_constants_and_degrees(
    expr: sp.Expr,
    angle_mode: str = "rad",
    bound_vars: Optional[Set[str]] = None,
    parameters: Optional[Dict[str, float]] = None,
) -> sp.Expr:
    """Map Symbol('e') -> E, Symbol('i') -> I, Symbol('pi') -> pi, and handle degree mode."""
    bound = set(bound_vars or set())
    param_keys = set((parameters or {}).keys())

    subs_map: Dict[sp.Symbol, Any] = {}
    for sym in expr.free_symbols:
        name = sym.name
        if name == "e" and "e" not in bound and "e" not in param_keys:
            subs_map[sym] = sp.E
        elif name == "i" and "i" not in bound and "i" not in param_keys:
            subs_map[sym] = sp.I
        elif name in ("pi", "π"):
            subs_map[sym] = sp.pi
        elif name in ("infty", "oo", "∞"):
            subs_map[sym] = sp.oo

    if subs_map:
        expr = expr.subs(subs_map)

    # Normalize unevaluated 2-arg log(arg, E) produced by ANTLR parse_latex('\ln(...)') -> canonical log(arg)
    if expr.has(sp.log):
        expr = expr.replace(
            lambda n: isinstance(n, sp.log) and len(n.args) == 2 and n.args[1] == sp.E,
            lambda n: sp.log(n.args[0]),
        )

    if angle_mode == "deg":
        deg_factor = sp.pi / sp.Integer(180)
        trig_funcs = (sp.sin, sp.cos, sp.tan, sp.csc, sp.sec, sp.cot)
        inv_trig_funcs = (sp.asin, sp.acos, sp.atan, sp.acsc, sp.asec, sp.acot)
        # Wrap trig arguments in deg_factor
        for fn in trig_funcs:
            expr = expr.replace(
                lambda x, f=fn: isinstance(x, f),
                lambda x, f=fn: f(x.args[0] * deg_factor),
            )
        for fn in inv_trig_funcs:
            expr = expr.replace(
                lambda x, f=fn: isinstance(x, f),
                lambda x, f=fn: f(x.args[0]) * (sp.Integer(180) / sp.pi),
            )

    return expr


def _preprocess_special_functions(s: str) -> str:
    """Rewrite special LaTeX tokens before SymPy parse_latex."""
    # \abs{x} or |...| -> \operatorname{Abs}(...) handled via fallback or Abs
    s = re.sub(r"\\abs\(([^)]+)\)", r"|\1|", s)
    s = re.sub(r"\\abs\{([^}]+)\}", r"|\1|", s)
    # \exp(x) -> e^{x}
    s = re.sub(r"\\exp\(([^)]+)\)", r"e^{\1}", s)
    # \asinh, \acosh, \atanh handled in fallback if needed
    # \lfloor x \rfloor -> floor(x)
    s = re.sub(r"\\lfloor\s*(.*?)\s*\\rfloor", r"\\operatorname{floor}(\1)", s)
    s = re.sub(r"\\lceil\s*(.*?)\s*\\rceil", r"\\operatorname{ceil}(\1)", s)
    return s


def _latex_to_sympy_fallback(s: str, extra_locals: Optional[Dict[str, Any]] = None) -> sp.Expr:
    """Convert common LaTeX to SymPy Python syntax and parse with parse_expr."""
    t = s
    # Replace \frac{a}{b} iteratively from innermost
    while "\\frac" in t:
        idx = t.find("\\frac")
        try:
            num, next_i = _extract_atom_or_braced(t, idx + 5)
            den, end_i = _extract_atom_or_braced(t, next_i)
            t = t[:idx] + f"(({num})/({den}))" + t[end_i:]
        except ValueError:
            break

    # Replace \sqrt[n]{x} and \sqrt{x}
    while "\\sqrt" in t:
        idx = t.find("\\sqrt")
        rest = idx + 5
        root_n = None
        if rest < len(t) and t[rest] == "[":
            close_b = t.find("]", rest)
            if close_b != -1:
                root_n = t[rest + 1 : close_b]
                rest = close_b + 1
        try:
            arg, end_i = _extract_atom_or_braced(t, rest)
            if root_n:
                rep = f"(({arg})**(1/({root_n})))"
            else:
                rep = f"sqrt({arg})"
            t = t[:idx] + rep + t[end_i:]
        except ValueError:
            break

    # Unwrap \operatorname{name} -> name (e.g. floor, ceil, gcd, lcm)
    t = re.sub(r"\\operatorname\{([^}]+)\}", r"\1", t)

    # Replace \log_{base}(x)
    t = re.sub(r"\\log_\{([^}]+)\}\s*\(([^)]+)\)", r"log(\2, \1)", t)
    t = re.sub(r"\\log_([0-9a-zA-Z]+)\s*\(([^)]+)\)", r"log(\2, \1)", t)
    t = re.sub(r"\\log\b", "log10", t)
    t = re.sub(r"\\ln\b", "log", t)

    # Replace \nCr(n,r) and \nPr(n,r)
    t = re.sub(r"\\nCr\s*\(([^,]+),([^)]+)\)", r"binomial(\1, \2)", t)
    t = re.sub(r"\\nPr\s*\(([^,]+),([^)]+)\)", r"(factorial(\1)/factorial((\1)-(\2)))", t)
    t = re.sub(r"\\binom\{([^}]+)\}\{([^}]+)\}", r"binomial(\1, \2)", t)

    # Replace |expr| with Abs(expr)
    t = re.sub(r"\|([^|]+)\|", r"Abs(\1)", t)

    # Replace remaining backslash functions
    t = re.sub(r"\\(arcsin|arccos|arctan)", lambda m: "a" + m.group(1)[3:], t)
    t = re.sub(r"\\infty\b", "oo", t)
    t = re.sub(r"\\pi\b", "pi", t)
    t = re.sub(r"\\theta\b", "theta", t)
    t = re.sub(r"\\alpha\b", "alpha", t)
    t = re.sub(r"\\beta\b", "beta", t)
    t = re.sub(r"\\gamma\b", "gamma", t)
    t = re.sub(r"\\lambda\b", "lam", t)
    t = re.sub(r"\\omega\b", "omega", t)
    t = re.sub(r"\\phi\b", "phi", t)
    t = re.sub(r"\\sigma\b", "sigma", t)
    t = re.sub(r"\\([a-zA-Z]+)", r"\1", t)

    # Replace braces with parentheses and ^ with **
    t = t.replace("{", "(").replace("}", ")").replace("^", "**")

    # Handle factorials like 5! or (x+1)!
    t = re.sub(r"(\([^)]+\)|[0-9a-zA-Z_]+)!", r"factorial(\1)", t)

    local_dict = {
        "pi": sp.pi,
        "e": sp.E,
        "i": sp.I,
        "oo": sp.oo,
        "log10": lambda x: sp.log(x, 10),
        "log": sp.log,
        "ln": sp.log,
        "sqrt": sp.sqrt,
        "Abs": sp.Abs,
        "abs": sp.Abs,
        "floor": sp.floor,
        "ceil": sp.ceiling,
        "factorial": sp.factorial,
        "binomial": sp.binomial,
        "gcd": sp.gcd,
        "lcm": sp.lcm,
        "sin": sp.sin,
        "cos": sp.cos,
        "tan": sp.tan,
        "csc": sp.csc,
        "sec": sp.sec,
        "cot": sp.cot,
        "asin": sp.asin,
        "acos": sp.acos,
        "atan": sp.atan,
        "sinh": sp.sinh,
        "cosh": sp.cosh,
        "tanh": sp.tanh,
        "asinh": sp.asinh,
        "acosh": sp.acosh,
        "atanh": sp.atanh,
        "Re": sp.re,
        "Im": sp.im,
        "mod": sp.Mod,
        "mean": lambda *xs: sp.Add(*xs) / sp.Integer(len(xs)),
        "median": lambda *xs: (
            sorted(xs)[len(xs) // 2]
            if len(xs) % 2 == 1
            else (sorted(xs)[len(xs) // 2 - 1] + sorted(xs)[len(xs) // 2]) / sp.Integer(2)
        ),
        "var": lambda *xs: sp.Add(*[(x - sp.Add(*xs) / sp.Integer(len(xs))) ** 2 for x in xs]) / sp.Integer(len(xs)),
        "std": lambda *xs: sp.sqrt(
            sp.Add(*[(x - sp.Add(*xs) / sp.Integer(len(xs))) ** 2 for x in xs]) / sp.Integer(len(xs))
        ),
    }
    if extra_locals:
        local_dict.update(extra_locals)
    transforms = standard_transformations + (
        implicit_multiplication_application,
        convert_xor,
    )
    return parse_expr(t, local_dict=local_dict, transformations=transforms)


def parse_latex_expr(
    latex: str,
    angle_mode: str = "rad",
    bound_vars: Optional[Set[str]] = None,
    parameters: Optional[Dict[str, float]] = None,
) -> sp.Expr:
    """Parse a pure mathematical expression in LaTeX into a SymPy Expr."""
    s = _preprocess_special_functions(normalize_latex(latex))
    if not s:
        raise ValueError("Empty mathematical expression.")
    if re.search(r"[+\-*/]\s*$", s):
        raise ValueError("Incomplete expression: trailing operator.")

    # Use fallback directly for constructs that sympy's antlr parse_latex struggles with
    needs_fallback = any(
        tok in s
        for tok in [
            "\\nCr",
            "\\nPr",
            "\\binom",
            "\\asinh",
            "\\acosh",
            "\\atanh",
            "\\operatorname{floor}",
            "\\operatorname{ceil}",
            "\\gcd",
            "\\lcm",
            "\\mod",
            "\\Re",
            "\\Im",
            "\\log_",
            "\\infty",
            "\\mean",
            "\\median",
            "\\std",
            "\\var",
        ]
    )

    expr: Optional[sp.Expr] = None
    if not needs_fallback:
        try:
            # Make sure \log without base is base-10 while \ln is natural log
            antlr_s = re.sub(r"\\log(?![_\w])", r"\\log_{10}", s)
            expr = parse_latex(antlr_s)
            # ANTLR parses x(x^2 + 1) as Function('x')(x^2 + 1); convert variable letters to multiplication
            _var_like = {"x", "y", "z", "t", "u", "v", "w", "a", "b", "c", "k", "m", "n", "r", "p", "q"}
            if expr is not None and isinstance(expr, sp.Basic):
                expr = expr.replace(
                    lambda n: isinstance(n, sp.Function)
                    and type(n).__name__ in _var_like
                    and len(n.args) == 1,
                    lambda n: sp.Symbol(type(n).__name__) * n.args[0],
                )
        except Exception:
            expr = None

    if expr is None:
        expr = _latex_to_sympy_fallback(s)

    expr = _substitute_constants_and_degrees(
        expr, angle_mode=angle_mode, bound_vars=bound_vars, parameters=parameters
    )

    # Flatten unevaluated ANTLR nested Add/Mul/log nodes so sp.integrate never silently drops terms
    try:
        if isinstance(expr, sp.Basic) and not expr.has(sp.Integral, sp.Derivative, sp.Sum, sp.Product, sp.Limit):
            expr = expr.doit()
    except Exception:
        pass

    return expr


def _parse_matrix_block(s: str, angle_mode: str, parameters: Dict[str, float]) -> sp.Matrix:
    """Parse a single \\begin{pmatrix|bmatrix} ... \\end{...} block."""
    m = re.search(
        r"\\begin\{[pbvV]?matrix\}(.*?)\\end\{[pbvV]?matrix\}",
        s,
        flags=re.DOTALL,
    )
    if not m:
        raise ValueError("Could not locate matrix block.")
    body = m.group(1).strip()
    rows = [r.strip() for r in re.split(r"\\\\", body) if r.strip()]
    parsed_rows = []
    for row in rows:
        cols = [c.strip() for c in row.split("&")]
        parsed_rows.append(
            [parse_latex_expr(c, angle_mode=angle_mode, parameters=parameters) for c in cols]
        )
    return sp.Matrix(parsed_rows)


def _parse_matrix_expression(
    s: str, angle_mode: str, parameters: Dict[str, float]
) -> ParsedInput:
    """Handle single-matrix ops (det, inv, transpose, rref, eigen) and binary matrix arithmetic."""
    # Check prefix ops like \det(...), \rref(...), \eigen(...)
    op_match = re.match(r"^\\?(det|rref|eigen|inv|transpose)\b(.*)$", s.strip(), flags=re.IGNORECASE)
    if op_match:
        op_name = op_match.group(1).lower()
        mat = _parse_matrix_block(op_match.group(2), angle_mode, parameters)
        op_map = {
            "det": "det",
            "rref": "rref",
            "eigen": "eigenvals",
            "inv": "inverse",
            "transpose": "transpose",
        }
        return ParsedInput(kind="matrix", expr=mat, matrix_op=op_map[op_name], raw_cleaned=s)

    # Find all matrix blocks and substitute them with placeholder symbols M0, M1, ...
    blocks = list(
        re.finditer(r"\\begin\{[pbvV]?matrix\}.*?\\end\{[pbvV]?matrix\}", s, flags=re.DOTALL)
    )
    if len(blocks) == 1:
        mat = _parse_matrix_block(blocks[0].group(0), angle_mode, parameters)
        suffix = s[blocks[0].end() :].strip()
        prefix = s[: blocks[0].start()].strip()
        if re.match(r"^\^\{?-1\}?$", suffix):
            return ParsedInput(kind="matrix", expr=mat, matrix_op="inverse", raw_cleaned=s)
        if re.match(r"^\^\{?[Tt]\}?$", suffix):
            return ParsedInput(kind="matrix", expr=mat, matrix_op="transpose", raw_cleaned=s)
        if re.match(r"^\^\{?(\d+)\}?$", suffix):
            power = int(re.findall(r"\d+", suffix)[0])
            return ParsedInput(kind="matrix", expr=mat**power, matrix_op="evaluate", raw_cleaned=s)
        if prefix:
            clean_pref = re.sub(r"(?:\\cdot|\\times|\*)\s*$", "", prefix).strip()
            if clean_pref == "-":
                scalar = sp.Integer(-1)
            elif clean_pref == "+":
                scalar = sp.Integer(1)
            else:
                scalar = parse_latex_expr(clean_pref, angle_mode=angle_mode, parameters=parameters)
            return ParsedInput(kind="matrix", expr=scalar * mat, matrix_op="evaluate", raw_cleaned=s)
        return ParsedInput(kind="matrix", expr=mat, matrix_op="evaluate", raw_cleaned=s)

    # Multiple matrices: combine with +, -, *
    matrices: Dict[str, sp.Matrix] = {}
    expr_str = ""
    last = 0
    for idx, bm in enumerate(blocks):
        key = f"M{idx}"
        matrices[key] = _parse_matrix_block(bm.group(0), angle_mode, parameters)
        expr_str += s[last : bm.start()] + key
        last = bm.end()
    expr_str += s[last:]
    expr_str = (
        expr_str.replace("^T", ".T")
        .replace("^{T}", ".T")
        .replace("^{-1}", ".inv()")
        .replace("^-1", ".inv()")
        .replace("\\cdot", "*")
        .replace("\\times", "*")
    )
    # Insert multiplication between adjacent matrix symbols like M0M1 or M0 M1, or scalar * M0
    expr_str = re.sub(r"(M\d+)\s*(M\d+)", r"\1 * \2", expr_str)
    expr_str = re.sub(r"(\d|\))\s*(M\d+)", r"\1 * \2", expr_str)
    result = eval(expr_str, {"__builtins__": {}}, matrices)  # noqa: S307
    return ParsedInput(kind="matrix", expr=result, matrix_op="evaluate", raw_cleaned=s)


def parse_input(
    latex: str,
    angle_mode: str = "rad",
    parameters: Optional[Dict[str, float]] = None,
) -> ParsedInput:
    """Top-level parser classifying and parsing any supported MathLive LaTeX input."""
    params = parameters or {}
    s = normalize_latex(latex)
    if not s:
        raise ValueError("Please enter a mathematical expression.")

    # 1. Matrices
    if "\\begin{" in s and "matrix}" in s:
        return _parse_matrix_expression(s, angle_mode, params)

    # 2. Integrals: \int_{a}^{b} f(x) dx  OR  \int f(x) dx
    if s.startswith("\\int"):
        idx = 4
        lower_str: Optional[str] = None
        upper_str: Optional[str] = None
        while idx < len(s):
            while idx < len(s) and s[idx].isspace():
                idx += 1
            if idx < len(s) and s[idx] == "_":
                lower_str, idx = _extract_atom_or_braced(s, idx + 1)
            elif idx < len(s) and s[idx] == "^":
                upper_str, idx = _extract_atom_or_braced(s, idx + 1)
            else:
                break
        body = s[idx:].strip()
        # Extract differential variable dx / dt / d\theta
        diff_match = re.search(r"\bd\s*([a-zA-Z]|\\[a-zA-Z]+)\s*$", body)
        if diff_match:
            raw_var = diff_match.group(1).lstrip("\\")
            body = body[: diff_match.start()].strip()
        else:
            raw_var = "x"
        var_sym = sp.Symbol(raw_var)
        integrand = parse_latex_expr(body or "1", angle_mode=angle_mode, bound_vars={raw_var}, parameters=params)
        if lower_str is not None and upper_str is not None:
            lower_expr = parse_latex_expr(lower_str, angle_mode=angle_mode, parameters=params)
            upper_expr = parse_latex_expr(upper_str, angle_mode=angle_mode, parameters=params)
            return ParsedInput(
                kind="definite_integral",
                expr=integrand,
                variable=var_sym,
                lower=lower_expr,
                upper=upper_expr,
                raw_cleaned=s,
            )
        return ParsedInput(
            kind="indefinite_integral",
            expr=integrand,
            variable=var_sym,
            raw_cleaned=s,
        )

    # 3. Derivatives: \frac{d}{dx}(...) or \frac{d^2}{dx^2}(...) or \frac{\partial}{\partial x}(...)
    deriv_match = re.match(
        r"^\\frac\{(?:d|\\partial)(?:\^\{?(\d+)\}?)?\}\{(?:d|\\partial)\s*([a-zA-Z])(?:\^\{?\d+\}?)?\}\s*(.+)$",
        s,
    )
    if deriv_match:
        order = int(deriv_match.group(1) or "1")
        var_name = deriv_match.group(2)
        body = deriv_match.group(3).strip()
        if body.startswith("(") and body.endswith(")"):
            # Strip outer balanced parens only if they match each other
            depth = 0
            balanced = True
            for i, ch in enumerate(body):
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                    if depth == 0 and i < len(body) - 1:
                        balanced = False
                        break
            if balanced:
                body = body[1:-1].strip()
        expr = parse_latex_expr(body, angle_mode=angle_mode, bound_vars={var_name}, parameters=params)
        return ParsedInput(
            kind="derivative",
            expr=expr,
            variable=sp.Symbol(var_name),
            order=order,
            raw_cleaned=s,
        )

    # 4. Limits: \lim_{x \to a} f(x)
    if s.startswith("\\lim"):
        idx = 4
        while idx < len(s) and s[idx].isspace():
            idx += 1
        if idx < len(s) and s[idx] == "_":
            sub, idx = _extract_atom_or_braced(s, idx + 1)
            body = s[idx:].strip()
            arrow_match = re.split(r"\\to|\\rightarrow|->", sub, maxsplit=1)
            if len(arrow_match) == 2:
                var_name = arrow_match[0].strip().lstrip("\\") or "x"
                pt_raw = arrow_match[1].strip()
                direction = "+-"
                if pt_raw.endswith("^{+}") or pt_raw.endswith("^+") or pt_raw.endswith("+"):
                    if not pt_raw in ("+", "\\infty", "+\\infty"):
                        direction = "+"
                        pt_raw = re.sub(r"\^?\{?\+\}?$", "", pt_raw).strip()
                elif pt_raw.endswith("^{-}") or pt_raw.endswith("^-"):
                    direction = "-"
                    pt_raw = re.sub(r"\^?\{?-\}?$", "", pt_raw).strip()
                pt_expr = parse_latex_expr(pt_raw, angle_mode=angle_mode, parameters=params)
                body_expr = parse_latex_expr(body, angle_mode=angle_mode, bound_vars={var_name}, parameters=params)
                return ParsedInput(
                    kind="limit",
                    expr=body_expr,
                    variable=sp.Symbol(var_name),
                    point=pt_expr,
                    direction=direction,
                    raw_cleaned=s,
                )

    # 5. Summation or Product: \sum_{k=1}^{n} expr  OR  \prod_{k=1}^{n} expr
    if s.startswith("\\sum") or s.startswith("\\prod"):
        is_sum = s.startswith("\\sum")
        idx = 4 if is_sum else 5
        lower_str = None
        upper_str = None
        while idx < len(s):
            while idx < len(s) and s[idx].isspace():
                idx += 1
            if idx < len(s) and s[idx] == "_":
                lower_str, idx = _extract_atom_or_braced(s, idx + 1)
            elif idx < len(s) and s[idx] == "^":
                upper_str, idx = _extract_atom_or_braced(s, idx + 1)
            else:
                break
        body = s[idx:].strip()
        if lower_str and "=" in lower_str and upper_str is not None:
            v_str, low_s = lower_str.split("=", 1)
            var_name = v_str.strip()
            var_sym = sp.Symbol(var_name)
            low_expr = parse_latex_expr(low_s, angle_mode=angle_mode, parameters=params)
            up_expr = parse_latex_expr(upper_str, angle_mode=angle_mode, parameters=params)
            body_expr = parse_latex_expr(body, angle_mode=angle_mode, bound_vars={var_name}, parameters=params)
            return ParsedInput(
                kind="summation" if is_sum else "product",
                expr=body_expr,
                variable=var_sym,
                lower=low_expr,
                upper=up_expr,
                raw_cleaned=s,
            )

    # 6. ODE detection: contains y', y'', or \frac{dy}{dx}
    if re.search(r"y''|y'|\\frac\{d\^?2?y\}\{dx\^?2?\}", s) and "=" in s:
        lhs_s, rhs_s = s.split("=", 1)
        x = sp.Symbol("x")
        y = sp.Function("y")(x)

        def to_ode_side(side: str) -> sp.Expr:
            t = side
            t = re.sub(r"\\frac\{d\^\{?2\}?y\}\{dx\^\{?2\}?\}", "YPP", t)
            t = re.sub(r"\\frac\{dy\}\{dx\}", "YP", t)
            t = t.replace("y''", "YPP").replace("y'", "YP")
            return _latex_to_sympy_fallback(
                t,
                extra_locals={
                    "YPP": sp.Derivative(y, x, 2),
                    "YP": sp.Derivative(y, x),
                    "y": y,
                    "x": x,
                },
            )

        ode_eq = sp.Eq(to_ode_side(lhs_s), to_ode_side(rhs_s))
        return ParsedInput(kind="ode", expr=ode_eq, variable=x, raw_cleaned=s)

    # 7. System of equations separated by semicolon ';'
    if ";" in s and "=" in s:
        parts = [p.strip() for p in s.split(";") if p.strip()]
        eqs = []
        for p in parts:
            if "=" in p:
                lhs_s, rhs_s = p.split("=", 1)
                eqs.append(
                    sp.Eq(
                        parse_latex_expr(lhs_s, angle_mode=angle_mode, parameters=params),
                        parse_latex_expr(rhs_s, angle_mode=angle_mode, parameters=params),
                    )
                )
        if len(eqs) >= 2:
            return ParsedInput(kind="system", equations=eqs, raw_cleaned=s)

    # 8. Inequalities
    for op_tok, rel_cls in [
        ("\\le", sp.Le),
        ("\\ge", sp.Ge),
        ("<=", sp.Le),
        (">=", sp.Ge),
        ("<", sp.Lt),
        (">", sp.Gt),
    ]:
        if op_tok in s:
            lhs_s, rhs_s = s.split(op_tok, 1)
            lhs_e = parse_latex_expr(lhs_s, angle_mode=angle_mode, parameters=params)
            rhs_e = parse_latex_expr(rhs_s, angle_mode=angle_mode, parameters=params)
            return ParsedInput(kind="inequality", inequality=rel_cls(lhs_e, rhs_e), expr=rel_cls(lhs_e, rhs_e), raw_cleaned=s)

    # 9. Equation or function definition (e.g. f(x) = x^2 - 4, y = sin(x), x^2 - 5x + 6 = 0)
    if "=" in s:
        lhs_s, rhs_s = s.split("=", 1)
        fn_def = re.match(r"^([a-zA-Z])\s*\(\s*([a-zA-Z])\s*\)$", lhs_s.strip())
        if fn_def:
            var_name = fn_def.group(2)
            rhs_e = parse_latex_expr(rhs_s, angle_mode=angle_mode, bound_vars={var_name}, parameters=params)
            return ParsedInput(
                kind="function_def",
                expr=rhs_e,
                variable=sp.Symbol(var_name),
                raw_cleaned=s,
            )
        lhs_e = parse_latex_expr(lhs_s, angle_mode=angle_mode, parameters=params)
        rhs_e = parse_latex_expr(rhs_s, angle_mode=angle_mode, parameters=params)
        return ParsedInput(kind="equation", expr=sp.Eq(lhs_e, rhs_e), raw_cleaned=s)

    # 10. General symbolic or numeric expression
    expr = parse_latex_expr(s, angle_mode=angle_mode, parameters=params)
    return ParsedInput(kind="expression", expr=expr, raw_cleaned=s)
