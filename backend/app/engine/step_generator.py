from __future__ import annotations

from typing import List, Optional
import sympy as sp
from sympy.integrals.manualintegrate import (
    AddRule,
    AlternativeRule,
    ArctanRule,
    ConstantRule,
    ConstantTimesRule,
    DontKnowRule,
    ExpRule,
    PartsRule,
    PowerRule,
    ReciprocalRule,
    RewriteRule,
    TrigRule,
    URule,
    integral_steps,
)

from app.schemas import SolutionStep


def _ltx(expr: sp.Basic) -> str:
    if isinstance(expr, sp.Basic) and expr.has(sp.log):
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
                if any(exp >= 2 for exp in factors.values()) and len(factors) <= 3:
                    return sp.Add(*[sp.Integer(exp) * sp.log(sp.Integer(p)) for p, exp in sorted(factors.items())])
            return node

        expr = expr.replace(lambda n: isinstance(n, sp.log), _expand_int_log)
    return sp.latex(expr, ln_notation=True, inv_trig_style="full")


def steps_for_equation(eq: sp.Eq, var: sp.Symbol, solutions: List[sp.Expr]) -> List[SolutionStep]:
    """Generate Photomath-style step-by-step algebra steps for linear, quadratic, and general equations."""
    steps: List[SolutionStep] = []
    lhs, rhs = eq.lhs, eq.rhs
    steps.append(
        SolutionStep(
            title="Start with the equation",
            rule="Given",
            latex=f"{_ltx(lhs)} = {_ltx(rhs)}",
            detail=f"Solve for {var}.",
        )
    )

    diff_expr = sp.expand(lhs - rhs)
    if rhs != 0:
        steps.append(
            SolutionStep(
                title="Move all terms to the left-hand side",
                rule="Standard Form",
                latex=f"{_ltx(diff_expr)} = 0",
                detail="Subtract the right-hand side from both sides and combine like terms.",
            )
        )

    # Check if polynomial in var
    try:
        poly = sp.Poly(diff_expr, var)
        deg = poly.degree()
    except sp.PolynomialError:
        poly = None
        deg = -1

    if poly is not None and deg == 1:
        a, b = poly.all_coeffs()
        if b != 0:
            steps.append(
                SolutionStep(
                    title="Isolate the variable term",
                    rule="Addition / Subtraction Property",
                    latex=f"{_ltx(a * var)} = {_ltx(-b)}",
                    detail=f"Move the constant term {_ltx(b)} to the right-hand side.",
                )
            )
        if a != 1:
            steps.append(
                SolutionStep(
                    title=f"Divide both sides by {_ltx(a)}",
                    rule="Division Property",
                    latex=f"{_ltx(var)} = {_ltx(sp.simplify(-b / a))}",
                    detail="Isolate the variable to obtain the exact solution.",
                )
            )
        return steps

    if poly is not None and deg == 2:
        a, b, c = poly.all_coeffs()
        factored = sp.factor(diff_expr)
        disc = sp.simplify(b**2 - 4 * a * c)

        if factored != diff_expr and not any(s.has(sp.I) for s in solutions) and sp.sqrt(disc).is_Rational:
            steps.append(
                SolutionStep(
                    title="Factor the quadratic expression",
                    rule="Factoring",
                    latex=f"{_ltx(factored)} = 0",
                    detail="Rewrite the quadratic as a product of linear factors.",
                )
            )
            steps.append(
                SolutionStep(
                    title="Apply the Zero Product Property",
                    rule="Zero Product Property",
                    latex=",\\quad ".join(f"{_ltx(var)} = {_ltx(sol)}" for sol in solutions),
                    detail="Set each factor equal to zero and solve for the variable.",
                )
            )
        else:
            steps.append(
                SolutionStep(
                    title="Identify quadratic coefficients",
                    rule="Quadratic Standard Form",
                    latex=f"a = {_ltx(a)},\\quad b = {_ltx(b)},\\quad c = {_ltx(c)}",
                    detail="Match against ax² + bx + c = 0.",
                )
            )
            steps.append(
                SolutionStep(
                    title="Compute the discriminant",
                    rule="Discriminant",
                    latex=f"\\Delta = b^2 - 4ac = ({_ltx(b)})^2 - 4({_ltx(a)})({_ltx(c)}) = {_ltx(disc)}",
                    detail="A positive discriminant gives two real roots; zero gives one repeated root; negative gives complex conjugate roots.",
                )
            )
            steps.append(
                SolutionStep(
                    title="Apply the Quadratic Formula",
                    rule="Quadratic Formula",
                    latex=(
                        f"{_ltx(var)} = \\frac{{-({_ltx(b)}) \\pm \\sqrt{{{_ltx(disc)}}}}}{{2({_ltx(a)})}}"
                    ),
                    detail="Substitute a, b, and Δ into x = (-b ± √Δ) / (2a).",
                )
            )
            steps.append(
                SolutionStep(
                    title="Simplify the solutions",
                    rule="Exact Roots",
                    latex=",\\quad ".join(f"{_ltx(var)} = {_ltx(sol)}" for sol in solutions),
                )
            )
        return steps

    # Higher degree or transcendental
    factored = sp.factor(diff_expr)
    if factored != diff_expr:
        steps.append(
            SolutionStep(
                title="Factor the expression",
                rule="Factoring",
                latex=f"{_ltx(factored)} = 0",
            )
        )

    if solutions:
        steps.append(
            SolutionStep(
                title="Solve for the variable",
                rule="Symbolic Solution",
                latex=",\\quad ".join(f"{_ltx(var)} = {_ltx(sol)}" for sol in solutions),
            )
        )
    else:
        steps.append(
            SolutionStep(
                title="Check for solutions",
                rule="No Closed-Form Solution",
                latex="\\text{No solutions found}",
            )
        )
    return steps


def _diff_steps_recursive(expr: sp.Expr, var: sp.Symbol, steps: List[SolutionStep], depth: int = 0) -> sp.Expr:
    """Emit structured calculus differentiation rules."""
    if depth > 4:
        return sp.diff(expr, var)

    if not expr.has(var):
        steps.append(
            SolutionStep(
                title="Differentiate constant",
                rule="Constant Rule",
                latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(expr)}\\right) = 0",
                detail="The derivative of any constant with respect to the variable is 0.",
            )
        )
        return sp.Integer(0)

    if expr == var:
        return sp.Integer(1)

    # Sum / Difference Rule
    if isinstance(expr, sp.Add):
        terms = list(expr.args)
        term_derivs = [f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(t)}\\right)" for t in terms]
        steps.append(
            SolutionStep(
                title="Differentiate term by term",
                rule="Sum / Difference Rule",
                latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(expr)}\\right) = " + " + ".join(term_derivs),
                detail="The derivative of a sum is the sum of the derivatives.",
            )
        )
        results = []
        for t in terms:
            dt = sp.diff(t, var)
            if t.has(var) and t != var:
                steps.append(
                    SolutionStep(
                        title=f"Differentiate {_ltx(t)}",
                        rule=_classify_simple_diff_rule(t, var),
                        latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(t)}\\right) = {_ltx(dt)}",
                    )
                )
            results.append(dt)
        return sp.Add(*results)

    # Constant multiple + Product / Quotient Rule
    if isinstance(expr, sp.Mul):
        const_factors = [f for f in expr.args if not f.has(var)]
        var_factors = [f for f in expr.args if f.has(var)]
        if const_factors and len(var_factors) == 1:
            c = sp.Mul(*const_factors)
            u = var_factors[0]
            du = sp.diff(u, var)
            steps.append(
                SolutionStep(
                    title="Factor out the constant",
                    rule="Constant Multiple Rule",
                    latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(expr)}\\right) = {_ltx(c)} \\cdot \\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(u)}\\right)",
                )
            )
            steps.append(
                SolutionStep(
                    title=f"Differentiate {_ltx(u)}",
                    rule=_classify_simple_diff_rule(u, var),
                    latex=f"{_ltx(c)} \\cdot \\left({_ltx(du)}\\right) = {_ltx(sp.simplify(c * du))}",
                )
            )
            return sp.simplify(c * du)

        # Quotient check
        num, den = sp.fraction(expr)
        if den.has(var) and num.has(var):
            dnum = sp.diff(num, var)
            dden = sp.diff(den, var)
            steps.append(
                SolutionStep(
                    title="Apply the Quotient Rule",
                    rule="Quotient Rule",
                    latex=(
                        f"\\frac{{d}}{{d{_ltx(var)}}}\\left(\\frac{{u}}{{v}}\\right) = \\frac{{u'v - uv'}}{{v^2}}, "
                        f"\\quad u = {_ltx(num)},\\; v = {_ltx(den)}"
                    ),
                    detail="Differentiate numerator and denominator separately.",
                )
            )
            steps.append(
                SolutionStep(
                    title="Substitute u' and v'",
                    rule="Substitution",
                    latex=(
                        f"\\frac{{\\left({_ltx(dnum)}\\right)\\left({_ltx(den)}\\right) - "
                        f"\\left({_ltx(num)}\\right)\\left({_ltx(dden)}\\right)}}{{\\left({_ltx(den)}\\right)^2}}"
                    ),
                )
            )
            return sp.simplify(sp.diff(expr, var))

        # Product rule
        if len(var_factors) >= 2:
            u = sp.Mul(*const_factors, var_factors[0]) if const_factors else var_factors[0]
            v = sp.Mul(*var_factors[1:])
            du = sp.diff(u, var)
            dv = sp.diff(v, var)
            steps.append(
                SolutionStep(
                    title="Apply the Product Rule",
                    rule="Product Rule",
                    latex=(
                        f"\\frac{{d}}{{d{_ltx(var)}}}\\left(u \\cdot v\\right) = u'v + uv', "
                        f"\\quad u = {_ltx(u)},\\; v = {_ltx(v)}"
                    ),
                    detail="Take the derivative of the first factor times the second, plus the first times the derivative of the second.",
                )
            )
            steps.append(
                SolutionStep(
                    title="Compute u' and v'",
                    rule="Component Derivatives",
                    latex=f"u' = {_ltx(du)},\\quad v' = {_ltx(dv)}",
                )
            )
            steps.append(
                SolutionStep(
                    title="Combine terms",
                    rule="Substitution",
                    latex=f"\\left({_ltx(du)}\\right)\\left({_ltx(v)}\\right) + \\left({_ltx(u)}\\right)\\left({_ltx(dv)}\\right)",
                )
            )
            return sp.simplify(du * v + u * dv)

    # Power Rule / Chain Rule
    if isinstance(expr, sp.Pow):
        base, exp = expr.args
        if base == var and not exp.has(var):
            res = exp * var ** (exp - 1)
            steps.append(
                SolutionStep(
                    title="Apply the Power Rule",
                    rule="Power Rule",
                    latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(expr)}\\right) = {_ltx(exp)} \\cdot {_ltx(var)}^{{{_ltx(exp - 1)}}} = {_ltx(res)}",
                    detail="Bring the exponent down as a coefficient and subtract 1 from the exponent.",
                )
            )
            return res
        if base == sp.E and exp.has(var):
            dexp = sp.diff(exp, var)
            steps.append(
                SolutionStep(
                    title="Apply Exponential & Chain Rule",
                    rule="Chain Rule",
                    latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left(e^{{{_ltx(exp)}}}\\right) = e^{{{_ltx(exp)}}} \\cdot \\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(exp)}\\right) = {_ltx(sp.simplify(expr * dexp))}",
                )
            )
            return sp.simplify(expr * dexp)
        if base.has(var) and not exp.has(var):
            dbase = sp.diff(base, var)
            steps.append(
                SolutionStep(
                    title="Apply the General Power & Chain Rule",
                    rule="Chain Rule",
                    latex=(
                        f"{_ltx(exp)}\\left({_ltx(base)}\\right)^{{{_ltx(exp - 1)}}} \\cdot "
                        f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(base)}\\right) = "
                        f"{_ltx(exp)}\\left({_ltx(base)}\\right)^{{{_ltx(exp - 1)}}} \\cdot \\left({_ltx(dbase)}\\right)"
                    ),
                )
            )
            return sp.simplify(sp.diff(expr, var))

    # Elementary Functions with Chain Rule
    if isinstance(expr, sp.Function) and len(expr.args) == 1:
        inner = expr.args[0]
        if inner != var and inner.has(var):
            u = sp.Symbol("u")
            outer = expr.func(u)
            douter = sp.diff(outer, u).subs(u, inner)
            dinner = sp.diff(inner, var)
            steps.append(
                SolutionStep(
                    title="Apply the Chain Rule",
                    rule="Chain Rule",
                    latex=(
                        f"\\text{{Let }} u = {_ltx(inner)}.\\quad "
                        f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(expr)}\\right) = "
                        f"\\left({_ltx(douter)}\\right) \\cdot \\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(inner)}\\right)"
                    ),
                )
            )
            steps.append(
                SolutionStep(
                    title="Multiply by the inner derivative",
                    rule="Inner Derivative",
                    latex=f"\\left({_ltx(douter)}\\right) \\cdot \\left({_ltx(dinner)}\\right) = {_ltx(sp.simplify(douter * dinner))}",
                )
            )
            return sp.simplify(douter * dinner)

    res = sp.diff(expr, var)
    steps.append(
        SolutionStep(
            title="Apply standard differentiation rule",
            rule=_classify_simple_diff_rule(expr, var),
            latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(expr)}\\right) = {_ltx(res)}",
        )
    )
    return res


def _classify_simple_diff_rule(expr: sp.Expr, var: sp.Symbol) -> str:
    if isinstance(expr, sp.Pow) and expr.base == var:
        return "Power Rule"
    if isinstance(expr, (sp.sin, sp.cos, sp.tan, sp.sec, sp.csc, sp.cot)):
        return "Trigonometric Rule"
    if isinstance(expr, sp.log):
        return "Logarithmic Rule"
    if isinstance(expr, sp.exp) or (isinstance(expr, sp.Pow) and expr.base == sp.E):
        return "Exponential Rule"
    if isinstance(expr, sp.Mul):
        return "Constant Multiple / Product Rule"
    return "Differentiation Rule"


def steps_for_derivative(expr: sp.Expr, var: sp.Symbol, order: int = 1) -> tuple[sp.Expr, List[SolutionStep]]:
    steps: List[SolutionStep] = []
    current = expr
    for k in range(1, order + 1):
        if order > 1:
            steps.append(
                SolutionStep(
                    title=f"Compute derivative #{k}",
                    rule=f"Order-{k} Derivative",
                    latex=f"\\frac{{d}}{{d{_ltx(var)}}}\\left({_ltx(current)}\\right)",
                )
            )
        current = _diff_steps_recursive(current, var, steps)
        simplified = sp.simplify(current)
        try:
            num, den = sp.fraction(sp.together(simplified))
            if den != 1 and num.is_polynomial(var) and den.is_polynomial(var):
                simplified = sp.expand(num) / sp.factor(den)
        except Exception:
            pass
        if simplified != current:
            steps.append(
                SolutionStep(
                    title="Simplify the result",
                    rule="Algebraic Simplification",
                    latex=_ltx(simplified),
                )
            )
        current = simplified
    return current, steps


def _walk_integral_rule(rule, steps: List[SolutionStep], depth: int = 0) -> None:
    """Convert SymPy manualintegrate rule tree into Photomath-style steps."""
    if depth > 6 or rule is None:
        return

    if isinstance(rule, AlternativeRule):
        if rule.alternatives:
            _walk_integral_rule(rule.alternatives[0], steps, depth)
        return

    if isinstance(rule, ConstantRule):
        steps.append(
            SolutionStep(
                title="Integrate the constant",
                rule="Constant Rule",
                latex=f"\\int {_ltx(rule.constant)}\\,d{_ltx(rule.variable)} = {_ltx(rule.constant * rule.variable)}",
            )
        )
    elif isinstance(rule, ConstantTimesRule):
        steps.append(
            SolutionStep(
                title="Factor out the constant",
                rule="Constant Multiple Rule",
                latex=(
                    f"\\int {_ltx(rule.integrand)}\\,d{_ltx(rule.variable)} = "
                    f"{_ltx(rule.constant)} \\int {_ltx(rule.other)}\\,d{_ltx(rule.variable)}"
                ),
            )
        )
        _walk_integral_rule(rule.substep, steps, depth + 1)
    elif isinstance(rule, PowerRule):
        n = rule.exp
        v = rule.variable
        steps.append(
            SolutionStep(
                title="Apply the Power Rule for Integration",
                rule="Power Rule",
                latex=f"\\int {_ltx(rule.integrand)}\\,d{_ltx(v)} = \\frac{{{_ltx(v)}^{{{_ltx(n + 1)}}}}}{{{_ltx(n + 1)}}}",
                detail="Increase the exponent by 1 and divide by the new exponent.",
            )
        )
    elif isinstance(rule, ReciprocalRule):
        v = rule.variable
        steps.append(
            SolutionStep(
                title="Apply the Reciprocal Integral Rule",
                rule="Logarithmic Integral",
                latex=f"\\int \\frac{{1}}{{{_ltx(v)}}}\\,d{_ltx(v)} = \\ln\\left|{_ltx(v)}\\right|",
            )
        )
    elif isinstance(rule, ExpRule):
        v = rule.variable
        antideriv = sp.integrate(rule.integrand, v)
        steps.append(
            SolutionStep(
                title="Integrate exponential function",
                rule="Exponential Rule",
                latex=f"\\int {_ltx(rule.integrand)}\\,d{_ltx(v)} = {_ltx(antideriv)}",
            )
        )
    elif isinstance(rule, TrigRule):
        v = rule.variable
        antideriv = sp.integrate(rule.integrand, v)
        steps.append(
            SolutionStep(
                title="Apply Trigonometric Antiderivative",
                rule="Trigonometric Integral",
                latex=f"\\int {_ltx(rule.integrand)}\\,d{_ltx(v)} = {_ltx(antideriv)}",
            )
        )
    elif isinstance(rule, ArctanRule):
        v = rule.variable
        antideriv = sp.integrate(rule.integrand, v)
        steps.append(
            SolutionStep(
                title="Apply Inverse Tangent Integral Rule",
                rule="Arctan Rule",
                latex=f"\\int {_ltx(rule.integrand)}\\,d{_ltx(v)} = {_ltx(antideriv)}",
            )
        )
    elif isinstance(rule, AddRule):
        v = rule.variable
        parts = " + ".join(f"\\int {_ltx(sub.integrand)}\\,d{_ltx(v)}" for sub in rule.substeps)
        steps.append(
            SolutionStep(
                title="Split the integral term by term",
                rule="Linearity of Integration",
                latex=f"\\int \\left({_ltx(rule.integrand)}\\right)\\,d{_ltx(v)} = {parts}",
                detail="The integral of a sum equals the sum of the integrals.",
            )
        )
        for sub in rule.substeps:
            _walk_integral_rule(sub, steps, depth + 1)
    elif isinstance(rule, URule):
        u_sym = rule.u_var
        u_fn = rule.u_func
        v = rule.variable
        du = sp.diff(u_fn, v)
        steps.append(
            SolutionStep(
                title="Apply u-Substitution",
                rule="u-Substitution",
                latex=f"u = {_ltx(u_fn)},\\quad du = \\left({_ltx(du)}\\right)\\,d{_ltx(v)}",
                detail="Substitute u to transform the integrand into a simpler form.",
            )
        )
        _walk_integral_rule(rule.substep, steps, depth + 1)
        steps.append(
            SolutionStep(
                title="Substitute back u",
                rule="Back-Substitution",
                latex=f"\\text{{Replace }} {_ltx(u_sym)} \\text{{ with }} {_ltx(u_fn)}",
            )
        )
    elif isinstance(rule, PartsRule):
        v = rule.variable
        du = sp.diff(rule.u, v)
        v_fn = sp.integrate(rule.dv, v)
        steps.append(
            SolutionStep(
                title="Apply Integration by Parts",
                rule="Integration by Parts",
                latex=(
                    f"\\int u\\,dv = uv - \\int v\\,du, \\quad "
                    f"u = {_ltx(rule.u)},\\; dv = {_ltx(rule.dv)}\\,d{_ltx(v)}"
                ),
                detail=f"Compute du = {sp.latex(du)} d{v} and v = {sp.latex(v_fn)}.",
            )
        )
        steps.append(
            SolutionStep(
                title="Evaluate uv − ∫ v du",
                rule="Parts Formula",
                latex=f"{_ltx(rule.u * v_fn)} - \\int {_ltx(sp.simplify(v_fn * du))}\\,d{_ltx(v)}",
            )
        )
        _walk_integral_rule(rule.second_step, steps, depth + 1)
    elif isinstance(rule, RewriteRule):
        steps.append(
            SolutionStep(
                title="Rewrite the integrand",
                rule="Algebraic / Trig Identity",
                latex=f"{_ltx(rule.integrand)} = {_ltx(rule.rewritten)}",
            )
        )
        _walk_integral_rule(rule.substep, steps, depth + 1)
    elif isinstance(rule, DontKnowRule):
        pass


def steps_for_integral(
    integrand: sp.Expr,
    var: sp.Symbol,
    antideriv: Optional[sp.Expr],
    lower: Optional[sp.Expr] = None,
    upper: Optional[sp.Expr] = None,
    final_val: Optional[sp.Expr] = None,
) -> List[SolutionStep]:
    steps: List[SolutionStep] = []
    if lower is not None and upper is not None:
        steps.append(
            SolutionStep(
                title="Set up the definite integral",
                rule="Definite Integral",
                latex=f"\\int_{{{_ltx(lower)}}}^{{{_ltx(upper)}}} {_ltx(integrand)}\\,d{_ltx(var)}",
            )
        )
    else:
        steps.append(
            SolutionStep(
                title="Set up the indefinite integral",
                rule="Indefinite Integral",
                latex=f"\\int {_ltx(integrand)}\\,d{_ltx(var)}",
            )
        )

    # Clean textbook LIATE Integration by Parts for P(x) * ln(a*x) (e.g. x^7 * ln(6x))
    used_direct_ibp = False
    try:
        log_nodes = [n for n in integrand.atoms(sp.log) if n.has(var)]
        if len(log_nodes) == 1:
            log_node = log_nodes[0]
            log_arg = log_node.args[0]
            other = sp.simplify(integrand / log_node)
            # Check if log_arg is a*x (linear monomial) and other is a polynomial in var
            ratio_k = sp.simplify(log_arg / var)
            if not ratio_k.has(var) and other.is_polynomial(var):
                v_fn = sp.integrate(other, var)
                du = sp.diff(log_node, var)  # 1/x
                v_du = sp.simplify(v_fn * du)
                rem_int = sp.integrate(v_du, var)
                steps.append(
                    SolutionStep(
                        title="Apply Integration by Parts (LIATE)",
                        rule="Integration by Parts",
                        latex=(
                            f"\\begin{{aligned}}"
                            f"u &= {_ltx(log_node)} \\implies du = {_ltx(du)}\\,d{_ltx(var)} \\\\ "
                            f"dv &= {_ltx(other)}\\,d{_ltx(var)} \\implies v = {_ltx(v_fn)}"
                            f"\\end{{aligned}}"
                        ),
                        detail="Choose u as the logarithmic term (LIATE) and dv as the polynomial term.",
                    )
                )
                steps.append(
                    SolutionStep(
                        title="Substitute into ∫ u dv = u·v − ∫ v du",
                        rule="Parts Formula",
                        latex=f"{_ltx(v_fn * log_node)} - \\int {_ltx(v_du)}\\,d{_ltx(var)}",
                    )
                )
                steps.append(
                    SolutionStep(
                        title="Evaluate the remaining polynomial integral",
                        rule="Power Rule",
                        latex=f"\\int {_ltx(v_du)}\\,d{_ltx(var)} = {_ltx(rem_int)}",
                    )
                )
                used_direct_ibp = True
    except Exception:
        used_direct_ibp = False

    if not used_direct_ibp:
        try:
            rule_tree = integral_steps(integrand, var)
            _walk_integral_rule(rule_tree, steps)
        except Exception:
            pass

    if antideriv is not None and not isinstance(antideriv, sp.Integral):
        if lower is None or upper is None:
            steps.append(
                SolutionStep(
                    title="Add the constant of integration",
                    rule="Antiderivative",
                    latex=f"{_ltx(antideriv)} + C",
                    detail="Every indefinite integral includes an arbitrary constant C.",
                )
            )
        else:
            steps.append(
                SolutionStep(
                    title="Combine to obtain the antiderivative F(x)",
                    rule="Antiderivative",
                    latex=f"F({_ltx(var)}) = {_ltx(antideriv)}",
                )
            )
            try:
                f_up = antideriv.subs(var, upper)
                f_low = antideriv.subs(var, lower)
                steps.append(
                    SolutionStep(
                        title="Apply the Fundamental Theorem of Calculus",
                        rule="FTC Part 2",
                        latex=(
                            f"\\Big[{_ltx(antideriv)}\\Big]_{{{_ltx(lower)}}}^{{{_ltx(upper)}}} = "
                            f"\\left({_ltx(f_up)}\\right) - \\left({_ltx(f_low)}\\right)"
                        ),
                        detail="Evaluate the antiderivative at the upper bound and subtract its value at the lower bound.",
                    )
                )
            except Exception:
                pass
            if final_val is not None:
                steps.append(
                    SolutionStep(
                        title="Simplify the final value",
                        rule="Exact Result",
                        latex=_ltx(final_val),
                    )
                )
    elif final_val is not None:
        steps.append(
            SolutionStep(
                title="Evaluate via high-precision numerical quadrature",
                rule="Numerical Integration",
                latex=f"\\approx {_ltx(final_val)}",
                detail="No elementary closed-form antiderivative exists; computed numerically.",
            )
        )
    return steps


def steps_for_limit(expr: sp.Expr, var: sp.Symbol, point: sp.Expr, direction: str, result: sp.Expr) -> List[SolutionStep]:
    steps: List[SolutionStep] = []
    dir_tex = ""
    if direction == "+":
        dir_tex = "^+"
    elif direction == "-":
        dir_tex = "^-"
    steps.append(
        SolutionStep(
            title="Set up the limit",
            rule="Limit",
            latex=f"\\lim_{{{_ltx(var)} \\to {_ltx(point)}{dir_tex}}} {_ltx(expr)}",
        )
    )

    num, den = sp.fraction(sp.together(expr))
    try:
        num_val = sp.limit(num, var, point, dir=direction if direction in ("+", "-") else "+")
        den_val = sp.limit(den, var, point, dir=direction if direction in ("+", "-") else "+")
    except Exception:
        num_val, den_val = None, None

    if num_val == 0 and den_val == 0:
        steps.append(
            SolutionStep(
                title="Check direct substitution",
                rule="Indeterminate Form 0/0",
                latex="\\frac{0}{0}\\;\\text{(indeterminate)}",
                detail="Both numerator and denominator approach 0.",
            )
        )
        canceled = sp.cancel(expr)
        c_num, c_den = sp.fraction(canceled)
        try:
            c_den_val = sp.limit(c_den, var, point, dir=direction if direction in ("+", "-") else "+")
        except Exception:
            c_den_val = 0
        if c_den_val != 0 and sp.simplify(c_den - den) != 0:
            steps.append(
                SolutionStep(
                    title="Factor and cancel common terms",
                    rule="Algebraic Simplification",
                    latex=f"\\lim_{{{_ltx(var)} \\to {_ltx(point)}}} {_ltx(canceled)}",
                )
            )
        else:
            dnum = sp.diff(num, var)
            dden = sp.diff(den, var)
            steps.append(
                SolutionStep(
                    title="Apply L'Hôpital's Rule",
                    rule="L'Hôpital's Rule",
                    latex=f"\\lim_{{{_ltx(var)} \\to {_ltx(point)}}} \\frac{{{_ltx(dnum)}}}{{{_ltx(dden)}}}",
                    detail="Differentiate numerator and denominator separately with respect to the variable.",
                )
            )
    elif num_val in (sp.oo, -sp.oo) and den_val in (sp.oo, -sp.oo):
        dnum = sp.diff(num, var)
        dden = sp.diff(den, var)
        steps.append(
            SolutionStep(
                title="Detect ∞/∞ indeterminate form & apply L'Hôpital's Rule",
                rule="L'Hôpital's Rule",
                latex=f"\\lim_{{{_ltx(var)} \\to {_ltx(point)}}} \\frac{{{_ltx(dnum)}}}{{{_ltx(dden)}}}",
            )
        )
    else:
        steps.append(
            SolutionStep(
                title="Evaluate via direct substitution",
                rule="Direct Substitution",
                latex=f"{_ltx(var)} = {_ltx(point)}",
            )
        )

    steps.append(
        SolutionStep(
            title="Final limit value",
            rule="Result",
            latex=_ltx(result),
        )
    )
    return steps


def steps_for_matrix(mat: sp.Matrix, op: str, result) -> List[SolutionStep]:
    steps: List[SolutionStep] = [
        SolutionStep(
            title="Input matrix",
            rule="Matrix",
            latex=_ltx(mat),
        )
    ]
    if op == "det":
        if mat.shape == (2, 2):
            a, b, c, d = mat[0, 0], mat[0, 1], mat[1, 0], mat[1, 1]
            steps.append(
                SolutionStep(
                    title="Apply the 2×2 determinant formula",
                    rule="ad − bc",
                    latex=f"\\det(A) = ({_ltx(a)})({_ltx(d)}) - ({_ltx(b)})({_ltx(c)}) = {_ltx(result)}",
                )
            )
        elif mat.shape == (3, 3):
            a, b, c = mat[0, 0], mat[0, 1], mat[0, 2]
            m0 = mat.minor_submatrix(0, 0)
            m1 = mat.minor_submatrix(0, 1)
            m2 = mat.minor_submatrix(0, 2)
            steps.append(
                SolutionStep(
                    title="Expand along the first row (cofactor expansion)",
                    rule="Cofactor Expansion",
                    latex=(
                        f"{_ltx(a)}\\det{_ltx(m0)} - {_ltx(b)}\\det{_ltx(m1)} + {_ltx(c)}\\det{_ltx(m2)}"
                    ),
                )
            )
            steps.append(
                SolutionStep(
                    title="Evaluate 2×2 minors and combine",
                    rule="Determinant Result",
                    latex=f"\\det(A) = {_ltx(result)}",
                )
            )
        else:
            steps.append(
                SolutionStep(
                    title="Compute determinant via LU decomposition",
                    rule="Determinant",
                    latex=f"\\det(A) = {_ltx(result)}",
                )
            )
    elif op == "rref":
        rref_mat, pivots = result
        steps.append(
            SolutionStep(
                title="Apply Gauss-Jordan elimination",
                rule="Reduced Row Echelon Form",
                latex=_ltx(rref_mat),
                detail=f"Pivot columns (0-indexed): {list(pivots)}.",
            )
        )
    elif op == "inverse":
        det_val = mat.det()
        steps.append(
            SolutionStep(
                title="Verify matrix is invertible (det ≠ 0)",
                rule="Determinant Check",
                latex=f"\\det(A) = {_ltx(det_val)}",
            )
        )
        steps.append(
            SolutionStep(
                title="Compute the inverse matrix A⁻¹",
                rule="Matrix Inverse",
                latex=_ltx(result),
            )
        )
    elif op == "transpose":
        steps.append(
            SolutionStep(
                title="Swap rows and columns",
                rule="Transpose",
                latex=_ltx(result),
            )
        )
    elif op == "eigenvals":
        lam = sp.Symbol("\\lambda")
        charpoly = mat.charpoly(lam).as_expr()
        steps.append(
            SolutionStep(
                title="Form the characteristic polynomial det(A − λI) = 0",
                rule="Characteristic Polynomial",
                latex=f"{_ltx(charpoly)} = 0",
            )
        )
        eig_str = ",\\quad ".join(
            f"\\lambda = {_ltx(val)}\\;(\\text{{mult. }}{mult})" for val, mult in result.items()
        )
        steps.append(
            SolutionStep(
                title="Solve for eigenvalues",
                rule="Eigenvalues",
                latex=eig_str,
            )
        )
    else:
        steps.append(
            SolutionStep(
                title="Evaluated matrix",
                rule="Matrix Arithmetic",
                latex=_ltx(result),
            )
        )
    return steps
