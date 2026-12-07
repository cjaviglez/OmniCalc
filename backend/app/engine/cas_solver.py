from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple
import sympy as sp

from app.engine.latex_parser import parse_input
from app.engine.step_generator import (
    steps_for_derivative,
    steps_for_equation,
    steps_for_integral,
    steps_for_limit,
    steps_for_matrix,
)
from app.schemas import ComputeRequest, ComputeResponse, GraphHint, SolutionStep


def _pick_variable(expr: sp.Basic, requested: Optional[str] = None) -> sp.Symbol:
    if requested:
        return sp.Symbol(requested)
    free = sorted(expr.free_symbols, key=lambda s: (s.name != "x", s.name != "t", s.name != "y", s.name))
    return free[0] if free else sp.Symbol("x")


def _safe_float(expr: sp.Basic) -> Optional[float]:
    try:
        if expr.has(sp.oo, -sp.oo, sp.zoo, sp.nan):
            return None
        val = complex(expr.evalf(15))
        if abs(val.imag) < 1e-12:
            f = float(val.real)
            if abs(f) < 1e300:
                return f
    except Exception:
        return None
    return None


def _clean_logs(expr: sp.Basic) -> sp.Basic:
    """Turn log(4194304) into 22*log(2) while keeping ln(6) and ln(6x) clean and textbook-readable."""
    if not isinstance(expr, sp.Basic) or not expr.has(sp.log):
        return expr

    # Recombine split c*log(x) + k*c*log(m) -> c*log((m**k)*x) inside Add expressions
    def _recombine_log_pair(node: sp.Expr) -> sp.Expr:
        if not isinstance(node, sp.Add):
            return node
        terms = list(node.args)
        used = [False] * len(terms)
        out: list[sp.Expr] = []
        for i, ti in enumerate(terms):
            if used[i]:
                continue
            coeff_i, log_i = ti.as_independent(sp.log, as_Add=False)
            if isinstance(log_i, sp.log):
                merged = False
                for j in range(i + 1, len(terms)):
                    if used[j]:
                        continue
                    coeff_j, log_j = terms[j].as_independent(sp.log, as_Add=False)
                    if not isinstance(log_j, sp.log):
                        continue
                    a1, a2 = log_i.args[0], log_j.args[0]
                    if a1.is_number == a2.is_number:
                        continue
                    if a1.is_number:
                        num_arg, coeff_num = a1, coeff_i
                        sym_arg, coeff_sym = a2, coeff_j
                    else:
                        num_arg, coeff_num = a2, coeff_j
                        sym_arg, coeff_sym = a1, coeff_i
                    if coeff_sym == 0:
                        continue
                    ratio = sp.simplify(coeff_num / coeff_sym)
                    if isinstance(ratio, sp.Integer) and 1 <= int(ratio) <= 6:
                        used[i] = True
                        used[j] = True
                        combined_arg = (num_arg ** int(ratio)) * sym_arg
                        out.append(coeff_sym * sp.log(combined_arg, evaluate=False))
                        merged = True
                        break
                if merged:
                    continue
            used[i] = True
            out.append(ti)
        return sp.Add(*out)

    expr = expr.replace(lambda n: isinstance(n, sp.Add), _recombine_log_pair)

    def _expand_int_log(node: sp.log) -> sp.Expr:
        arg = node.args[0]
        if isinstance(arg, sp.Integer) and arg > 1 and int(arg) < 10**12:
            factors = sp.factorint(int(arg))
            # Only expand when there is a power >= 2 (e.g. log(4194304) -> 22*log(2), log(8) -> 3*log(2))
            if any(exp >= 2 for exp in factors.values()) and len(factors) <= 3:
                return sp.Add(*[sp.Integer(exp) * sp.log(sp.Integer(p)) for p, exp in sorted(factors.items())])
        return node

    return expr.replace(lambda n: isinstance(n, sp.log), _expand_int_log)


def _tex(expr: sp.Basic) -> str:
    return sp.latex(_clean_logs(expr), ln_notation=True, inv_trig_style="full")


def _polish_antideriv(antideriv: sp.Expr) -> sp.Expr:
    """Keep antiderivatives in clean textbook form (tan instead of sin/cos, no double-negatives, intact logs)."""
    cand = antideriv
    if cand.has(sp.sin) and cand.has(sp.cos) and not cand.has(sp.log):
        try:
            trig_clean = sp.trigsimp(cand)
            if trig_clean.has(sp.tan) or trig_clean.has(sp.sec) or trig_clean.has(sp.cot):
                cand = trig_clean
        except Exception:
            pass
    if not cand.has(sp.log) and isinstance(cand, sp.Add):
        try:
            factored = sp.factor(cand)
            # Only adopt factored form if it extracts a symbolic factor (e.g. e^{3x}, x, cos(x)),
            # not if it merely merges mixed terms like x^3/3 + sin(x) -> (x^3 + 3*sin(x))/3
            if isinstance(factored, sp.Mul):
                has_sym_factor = any(not a.is_number and not isinstance(a, sp.Add) for a in factored.args)
                if has_sym_factor:
                    # Clean leading double-negative like -((-sin(x) + cos(x))*exp(x))/2 -> (sin(x) - cos(x))*exp(x)/2
                    if any(a.is_number and a < 0 for a in factored.args):
                        add_args = [a for a in factored.args if isinstance(a, sp.Add)]
                        if len(add_args) == 1:
                            neg_add = sp.expand(-add_args[0])
                            if not str(neg_add).startswith("-"):
                                other = sp.Mul(*[(-a if (a.is_number and a < 0) else a) for a in factored.args if a is not add_args[0]])
                                factored = other * neg_add
                    cand = factored
        except Exception:
            pass
    return cand


def _format_decimal(expr: sp.Basic) -> Tuple[Optional[str], Optional[float]]:
    if isinstance(expr, sp.MatrixBase):
        return None, None
    try:
        if expr.free_symbols:
            return None, None
        num = sp.N(expr, 10)
        f = _safe_float(num)
        if f is not None:
            # Clean formatting without ugly trailing zeros
            s = f"{f:.10g}"
            return s, f
        # Complex number decimal
        c = complex(expr.evalf(10))
        re_s = f"{c.real:.8g}"
        im_abs = abs(c.imag)
        im_s = f"{im_abs:.8g}"
        sign = "+" if c.imag >= 0 else "-"
        if abs(c.real) < 1e-12:
            return f"{'' if c.imag >= 0 else '-'}{im_s}i", None
        return f"{re_s} {sign} {im_s}i", None
    except Exception:
        return None, None


def _apply_parameters(expr: Any, parameters: Dict[str, float], exclude: Optional[set] = None) -> Any:
    if not parameters or not isinstance(expr, sp.Basic):
        return expr
    excl = exclude or set()
    subs = {}
    for sym in expr.free_symbols:
        if sym.name in parameters and sym.name not in excl:
            subs[sym] = sp.nsimplify(parameters[sym.name], rational=False)
    return expr.subs(subs) if subs else expr


def solve_request(req: ComputeRequest) -> ComputeResponse:
    """Main entry point for solving, simplifying, differentiating, integrating, and step generation."""
    try:
        parsed = parse_input(req.latex, angle_mode=req.angleMode, parameters=req.parameters)
    except Exception as exc:
        return ComputeResponse(
            ok=False,
            inputLatex=req.latex,
            error=f"Could not parse expression: {exc}",
        )

    action = req.action
    kind = parsed.kind
    steps: List[SolutionStep] = []
    graph_hints: List[GraphHint] = []

    try:
        # ------------------------------------------------------------------
        # 1. MATRIX OPERATIONS
        # ------------------------------------------------------------------
        if kind == "matrix":
            mat: sp.Matrix = parsed.expr
            op = action if action in ("det", "inverse", "transpose", "rref", "eigenvals") else (parsed.matrix_op or "evaluate")
            actions = ["det", "inverse", "transpose", "rref", "eigenvals"]
            if op == "det":
                if mat.rows != mat.cols:
                    raise ValueError("Determinant requires a square matrix.")
                res = sp.simplify(mat.det())
                dec, num = _format_decimal(res)
                if req.includeSteps:
                    steps = steps_for_matrix(mat, "det", res)
                return ComputeResponse(
                    ok=True,
                    kind="matrix_det",
                    inputLatex=req.latex,
                    exactLatex=sp.latex(res),
                    decimalLatex=dec,
                    numericValue=num,
                    actions=actions,
                    steps=steps,
                )
            if op == "inverse":
                if mat.rows != mat.cols:
                    raise ValueError("Matrix inverse requires a square matrix.")
                if mat.det() == 0:
                    raise ValueError("Matrix is singular (determinant is 0) and has no inverse.")
                res = mat.inv()
                if req.includeSteps:
                    steps = steps_for_matrix(mat, "inverse", res)
                return ComputeResponse(
                    ok=True,
                    kind="matrix_inverse",
                    inputLatex=req.latex,
                    exactLatex=sp.latex(res),
                    actions=actions,
                    steps=steps,
                )
            if op == "transpose":
                res = mat.T
                if req.includeSteps:
                    steps = steps_for_matrix(mat, "transpose", res)
                return ComputeResponse(
                    ok=True,
                    kind="matrix_transpose",
                    inputLatex=req.latex,
                    exactLatex=sp.latex(res),
                    actions=actions,
                    steps=steps,
                )
            if op == "rref":
                rref_mat, pivots = mat.rref()
                if req.includeSteps:
                    steps = steps_for_matrix(mat, "rref", (rref_mat, pivots))
                return ComputeResponse(
                    ok=True,
                    kind="matrix_rref",
                    inputLatex=req.latex,
                    exactLatex=sp.latex(rref_mat),
                    actions=actions,
                    steps=steps,
                )
            if op == "eigenvals":
                if mat.rows != mat.cols:
                    raise ValueError("Eigenvalues require a square matrix.")
                eigs = mat.eigenvals()
                eig_tex = ",\\quad ".join(
                    f"\\lambda = {sp.latex(v)}" + (f"\\;(\\text{{mult. }}{m})" if m > 1 else "")
                    for v, m in eigs.items()
                )
                if req.includeSteps:
                    steps = steps_for_matrix(mat, "eigenvals", eigs)
                return ComputeResponse(
                    ok=True,
                    kind="matrix_eigenvals",
                    inputLatex=req.latex,
                    exactLatex=eig_tex,
                    actions=actions,
                    steps=steps,
                )
            # Default: evaluated matrix
            if req.includeSteps:
                steps = steps_for_matrix(mat, "evaluate", mat)
            return ComputeResponse(
                ok=True,
                kind="matrix",
                inputLatex=req.latex,
                exactLatex=sp.latex(mat),
                actions=actions,
                steps=steps,
            )

        # ------------------------------------------------------------------
        # 2. DEFINITE INTEGRAL
        # ------------------------------------------------------------------
        if kind == "definite_integral":
            var = parsed.variable or sp.Symbol("x")
            integrand = _apply_parameters(parsed.expr, req.parameters, exclude={var.name})
            lower = _apply_parameters(parsed.lower, req.parameters)
            upper = _apply_parameters(parsed.upper, req.parameters)

            antideriv = sp.integrate(integrand, var)
            exact_val = sp.integrate(integrand, (var, lower, upper))
            is_approx = False

            if isinstance(exact_val, sp.Integral):
                # Fallback to high-precision numerical quadrature
                exact_val = sp.N(exact_val, 10)
                is_approx = True
            else:
                exact_val = sp.simplify(exact_val)

            dec, num = _format_decimal(exact_val)
            if req.includeSteps:
                steps = steps_for_integral(integrand, var, antideriv, lower=lower, upper=upper, final_val=exact_val)

            low_f = _safe_float(lower)
            up_f = _safe_float(upper)
            if low_f is not None and up_f is not None and not (integrand.free_symbols - {var}):
                graph_hints.append(
                    GraphHint(
                        type="shaded_integral",
                        fnLatex=sp.latex(integrand.subs(var, sp.Symbol("x"))),
                        lower=low_f,
                        upper=up_f,
                        label=f"Area = {dec or sp.latex(exact_val)}",
                    )
                )

            return ComputeResponse(
                ok=True,
                kind="definite_integral",
                inputLatex=req.latex,
                exactLatex=_tex(exact_val),
                decimalLatex=dec,
                numericValue=num,
                isApproximate=is_approx,
                actions=["evaluate"],
                steps=steps,
                graphHints=graph_hints,
            )

        # ------------------------------------------------------------------
        # 3. INDEFINITE INTEGRAL
        # ------------------------------------------------------------------
        if kind == "indefinite_integral":
            var = parsed.variable or sp.Symbol("x")
            integrand = _apply_parameters(parsed.expr, req.parameters, exclude={var.name})
            antideriv = sp.integrate(integrand, var)
            if isinstance(antideriv, sp.Basic) and antideriv.has(sp.RootSum):
                try:
                    from sympy.integrals.manualintegrate import manualintegrate

                    alt = manualintegrate(integrand, var)
                    if not isinstance(alt, sp.Integral) and not alt.has(sp.RootSum):
                        antideriv = alt
                except Exception:
                    pass
            if isinstance(antideriv, sp.Integral):
                exact_tex = _tex(antideriv)
            else:
                cand = _polish_antideriv(antideriv)
                exact_tex = f"{_tex(cand)} + C"
            if req.includeSteps:
                steps = steps_for_integral(integrand, var, antideriv if antideriv.has(sp.log) else _polish_antideriv(antideriv))
            return ComputeResponse(
                ok=True,
                kind="indefinite_integral",
                inputLatex=req.latex,
                exactLatex=exact_tex,
                actions=["differentiate", "simplify"],
                steps=steps,
            )

        # ------------------------------------------------------------------
        # 4. DERIVATIVE
        # ------------------------------------------------------------------
        if kind == "derivative":
            var = parsed.variable or sp.Symbol("x")
            expr = _apply_parameters(parsed.expr, req.parameters, exclude={var.name})
            result, steps_list = steps_for_derivative(expr, var, order=parsed.order)
            dec, num = _format_decimal(result)
            return ComputeResponse(
                ok=True,
                kind="derivative",
                inputLatex=req.latex,
                exactLatex=_tex(result),
                decimalLatex=dec,
                numericValue=num,
                actions=["simplify", "factor", "expand", "integrate"],
                steps=steps_list if req.includeSteps else [],
            )

        # ------------------------------------------------------------------
        # 5. LIMIT
        # ------------------------------------------------------------------
        if kind == "limit":
            var = parsed.variable or sp.Symbol("x")
            expr = _apply_parameters(parsed.expr, req.parameters, exclude={var.name})
            point = _apply_parameters(parsed.point, req.parameters)
            if parsed.direction in ("+", "-"):
                res = sp.limit(expr, var, point, dir=parsed.direction)
            else:
                res_pos = sp.limit(expr, var, point, dir="+")
                res_neg = sp.limit(expr, var, point, dir="-")
                res = res_pos if sp.simplify(res_pos - res_neg) == 0 else sp.Symbol("\\text{DNE}")
            dec, num = _format_decimal(res) if isinstance(res, sp.Basic) else (None, None)
            if req.includeSteps:
                steps = steps_for_limit(expr, var, point, parsed.direction, res)
            return ComputeResponse(
                ok=True,
                kind="limit",
                inputLatex=req.latex,
                exactLatex=_tex(res),
                decimalLatex=dec,
                numericValue=num,
                actions=["evaluate"],
                steps=steps,
            )

        # ------------------------------------------------------------------
        # 6. SUMMATION / PRODUCT
        # ------------------------------------------------------------------
        if kind in ("summation", "product"):
            var = parsed.variable or sp.Symbol("k")
            expr = _apply_parameters(parsed.expr, req.parameters, exclude={var.name})
            low = _apply_parameters(parsed.lower, req.parameters)
            up = _apply_parameters(parsed.upper, req.parameters)
            sym_obj = sp.Sum(expr, (var, low, up)) if kind == "summation" else sp.Product(expr, (var, low, up))
            res = sp.simplify(sym_obj.doit())
            dec, num = _format_decimal(res)
            if req.includeSteps:
                steps = [
                    SolutionStep(
                        title=f"Set up the {kind}",
                        rule=kind.capitalize(),
                        latex=_tex(sym_obj),
                    ),
                    SolutionStep(
                        title="Evaluate closed form",
                        rule="Symbolic Evaluation",
                        latex=_tex(res),
                    ),
                ]
            return ComputeResponse(
                ok=True,
                kind=kind,
                inputLatex=req.latex,
                exactLatex=_tex(res),
                decimalLatex=dec,
                numericValue=num,
                actions=["simplify"],
                steps=steps,
            )

        # ------------------------------------------------------------------
        # 7. ODE
        # ------------------------------------------------------------------
        if kind == "ode":
            ode_eq: sp.Eq = parsed.expr
            x = sp.Symbol("x")
            y_fn = sp.Function("y")(x)
            sol = sp.dsolve(ode_eq, y_fn)
            exact_tex = (
                ",\\quad ".join(_tex(s) for s in sol)
                if isinstance(sol, list)
                else _tex(sol)
            )
            if req.includeSteps:
                steps = [
                    SolutionStep(
                        title="Identify the ordinary differential equation",
                        rule="ODE",
                        latex=_tex(ode_eq),
                    ),
                    SolutionStep(
                        title="Solve for the general solution y(x)",
                        rule="Symbolic ODE Solver",
                        latex=exact_tex,
                        detail="C₁, C₂ represent arbitrary integration constants.",
                    ),
                ]
            return ComputeResponse(
                ok=True,
                kind="ode",
                inputLatex=req.latex,
                exactLatex=exact_tex,
                actions=["ode"],
                steps=steps,
            )

        # ------------------------------------------------------------------
        # 8. SYSTEM OF EQUATIONS
        # ------------------------------------------------------------------
        if kind == "system":
            eqs = parsed.equations or []
            syms = sorted(set().union(*(e.free_symbols for e in eqs)), key=lambda s: s.name)
            sols = sp.solve(eqs, syms, dict=True)
            if not sols:
                exact_tex = "\\text{No solution}"
            else:
                parts = []
                for sdict in sols:
                    parts.append(",\\; ".join(f"{sp.latex(k)} = {sp.latex(v)}" for k, v in sdict.items()))
                exact_tex = "\\quad\\text{or}\\quad ".join(parts)
            if req.includeSteps:
                steps = [
                    SolutionStep(
                        title="System of equations",
                        rule="Given System",
                        latex="\\begin{cases} " + " \\\\ ".join(sp.latex(e) for e in eqs) + " \\end{cases}",
                    ),
                    SolutionStep(
                        title="Solve simultaneously",
                        rule="Elimination / Substitution",
                        latex=exact_tex,
                    ),
                ]
            return ComputeResponse(
                ok=True,
                kind="system",
                inputLatex=req.latex,
                exactLatex=exact_tex,
                actions=["solve"],
                steps=steps,
            )

        # ------------------------------------------------------------------
        # 9. INEQUALITY
        # ------------------------------------------------------------------
        if kind == "inequality":
            ineq = parsed.inequality
            free = ineq.free_symbols
            if len(free) == 1:
                var = next(iter(free))
                sol = sp.reduce_inequalities(ineq, var)
                exact_tex = sp.latex(sol)
                if req.includeSteps:
                    steps = [
                        SolutionStep(title="Given inequality", rule="Inequality", latex=sp.latex(ineq)),
                        SolutionStep(title=f"Solve for {var}", rule="Inequality Solution", latex=exact_tex),
                    ]
                return ComputeResponse(
                    ok=True,
                    kind="inequality",
                    inputLatex=req.latex,
                    exactLatex=exact_tex,
                    actions=["solve"],
                    steps=steps,
                )
            return ComputeResponse(
                ok=True,
                kind="inequality",
                inputLatex=req.latex,
                exactLatex=sp.latex(ineq),
                actions=[],
                steps=[],
            )

        # ------------------------------------------------------------------
        # 10. EQUATION (e.g. x^2 - 5x + 6 = 0, or y = x^2 - 4)
        # ------------------------------------------------------------------
        if kind == "equation":
            eq: sp.Eq = parsed.expr
            lhs, rhs = eq.lhs, eq.rhs

            # Explicit graph definition y = f(x) in auto mode -> act on rhs if user asks diff/int/factor/etc.
            if lhs == sp.Symbol("y") and sp.Symbol("y") not in rhs.free_symbols:
                if action in ("differentiate", "integrate", "factor", "expand", "simplify", "apart", "series", "solve"):
                    return _handle_expression_action(rhs, req, action, default_var="x")
                # In auto mode, compute roots & basic info cleanly
                x = sp.Symbol("x")
                rhs_eval = _apply_parameters(rhs, req.parameters, exclude={"x"})
                if not rhs_eval.free_symbols:
                    val = sp.simplify(rhs_eval)
                    dec, num = _format_decimal(val)
                    return ComputeResponse(
                        ok=True,
                        kind="equation_curve",
                        inputLatex=req.latex,
                        exactLatex=f"y = {sp.latex(val)}",
                        decimalLatex=dec,
                        numericValue=num,
                        actions=["differentiate", "integrate", "factor", "expand", "solve"],
                    )
                return ComputeResponse(
                    ok=True,
                    kind="equation_curve",
                    inputLatex=req.latex,
                    exactLatex=sp.latex(sp.simplify(rhs_eval)),
                    actions=["solve", "differentiate", "integrate", "factor", "expand"],
                )

            # General equation to solve
            target_var = _pick_variable(eq, req.variable)
            eq_sub = _apply_parameters(eq, req.parameters, exclude={target_var.name})
            if eq_sub.has(sp.Abs):
                real_var = sp.Symbol(target_var.name, real=True)
                sols = sp.solve(eq_sub.subs(target_var, real_var), real_var)
            else:
                sols = sp.solve(eq_sub, target_var)
            if not isinstance(sols, list):
                sols = [sols]

            # For real exponential/log equations (e.g. e^{2x} = 7), prefer real solutions over + i*pi branches
            if sols and (eq_sub.has(sp.exp) or eq_sub.has(sp.log)):
                real_sols = []
                for s in sols:
                    try:
                        cval = complex(sp.N(s, 15))
                        if abs(cval.imag) < 1e-10:
                            real_sols.append(s)
                    except Exception:
                        if s.is_real is not False:
                            real_sols.append(s)
                if real_sols:
                    sols = real_sols

            if sols:
                exact_tex = ",\\quad ".join(f"{_tex(target_var)} = {_tex(s)}" for s in sols)
                dec_parts = []
                for s in sols:
                    d, fval = _format_decimal(s)
                    if d:
                        dec_parts.append(f"{_tex(target_var)} \\approx {d}")
                    if fval is not None:
                        graph_hints.append(GraphHint(type="point", x=fval, y=0.0, label=f"({d}, 0)"))
                dec_tex = ",\\quad ".join(dec_parts) if dec_parts else None
            else:
                exact_tex = "\\text{No closed-form solution}"
                dec_tex = None

            if req.includeSteps:
                steps = steps_for_equation(eq_sub, target_var, sols)

            return ComputeResponse(
                ok=True,
                kind="equation",
                inputLatex=req.latex,
                exactLatex=exact_tex,
                decimalLatex=dec_tex,
                actions=["solve", "factor", "expand", "simplify"],
                steps=steps,
                graphHints=graph_hints,
            )

        # ------------------------------------------------------------------
        # 11. FUNCTION DEFINITION OR GENERAL EXPRESSION
        # ------------------------------------------------------------------
        expr = parsed.expr
        default_var = parsed.variable.name if parsed.variable else None
        return _handle_expression_action(expr, req, action, default_var=default_var)

    except Exception as exc:
        return ComputeResponse(
            ok=False,
            inputLatex=req.latex,
            error=str(exc),
        )


def _handle_expression_action(
    expr: sp.Expr,
    req: ComputeRequest,
    action: str,
    default_var: Optional[str] = None,
) -> ComputeResponse:
    var = _pick_variable(expr, req.variable or default_var)
    has_vars = bool(expr.free_symbols - set(sp.Symbol(k) for k in req.parameters.keys()))

    # Pure numeric / constant expression
    if not has_vars and action in ("auto", "evaluate", "simplify"):
        expr_sub = _apply_parameters(expr, req.parameters)
        exact = sp.simplify(expr_sub)
        if exact.has(sp.I):
            exact = sp.simplify(sp.expand_complex(exact))
        dec, num = _format_decimal(exact)
        steps: List[SolutionStep] = []
        if req.includeSteps:
            steps.append(
                SolutionStep(
                    title="Evaluate the expression",
                    rule="Exact Arithmetic",
                    latex=f"{_tex(expr_sub)} = {_tex(exact)}",
                )
            )
            if dec and dec != _tex(exact):
                steps.append(
                    SolutionStep(
                        title="Decimal approximation",
                        rule="Numerical Value",
                        latex=f"\\approx {dec}",
                    )
                )
        return ComputeResponse(
            ok=True,
            kind="numeric",
            inputLatex=req.latex,
            exactLatex=_tex(exact),
            decimalLatex=dec,
            numericValue=num,
            actions=["evaluate", "simplify"],
            steps=steps,
        )

    expr_sub = _apply_parameters(expr, req.parameters, exclude={var.name})

    if action == "differentiate":
        res, steps = steps_for_derivative(expr_sub, var, order=1)
        dec, num = _format_decimal(res)
        return ComputeResponse(
            ok=True,
            kind="derivative",
            inputLatex=req.latex,
            exactLatex=_tex(res),
            decimalLatex=dec,
            numericValue=num,
            actions=["simplify", "factor", "expand", "integrate"],
            steps=steps if req.includeSteps else [],
        )

    if action == "integrate":
        antideriv = sp.integrate(expr_sub, var)
        polished = antideriv if isinstance(antideriv, sp.Integral) else _polish_antideriv(antideriv)
        exact_tex = _tex(polished) if isinstance(antideriv, sp.Integral) else f"{_tex(polished)} + C"
        steps = steps_for_integral(expr_sub, var, antideriv if antideriv.has(sp.log) else polished) if req.includeSteps else []
        return ComputeResponse(
            ok=True,
            kind="indefinite_integral",
            inputLatex=req.latex,
            exactLatex=exact_tex,
            actions=["differentiate", "simplify"],
            steps=steps,
        )

    if action == "factor":
        res = sp.factor(expr_sub)
        steps = [
            SolutionStep(title="Original expression", rule="Given", latex=sp.latex(expr_sub)),
            SolutionStep(title="Factor completely", rule="Factorization", latex=sp.latex(res)),
        ] if req.includeSteps else []
        return ComputeResponse(
            ok=True,
            kind="factored",
            inputLatex=req.latex,
            exactLatex=sp.latex(res),
            actions=["expand", "solve", "differentiate", "integrate"],
            steps=steps,
        )

    if action == "expand":
        res = sp.expand(expr_sub)
        steps = [
            SolutionStep(title="Original expression", rule="Given", latex=sp.latex(expr_sub)),
            SolutionStep(title="Distribute and combine like terms", rule="Expansion", latex=sp.latex(res)),
        ] if req.includeSteps else []
        return ComputeResponse(
            ok=True,
            kind="expanded",
            inputLatex=req.latex,
            exactLatex=sp.latex(res),
            actions=["factor", "simplify", "differentiate", "integrate"],
            steps=steps,
        )

    if action == "apart":
        res = sp.apart(expr_sub, var)
        steps = [
            SolutionStep(title="Original rational expression", rule="Given", latex=sp.latex(expr_sub)),
            SolutionStep(title="Decompose into partial fractions", rule="Partial Fractions", latex=sp.latex(res)),
        ] if req.includeSteps else []
        return ComputeResponse(
            ok=True,
            kind="partial_fractions",
            inputLatex=req.latex,
            exactLatex=sp.latex(res),
            actions=["simplify", "integrate"],
            steps=steps,
        )

    if action == "series":
        res = sp.series(expr_sub, var, 0, 6)
        steps = [
            SolutionStep(title=f"Expand around {var} = 0 (Maclaurin series)", rule="Taylor Series", latex=sp.latex(res)),
        ] if req.includeSteps else []
        return ComputeResponse(
            ok=True,
            kind="series",
            inputLatex=req.latex,
            exactLatex=sp.latex(res),
            actions=["simplify", "differentiate"],
            steps=steps,
        )

    if action == "solve":
        eq = sp.Eq(expr_sub, 0)
        sols = sp.solve(eq, var)
        exact_tex = (
            ",\\quad ".join(f"{sp.latex(var)} = {sp.latex(s)}" for s in sols)
            if sols
            else "\\text{No closed-form roots}"
        )
        steps = steps_for_equation(eq, var, sols) if req.includeSteps else []
        return ComputeResponse(
            ok=True,
            kind="roots",
            inputLatex=req.latex,
            exactLatex=exact_tex,
            actions=["factor", "differentiate", "integrate"],
            steps=steps,
        )

    # Default auto / simplify for symbolic expressions
    simplified = sp.simplify(expr_sub)
    steps = []
    if req.includeSteps:
        steps.append(SolutionStep(title="Input expression", rule="Given", latex=sp.latex(expr_sub)))
        if simplified != expr_sub:
            steps.append(SolutionStep(title="Simplify", rule="Algebraic Simplification", latex=sp.latex(simplified)))
        else:
            factored = sp.factor(expr_sub)
            if factored != expr_sub:
                steps.append(SolutionStep(title="Alternate factored form", rule="Factoring", latex=sp.latex(factored)))

    return ComputeResponse(
        ok=True,
        kind="expression",
        inputLatex=req.latex,
        exactLatex=sp.latex(simplified),
        actions=["solve", "factor", "expand", "differentiate", "integrate", "series"],
        steps=steps,
    )
