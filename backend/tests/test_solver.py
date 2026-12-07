from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["engine"] == "sympy"


def test_basic_exact_fraction_and_decimal():
    r = client.post("/api/compute", json={"latex": r"\frac{1}{3} + \frac{1}{6}"})
    data = r.json()
    assert data["ok"] is True
    assert data["exactLatex"] == r"\frac{1}{2}"
    assert abs(data["numericValue"] - 0.5) < 1e-9


def test_trig_degree_vs_radian():
    r_deg = client.post("/api/compute", json={"latex": r"\sin(30)", "angleMode": "deg"})
    assert r_deg.json()["exactLatex"] == r"\frac{1}{2}"

    r_rad = client.post("/api/compute", json={"latex": r"\sin(\frac{\pi}{6})", "angleMode": "rad"})
    assert r_rad.json()["exactLatex"] == r"\frac{1}{2}"


def test_quadratic_equation_with_steps():
    r = client.post("/api/steps", json={"latex": r"x^2 - 5x + 6 = 0"})
    data = r.json()
    assert data["ok"] is True
    assert "2" in data["exactLatex"] and "3" in data["exactLatex"]
    assert len(data["steps"]) >= 3


def test_derivative_product_rule_steps():
    r = client.post("/api/steps", json={"latex": r"\frac{d}{dx}\left(x^2 \sin(x)\right)"})
    data = r.json()
    assert data["ok"] is True
    assert "cos" in data["exactLatex"]
    assert any("Product Rule" in s["rule"] for s in data["steps"])


def test_indefinite_integral_with_steps():
    r = client.post("/api/steps", json={"latex": r"\int x^2 \, dx"})
    data = r.json()
    assert data["ok"] is True
    assert "+ C" in data["exactLatex"]
    assert any("Power Rule" in s["rule"] for s in data["steps"])


def test_definite_integral_with_graph_hint_and_steps():
    r = client.post("/api/steps", json={"latex": r"\int_{0}^{\pi} \sin\left(x\right)\,dx"})
    data = r.json()
    assert data["ok"] is True
    assert data["exactLatex"] == "2"
    assert abs(data["numericValue"] - 2.0) < 1e-9
    assert len(data["graphHints"]) == 1
    assert data["graphHints"][0]["type"] == "shaded_integral"
    assert any("FTC" in s["rule"] for s in data["steps"])


def test_limit_lhopital_sinx_over_x():
    r = client.post("/api/steps", json={"latex": r"\lim_{x \to 0} \frac{\sin(x)}{x}"})
    data = r.json()
    assert data["ok"] is True
    assert data["exactLatex"] == "1"
    assert any("L'Hôpital" in s["rule"] for s in data["steps"])


def test_summation_infinite_geometric():
    r = client.post("/api/compute", json={"latex": r"\sum_{k=0}^{\infty} \frac{1}{2^k}"})
    data = r.json()
    assert data["ok"] is True
    assert data["exactLatex"] == "2"


def test_ode_harmonic():
    r = client.post("/api/steps", json={"latex": r"y'' + y = 0"})
    data = r.json()
    assert data["ok"] is True
    assert "sin" in data["exactLatex"] and "cos" in data["exactLatex"]


def test_matrix_det_inverse_rref_eigen():
    mat = r"\begin{pmatrix} 4 & 1 \\ 2 & 3 \end{pmatrix}"
    r_det = client.post("/api/steps", json={"latex": rf"\det{mat}"})
    assert r_det.json()["exactLatex"] == "10"
    assert len(r_det.json()["steps"]) >= 2

    r_eig = client.post("/api/steps", json={"latex": mat, "action": "eigenvals"})
    assert "2" in r_eig.json()["exactLatex"] and "5" in r_eig.json()["exactLatex"]

    r_inv = client.post("/api/compute", json={"latex": rf"{mat}^{{-1}}"})
    assert r_inv.json()["ok"] is True
    assert r"\frac{3}{10}" in r_inv.json()["exactLatex"]


def test_non_elementary_definite_integral_fallback():
    r = client.post("/api/compute", json={"latex": r"\int_{0}^{1} e^{-x^2}\,dx"})
    data = r.json()
    assert data["ok"] is True
    assert data["numericValue"] is not None
    assert abs(data["numericValue"] - 0.74682413) < 1e-5


def test_ocr_photo_solve():
    import io
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (420, 120), "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 46)
    except Exception:
        font = ImageFont.load_default()
    draw.text((28, 32), "2x + 6 = 14", fill="black", font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)

    r = client.post(
        "/api/ocr",
        files={"file": ("equation.png", buf.getvalue(), "image/png")},
        data={"angleMode": "rad"},
    )
    assert r.status_code == 200
    data = r.json()
    assert data["ok"] is True
    assert data["recognizedLatex"] != ""
    assert data["solution"] is not None
    assert data["solution"]["ok"] is True
    assert "4" in data["solution"]["exactLatex"]
    assert len(data["solution"]["steps"]) >= 2


def test_ocr_lined_paper_photo():
    import io
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (560, 160), (252, 251, 248))
    draw = ImageDraw.Draw(img)
    # Draw faint blue notebook ruled lines like PhotoSolverModal sample photo
    for y in range(36, 160, 36):
        draw.line([(0, y), (560, y)], fill=(224, 232, 247), width=1)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 52)
    except Exception:
        font = ImageFont.load_default()
    draw.text((90, 48), "2x + 6 = 14", fill=(24, 24, 27), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    r = client.post(
        "/api/ocr",
        files={"file": ("lined.png", buf.getvalue(), "image/png")},
        data={"angleMode": "rad"},
    )
    assert r.status_code == 200
    data = r.json()
    assert data["ok"] is True
    assert data["solution"]["ok"] is True
    assert "4" in data["solution"]["exactLatex"]
    assert data["elapsedMs"] < 8000


def test_ocr_quadratic_photo():
    import io
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (560, 160), (252, 251, 248))
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 52)
    except Exception:
        font = ImageFont.load_default()
    draw.text((64, 48), "x² - 5x + 6 = 0", fill=(24, 24, 27), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    r = client.post(
        "/api/ocr",
        files={"file": ("quad.png", buf.getvalue(), "image/png")},
        data={"angleMode": "rad"},
    )
    assert r.status_code == 200
    data = r.json()
    assert data["ok"] is True
    assert data["solution"]["ok"] is True
    assert "2" in data["solution"]["exactLatex"] and "3" in data["solution"]["exactLatex"]


def test_private_access_gate_and_auth_flow(monkeypatch):
    monkeypatch.setenv("OMNICALC_ACCESS_CODES", "vip-pass-1,vip-pass-2")
    monkeypatch.setenv("OMNICALC_ALLOWED_EMAILS", "owner@example.com,friend@example.com")

    anon = TestClient(app)

    # 1. Unauthenticated requests to compute/steps must be blocked with 401
    st = anon.get("/api/auth/status").json()
    assert st["protected"] is True
    assert st["authenticated"] is False
    assert st["requireEmail"] is True
    assert anon.post("/api/compute", json={"latex": "2+2"}).status_code == 401

    # 2. Unapproved email or wrong code fails with 401
    bad_email = anon.post(
        "/api/auth/login",
        json={"accessCode": "vip-pass-1", "email": "intruder@example.com"},
    )
    assert bad_email.status_code == 401

    bad_code = anon.post(
        "/api/auth/login",
        json={"accessCode": "wrong-code", "email": "owner@example.com"},
    )
    assert bad_code.status_code == 401

    # 3. Valid invite code + approved email sets HttpOnly session cookie and unlocks API
    ok_login = anon.post(
        "/api/auth/login",
        json={"accessCode": "vip-pass-1", "email": "owner@example.com"},
    )
    assert ok_login.status_code == 200
    assert anon.get("/api/auth/status").json()["authenticated"] is True
    comp = anon.post("/api/compute", json={"latex": "2+2"})
    assert comp.status_code == 200
    assert comp.json()["exactLatex"] == "4"

    # 4. Logout immediately revokes session cookie
    anon.post("/api/auth/logout")
    assert anon.post("/api/compute", json={"latex": "2+2"}).status_code == 401


def test_definite_integral_ln_clean_format():
    r = client.post("/api/steps", json={"latex": r"\int_{2}^{8} \ln x \, dx"})
    data = r.json()
    assert data["ok"] is True
    assert r"\ln" in data["exactLatex"]
    assert "22" in data["exactLatex"]
    assert "4194304" not in data["exactLatex"]
    assert abs(data["numericValue"] - 9.249237972) < 1e-5


def test_improper_integral_and_statistics():
    r_imp = client.post("/api/steps", json={"latex": r"\int_{0}^{\infty} e^{-x}\,dx"})
    assert r_imp.json()["ok"] is True
    assert r_imp.json()["exactLatex"] == "1"

    r_mean = client.post("/api/compute", json={"latex": r"\operatorname{mean}(2, 4, 6, 8)"})
    assert r_mean.json()["ok"] is True
    assert r_mean.json()["exactLatex"] == "5"







def test_google_auth_super_protection_per_user_history_and_theme_cookie(monkeypatch, tmp_path):
    import time
    from app import auth as auth_mod

    db_file = tmp_path / "test_users.db"
    monkeypatch.setenv("OMNICALC_DB_PATH", str(db_file))
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-google-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("OMNICALC_ALLOWED_EMAILS", "alice@example.com,bob@example.com")
    monkeypatch.delenv("OMNICALC_ACCESS_CODES", raising=False)

    fake_tokens = {
        "tok-alice": {
            "aud": "test-google-client-id.apps.googleusercontent.com",
            "email": "alice@example.com",
            "email_verified": "true",
            "name": "Alice",
            "picture": "https://example.com/alice.png",
            "exp": str(int(time.time()) + 3600),
        },
        "tok-bob": {
            "aud": "test-google-client-id.apps.googleusercontent.com",
            "email": "bob@example.com",
            "email_verified": "true",
            "name": "Bob",
            "exp": str(int(time.time()) + 3600),
        },
        "tok-intruder": {
            "aud": "test-google-client-id.apps.googleusercontent.com",
            "email": "stranger@gmail.com",
            "email_verified": "true",
            "name": "Stranger",
            "exp": str(int(time.time()) + 3600),
        },
    }
    monkeypatch.setattr(auth_mod, "_fetch_google_tokeninfo", lambda tok: fake_tokens[tok])

    alice = TestClient(app)
    bob = TestClient(app)

    # 1. Protected by Google Sign-In + allowlist: unauthenticated calls return 401
    st = alice.get("/api/auth/status").json()
    assert st["protected"] is True
    assert st["googleEnabled"] is True
    assert st["authenticated"] is False
    assert alice.get("/api/history").status_code == 401

    # 2. Unapproved Google email blocked with 403
    bad = alice.post("/api/auth/google", json={"credential": "tok-intruder"})
    assert bad.status_code == 403

    # 3. Alice & Bob sign in with Google and receive isolated private histories
    assert alice.post("/api/auth/google", json={"credential": "tok-alice"}).status_code == 200
    assert bob.post("/api/auth/google", json={"credential": "tok-bob"}).status_code == 200

    h_alice = alice.post(
        "/api/history",
        json={"latex": r"x^2 - 5x + 6 = 0", "exactLatex": r"x = 2,\quad x = 3", "source": "calculator"},
    )
    assert h_alice.status_code == 200
    alice_item_id = h_alice.json()["item"]["id"]

    # Bob cannot see or delete Alice's history
    assert bob.get("/api/history").json()["items"] == []
    assert bob.delete(f"/api/history/{alice_item_id}").json()["deleted"] is False
    assert len(alice.get("/api/history").json()["items"]) == 1

    # 4. Theme preference sets omnicalc_theme cookie and persists per user
    pref_res = alice.post("/api/prefs", json={"theme": "dark", "piGrid": False})
    assert pref_res.status_code == 200
    assert pref_res.cookies.get("omnicalc_theme") == "dark"
    assert alice.get("/api/prefs").json()["prefs"]["theme"] == "dark"
    assert bob.get("/api/prefs").json()["prefs"] == {}
