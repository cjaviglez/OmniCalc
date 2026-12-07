"""Comprehensive 113-problem math accuracy & textbook-formatting benchmark suite for OmniCalc."""
from __future__ import annotations

import pytest

from app.engine.cas_solver import solve_request
from app.schemas import ComputeRequest

# (id, latex, action, angle_mode, expected_substrings, forbidden_substrings)
BENCHMARK_CASES = [
    # --- 1. Arithmetic, Fractions, Radicals, Complex ---
    ("frac_add", r"\frac{3}{4} + \frac{5}{6}", "auto", "rad", [r"\frac{19}{12}"], []),
    ("radical_simplify", r"\sqrt{72} + \sqrt{50}", "auto", "rad", [r"11 \sqrt{2}"], []),
    ("factorial_comb", r"\frac{10!}{7!\cdot 3!}", "auto", "rad", ["120"], []),
    ("complex_mult", r"(3 + 2i)(4 - 5i)", "auto", "rad", ["22", "7 i"], []),
    ("complex_div", r"\frac{1 + i}{1 - i}", "auto", "rad", ["i"], []),
    ("abs_eval", r"\left|-12 + 5\right|", "auto", "rad", ["7"], []),
    ("percent", r"15\% \cdot 240", "auto", "rad", ["36"], []),

    # --- 2. Algebra, Equations, Systems, Factoring, Apart ---
    ("linear_eq", r"3(x - 4) + 2 = 17", "auto", "rad", ["x = 9"], []),
    ("quad_irrational", r"x^2 - 4x + 1 = 0", "auto", "rad", [r"\sqrt{3}", "2"], []),
    ("quad_complex", r"x^2 + 2x + 5 = 0", "auto", "rad", ["-1", "2 i"], []),
    ("cubic_eq", r"x^3 - 6x^2 + 11x - 6 = 0", "auto", "rad", ["x = 1", "x = 2", "x = 3"], []),
    ("rational_eq", r"\frac{2}{x - 1} + \frac{3}{x + 1} = 1", "auto", "rad", ["x = 0", "x = 5"], []),
    ("exp_eq_real", r"e^{2x} = 7", "auto", "rad", [r"\ln", "7", "2"], [r"\log", r"i \pi"]),
    ("log_eq", r"\ln(3x - 2) = 4", "auto", "rad", ["e^{4}", "3"], []),
    ("trig_eq", r"2\sin(x) - 1 = 0", "auto", "rad", [r"\frac{\pi}{6}", r"\frac{5 \pi}{6}"], []),
    ("eq_sqrt", r"\sqrt{2x + 3} = 5", "auto", "rad", ["x = 11"], []),
    ("eq_abs", r"\left|2x - 3\right| = 7", "auto", "rad", ["x = -2", "x = 5"], []),
    ("eq_log_sum", r"\ln(x) + \ln(x - 2) = \ln(3)", "auto", "rad", ["x = 3"], []),
    ("eq_exp_base2", r"2^{x + 1} = 16", "auto", "rad", ["x = 3"], []),
    ("eq_factor_quartic", r"x^4 - 5x^2 + 4 = 0", "auto", "rad", ["x = -2", "x = -1", "x = 1", "x = 2"], []),
    ("system_2x2", r"2x + y = 7; x - y = 2", "auto", "rad", ["x = 3", "y = 1"], []),
    ("system_3x3", r"x + y + z = 6; 2x - y + z = 3; x + 2y - z = 2", "auto", "rad", ["x = 1", "y = 2", "z = 3"], []),
    ("eq_fraction_sys", r"\frac{x}{2} + \frac{y}{3} = 4; x - y = 2", "auto", "rad", [r"\frac{28}{5}", r"\frac{18}{5}"], []),
    ("factor_diff_cubes", r"x^3 - 27", "factor", "rad", ["x - 3", "x^{2} + 3 x + 9"], []),
    ("factor_quad", r"6x^2 + 11x - 10", "factor", "rad", ["2 x + 5", "3 x - 2"], []),
    ("expand_binom", r"(2x - 3)^3", "expand", "rad", ["8 x^{3}", "36 x^{2}", "54 x", "27"], []),
    ("partial_frac", r"\frac{5x - 3}{x^2 - 2x - 3}", "apart", "rad", [r"\frac{2}{x + 1}", r"\frac{3}{x - 3}"], []),
    ("apart_repeated", r"\frac{2x + 3}{(x + 1)^2}", "apart", "rad", [r"\frac{2}{x + 1}", r"\left(x + 1\right)^{2}"], []),
    ("simplify_trig_id", r"\sin^2(x) + \cos^2(x)", "simplify", "rad", ["1"], []),
    ("simplify_rational", r"\frac{x^2 - 9}{x^2 - 6x + 9}", "simplify", "rad", ["x + 3", "x - 3"], []),

    # --- 3. Trigonometry (Rad & Deg) ---
    ("trig_rad_sin", r"\sin\left(\frac{\pi}{6}\right) + \cos\left(\frac{\pi}{3}\right)", "auto", "rad", ["1"], []),
    ("trig_deg_sin", r"\sin(30) + \cos(60)", "auto", "deg", ["1"], []),
    ("trig_inv", r"\arcsin\left(\frac{\sqrt{3}}{2}\right)", "auto", "rad", [r"\frac{\pi}{3}"], []),
    ("trig_sec", r"\sec\left(\frac{\pi}{4}\right)^2", "auto", "rad", ["2"], []),

    # --- 4. Derivatives ---
    ("deriv_fx_product", r"f(x) = x^3 e^{2x}", "differentiate", "rad", ["x^{2}", "2 x + 3", "e^{2 x}"], []),
    ("deriv_y_quotient", r"y = \frac{x^2 + 1}{x - 3}", "differentiate", "rad", ["x^{2} - 6 x - 1", r"\left(x - 3\right)^{2}"], []),
    ("deriv_chain_trig", r"\frac{d}{dx}\left(\sin(3x^2 + 1)\right)", "auto", "rad", ["6 x", r"\cos"], []),
    ("deriv_ln_chain", r"\frac{d}{dx}\left(\ln(x^2 + 4x + 5)\right)", "auto", "rad", ["x^{2} + 4 x + 5"], []),
    ("deriv_second", r"\frac{d^2}{dx^2}\left(x^4 - 3x^2 + \cos(2x)\right)", "auto", "rad", ["12 x^{2}", r"4 \cos"], []),
    ("deriv_sqrt", r"\frac{d}{dx}\left(\sqrt{64 - x^2}\right)", "auto", "rad", [r"\sqrt{64 - x^{2}}"], []),
    ("deriv_arctan", r"\frac{d}{dx}\left(\arctan(2x)\right)", "auto", "rad", ["4 x^{2} + 1"], []),
    ("deriv_x_to_x", r"\frac{d}{dx}\left(x^x\right)", "auto", "rad", ["x^{x}", r"\ln"], [r"\log"]),
    ("deriv_quotient_trig", r"\frac{d}{dx}\left(\frac{\sin(x)}{x}\right)", "auto", "rad", [r"\cos", r"\sin", "x^{2}"], []),
    ("deriv_chain_nested", r"\frac{d}{dx}\left(e^{\sin(2x)}\right)", "auto", "rad", ["2", r"\cos", r"\sin"], []),
    ("deriv_log_base10", r"\frac{d}{dx}\left(\log_{10}(x^2 + 1)\right)", "auto", "rad", [r"\ln{\left(10 \right)}"], [r"\log"]),
    ("deriv_third_order", r"\frac{d^3}{dx^3}\left(x^5 - 2x^3 + e^{2x}\right)", "auto", "rad", ["60 x^{2}", "8 e^{2 x}", "12"], []),
    ("deriv_gt_product", r"g(t) = t^2 \cos(3t)", "differentiate", "rad", [r"\sin", r"\cos"], []),

    # --- 5. Indefinite Integrals ---
    ("int_poly", r"\int (3x^2 - 4x + 5)\,dx", "auto", "rad", ["+ C"], []),
    ("int_x3_ln4x", r"\int x^3 \ln(4x)\,dx", "auto", "rad", [r"\ln{\left(4 x \right)}", "16", "+ C"], [r"\ln{\left(2 \right)}", r"\log"]),
    ("int_x7_ln6x", r"\int x^7 \ln(6x)\,dx", "auto", "rad", [r"\ln{\left(6 x \right)}", "64", "+ C"], [r"\ln{\left(2 \right)}", r"\ln{\left(3 \right)}", r"\log"]),
    ("int_x2_ln9x", r"\int x^2 \ln(9x)\,dx", "auto", "rad", [r"\ln{\left(9 x \right)}", "9", "+ C"], [r"\ln{\left(3 \right)}", r"\log"]),
    ("int_x2_operatorname_ln", r"\int x^2 \operatorname{ln}(5x)\,dx", "auto", "rad", [r"\ln{\left(5 x \right)}", "9", "+ C"], [r"\log"]),
    ("int_ln_linear", r"\int \ln(3x + 2)\,dx", "auto", "rad", [r"\ln{\left(3 x + 2 \right)}", "+ C"], [r"\log"]),
    ("int_x_ln_x2", r"\int x \ln(x^2 + 1)\,dx", "auto", "rad", [r"\ln{\left(x^{2} + 1 \right)}", "+ C"], [r"\log"]),
    ("int_x_ex", r"\int x e^{3x}\,dx", "auto", "rad", ["3 x - 1", "e^{3 x}", "9", "+ C"], []),
    ("int_x_sinx", r"\int x \sin(x)\,dx", "auto", "rad", [r"\cos", r"\sin", "+ C"], []),
    ("int_usub_exp", r"\int 2x e^{x^2}\,dx", "auto", "rad", ["e^{x^{2}}", "+ C"], []),
    ("int_usub_trig", r"\int \sin^2(x)\cos(x)\,dx", "auto", "rad", [r"\sin^{3}", "3", "+ C"], []),
    ("int_rational_ln", r"\int \frac{2x}{x^2 + 1}\,dx", "auto", "rad", [r"\ln{\left(x^{2} + 1 \right)}", "+ C"], [r"\log"]),
    ("int_arctan", r"\int \frac{1}{x^2 + 9}\,dx", "auto", "rad", [r"\arctan", "3", "+ C"], ["atan"]),
    ("int_sqrt_sub", r"\int \frac{1}{\sqrt{1 - x^2}}\,dx", "auto", "rad", [r"\arcsin", "+ C"], ["asin"]),
    ("int_trig_sub_sqrt", r"\int \sqrt{9 - x^2}\,dx", "auto", "rad", [r"\arcsin", r"\sqrt{9 - x^{2}}", "+ C"], ["asin"]),
    ("int_partial_frac", r"\int \frac{1}{x^2 - 1}\,dx", "auto", "rad", [r"\ln", "+ C"], [r"\log"]),
    ("int_sec2", r"\int \sec^2(3x)\,dx", "auto", "rad", [r"\tan", "3", "+ C"], [r"\cos"]),
    ("int_cos2x", r"\int \cos^2(x)\,dx", "auto", "rad", [r"\sin", r"\cos", "+ C"], []),
    ("int_sin3x", r"\int \sin^3(x)\,dx", "auto", "rad", [r"\cos", "3", "+ C"], []),
    ("int_exp_trig", r"\int e^x \sin(x)\,dx", "auto", "rad", ["e^{x}", r"\sin", r"\cos", "+ C"], []),
    ("int_rational_quad", r"\int \frac{x + 1}{x^2 + 2x + 5}\,dx", "auto", "rad", [r"\ln{\left(x^{2} + 2 x + 5 \right)}", "+ C"], [r"\log"]),
    ("int_tan_x", r"\int \tan(x)\,dx", "auto", "rad", [r"\ln", r"\cos", "+ C"], [r"\log"]),
    ("int_sec_x", r"\int \sec(x)\,dx", "auto", "rad", [r"\ln", r"\sin", "+ C"], [r"\log"]),
    ("int_1_over_x_lnx", r"\int \frac{1}{x \ln(x)}\,dx", "auto", "rad", [r"\ln{\left(\ln{\left(x \right)} \right)}", "+ C"], [r"\log"]),
    ("int_action_only", r"f(x) = x^2 + \cos(x)", "integrate", "rad", [r"\frac{x^{3}}{3}", r"\sin", "+ C"], []),

    # --- 6. Definite & Improper Integrals ---
    ("def_sin_0_pi", r"\int_{0}^{\pi} \sin(x)\,dx", "auto", "rad", ["2"], []),
    ("def_ln_2_8", r"\int_{2}^{8} \ln(x)\,dx", "auto", "rad", [r"22 \ln{\left(2 \right)}", "-6"], [r"\log", "4194304"]),
    ("def_poly_0_2", r"\int_{0}^{2} (x^3 + 2x)\,dx", "auto", "rad", ["8"], []),
    ("def_sqrt_0_4", r"\int_{0}^{4} \sqrt{x}\,dx", "auto", "rad", [r"\frac{16}{3}"], []),
    ("def_exp_0_ln5", r"\int_{0}^{\ln(5)} e^{2x}\,dx", "auto", "rad", ["12"], []),
    ("def_mathrm_dx", r"\int_{1}^{e} \frac{\ln(x)}{x}\,\mathrm{d}x", "auto", "rad", [r"\frac{1}{2}"], []),
    ("def_neg_pos", r"\int_{-1}^{1} (x^4 - x^2 + 1)\,dx", "auto", "rad", [r"\frac{26}{15}"], []),
    ("def_trig_pi4", r"\int_{0}^{\pi/4} \sec^2(x)\,dx", "auto", "rad", ["1"], []),
    ("def_area_1_4", r"\int_{1}^{4} \left(x + \frac{1}{\sqrt{x}}\right)\,dx", "auto", "rad", [r"\frac{19}{2}"], []),
    ("def_improper_exp", r"\int_{0}^{\infty} e^{-3x}\,dx", "auto", "rad", [r"\frac{1}{3}"], []),
    ("def_improper_invx2", r"\int_{1}^{\infty} \frac{1}{x^2}\,dx", "auto", "rad", ["1"], []),
    ("def_gaussian", r"\int_{0}^{1} e^{-x^2}\,dx", "auto", "rad", ["erf"], []),

    # --- 7. Limits ---
    ("lim_sinx_x", r"\lim_{x \to 0} \frac{\sin(x)}{x}", "auto", "rad", ["1"], []),
    ("lim_1_cosx_x2", r"\lim_{x \to 0} \frac{1 - \cos(x)}{x^2}", "auto", "rad", [r"\frac{1}{2}"], []),
    ("lim_factor_00", r"\lim_{x \to 3} \frac{x^2 - 9}{x - 3}", "auto", "rad", ["6"], []),
    ("lim_inf_rational", r"\lim_{x \to \infty} \frac{3x^2 + 5x - 1}{2x^2 - 7}", "auto", "rad", [r"\frac{3}{2}"], []),
    ("lim_euler_e", r"\lim_{x \to \infty} \left(1 + \frac{1}{x}\right)^x", "auto", "rad", ["e"], []),
    ("lim_one_sided", r"\lim_{x \to 0^+} \frac{1}{x}", "auto", "rad", [r"\infty"], []),
    ("lim_exp_lhop", r"\lim_{x \to 0} \frac{e^x - 1 - x}{x^2}", "auto", "rad", [r"\frac{1}{2}"], []),
    ("lim_ln_over_x", r"\lim_{x \to \infty} \frac{\ln(x)}{x}", "auto", "rad", ["0"], []),
    ("lim_x_lnx", r"\lim_{x \to 0^+} x \ln(x)", "auto", "rad", ["0"], []),
    ("lim_sqrt_conj", r"\lim_{x \to 0} \frac{\sqrt{x + 4} - 2}{x}", "auto", "rad", [r"\frac{1}{4}"], []),
    ("lim_neg_inf", r"\lim_{x \to -\infty} \frac{4x + 1}{\sqrt{x^2 + 1}}", "auto", "rad", ["-4"], []),

    # --- 8. Series, Summations & Products ---
    ("sum_geom_inf", r"\sum_{n=0}^{\infty} \frac{1}{2^n}", "auto", "rad", ["2"], []),
    ("sum_finite_sq", r"\sum_{k=1}^{10} k^2", "auto", "rad", ["385"], []),
    ("sum_p_series", r"\sum_{n=1}^{\infty} \frac{1}{n^2}", "auto", "rad", [r"\frac{\pi^{2}}{6}"], []),
    ("prod_factorial", r"\prod_{k=1}^{5} k", "auto", "rad", ["120"], []),
    ("taylor_sin", r"\sin(x)", "series", "rad", [r"\frac{x^{3}}{6}", r"\frac{x^{5}}{120}"], []),
    ("taylor_exp", r"e^x", "series", "rad", [r"\frac{x^{2}}{2}", r"\frac{x^{3}}{6}"], []),

    # --- 9. Linear Algebra & Matrices ---
    ("mat_det", r"\det\begin{pmatrix} 4 & 2 \\ 1 & 3 \end{pmatrix}", "auto", "rad", ["10"], []),
    ("mat_3x3_det", r"\det\begin{pmatrix} 1 & 2 & 3 \\ 0 & 4 & 5 \\ 1 & 0 & 6 \end{pmatrix}", "auto", "rad", ["22"], []),
    ("mat_inv", r"\begin{pmatrix} 2 & 1 \\ 5 & 3 \end{pmatrix}^{-1}", "auto", "rad", ["3", "-1", "-5", "2"], []),
    ("mat_transpose", r"\begin{pmatrix} 1 & 2 & 3 \\ 4 & 5 & 6 \end{pmatrix}^{T}", "auto", "rad", ["1 & 4", "2 & 5", "3 & 6"], []),
    ("mat_mult", r"\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}\begin{pmatrix} 2 & 0 \\ 1 & 2 \end{pmatrix}", "auto", "rad", ["4 & 4", "10 & 8"], []),
    ("mat_rref", r"\begin{pmatrix} 1 & 2 & 5 \\ 2 & 5 & 12 \end{pmatrix}", "rref", "rad", ["1 & 0 & 1", "0 & 1 & 2"], []),
    ("mat_eigen", r"\begin{pmatrix} 4 & 1 \\ 2 & 3 \end{pmatrix}", "eigenvals", "rad", ["5", "2"], []),

    # --- 10. ODEs & Statistics ---
    ("ode_first", r"y' + 2y = 0", "auto", "rad", ["C_{1}", "e^{- 2 x}"], []),
    ("ode_second", r"y'' + 4y = 0", "auto", "rad", [r"\sin", r"\cos"], []),
    ("ode_inhomog", r"y' + y = e^x", "auto", "rad", ["e^{- x}", r"\frac{e^{x}}{2}"], []),
    ("ode_damped", r"y'' - 3y' + 2y = 0", "auto", "rad", ["C_{1}", "C_{2}", "e^{x}"], []),
    ("stats_mean", r"\operatorname{mean}(4, 8, 15, 16, 23, 42)", "auto", "rad", ["18"], []),
    ("stats_std", r"\operatorname{std}(2, 4, 4, 4, 5, 5, 7, 9)", "auto", "rad", ["2"], []),
]


@pytest.mark.parametrize(
    "case_id,latex,action,angle_mode,expected,forbidden",
    BENCHMARK_CASES,
    ids=[c[0] for c in BENCHMARK_CASES],
)
def test_math_benchmark(
    case_id: str,
    latex: str,
    action: str,
    angle_mode: str,
    expected: list[str],
    forbidden: list[str],
):
    res = solve_request(
        ComputeRequest(
            latex=latex,
            action=action,  # type: ignore[arg-type]
            angleMode=angle_mode,  # type: ignore[arg-type]
            includeSteps=True,
        )
    )
    assert res.ok, f"[{case_id}] failed for {latex}: {res.error}"
    assert res.exactLatex, f"[{case_id}] empty exactLatex"
    for token in expected:
        assert token in res.exactLatex, f"[{case_id}] expected {token!r} in {res.exactLatex!r}"
    for bad in forbidden:
        assert bad not in res.exactLatex, f"[{case_id}] forbidden {bad!r} appeared in {res.exactLatex!r}"
