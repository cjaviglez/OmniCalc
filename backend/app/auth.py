from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from collections import defaultdict
from typing import Dict, List, Optional, Set, Tuple

from fastapi import HTTPException, Request, Response

COOKIE_NAME = "omnicalc_session"
SESSION_TTL_SECONDS = 7 * 24 * 3600  # 7 days

# Simple in-memory sliding-window rate limiter per client IP
_FAILED_ATTEMPTS: Dict[str, List[float]] = defaultdict(list)
_RATE_WINDOW_SEC = 300
_MAX_ATTEMPTS = 8


def _get_access_codes() -> List[str]:
    raw = os.environ.get("OMNICALC_ACCESS_CODES", "")
    return [c.strip() for c in raw.split(",") if c.strip()]


def _get_allowed_emails() -> Set[str]:
    raw = os.environ.get("OMNICALC_ALLOWED_EMAILS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def is_protection_enabled() -> bool:
    return len(_get_access_codes()) > 0


def is_email_required() -> bool:
    return len(_get_allowed_emails()) > 0


def _signing_key() -> bytes:
    explicit = os.environ.get("OMNICALC_ADMIN_SECRET", "").strip()
    if explicit:
        return explicit.encode("utf-8")
    # Deterministic fallback derived from configured access codes so stateless serverless works with 1 env var
    seed = "|".join(_get_access_codes()) + "::omnicalc-hmac-v1"
    return hashlib.sha256(seed.encode("utf-8")).digest()


def _sign_payload(payload_b64: str) -> str:
    return hmac.new(_signing_key(), payload_b64.encode("ascii"), hashlib.sha256).hexdigest()


def create_session_token(subject: str) -> str:
    payload = {
        "sub": subject,
        "exp": int(time.time()) + SESSION_TTL_SECONDS,
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii")
    sig = _sign_payload(b64)
    return f"{b64}.{sig}"


def verify_session_token(token: Optional[str]) -> Optional[str]:
    if not token or "." not in token:
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    b64, sig = parts
    expected = _sign_payload(b64)
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        data = json.loads(base64.urlsafe_b64decode(b64.encode("ascii")).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        return str(data.get("sub") or "invited-user")
    except Exception:
        return None


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _check_rate_limit(ip: str) -> None:
    now = time.time()
    recent = [t for t in _FAILED_ATTEMPTS[ip] if now - t < _RATE_WINDOW_SEC]
    _FAILED_ATTEMPTS[ip] = recent
    if len(recent) >= _MAX_ATTEMPTS:
        raise HTTPException(
            status_code=429,
            detail="Too many invalid access attempts. Please wait 5 minutes and try again.",
        )


def _record_failure(ip: str) -> None:
    _FAILED_ATTEMPTS[ip].append(time.time())


def verify_credentials(
    request: Request,
    access_code: str,
    email: Optional[str] = None,
) -> Tuple[bool, str, str]:
    """
    Validate invite code and optional email allowlist using constant-time comparison.
    Returns (ok, subject, error_message).
    """
    if not is_protection_enabled():
        return True, "local", ""

    ip = _client_ip(request)
    _check_rate_limit(ip)

    submitted_code = (access_code or "").strip()
    valid_codes = _get_access_codes()
    code_ok = any(hmac.compare_digest(submitted_code, vc) for vc in valid_codes)

    allowed_emails = _get_allowed_emails()
    normalized_email = (email or "").strip().lower()
    if allowed_emails:
        if not normalized_email or normalized_email not in allowed_emails:
            _record_failure(ip)
            return False, "", "This email is not on the approved invite list."

    if not code_ok:
        _record_failure(ip)
        return False, "", "Invalid access code. Ask the owner for an invite code."

    _FAILED_ATTEMPTS.pop(ip, None)
    subject = normalized_email or "invited-user"
    return True, subject, ""


def set_session_cookie(response: Response, request: Request, subject: str) -> None:
    token = create_session_token(subject)
    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto", "").lower() == "https"
    )
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=is_https,
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=COOKIE_NAME, path="/")


def get_authenticated_user(request: Request) -> Optional[str]:
    if not is_protection_enabled():
        return "local"

    # 1. Check HttpOnly signed session cookie
    cookie_token = request.cookies.get(COOKIE_NAME)
    user = verify_session_token(cookie_token)
    if user:
        return user

    # 2. Optional direct header check for programmatic API access
    hdr_code = (request.headers.get("x-access-code") or "").strip()
    if hdr_code and not is_email_required():
        if any(hmac.compare_digest(hdr_code, vc) for vc in _get_access_codes()):
            return "api-key-user"

    return None


def require_access(request: Request) -> str:
    """FastAPI dependency enforcing invite-only private access on all compute/OCR routes."""
    user = get_authenticated_user(request)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Private access required. Please sign in with your invite code.",
        )
    return user
