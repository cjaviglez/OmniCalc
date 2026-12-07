from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from dataclasses import asdict, dataclass
from typing import Dict, List, Optional, Set, Tuple

from fastapi import HTTPException, Request, Response

COOKIE_NAME = "omnicalc_session"
SESSION_TTL_SECONDS = 30 * 24 * 3600  # 30 days

# Sliding-window brute-force rate limiter per client IP
_FAILED_ATTEMPTS: Dict[str, List[float]] = defaultdict(list)
_RATE_WINDOW_SEC = 300
_MAX_ATTEMPTS = 8


@dataclass
class AuthUser:
    sub: str
    email: Optional[str] = None
    name: Optional[str] = None
    picture: Optional[str] = None
    provider: str = "local"  # "google" | "invite" | "local"

    def storage_key(self) -> str:
        raw = (self.email or self.sub or "local").strip().lower()
        if raw in ("local", "invited-user", "api-key-user"):
            return raw
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]

    def to_dict(self) -> dict:
        return asdict(self)


def _get_access_codes() -> List[str]:
    raw = os.environ.get("OMNICALC_ACCESS_CODES", "")
    return [c.strip() for c in raw.split(",") if c.strip()]


def _get_allowed_emails() -> Set[str]:
    raw = os.environ.get("OMNICALC_ALLOWED_EMAILS", "")
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def get_google_client_id() -> str:
    return (
        os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        or os.environ.get("NEXT_PUBLIC_GOOGLE_CLIENT_ID", "").strip()
        or os.environ.get("VITE_GOOGLE_CLIENT_ID", "").strip()
    )


def is_google_enabled() -> bool:
    return bool(get_google_client_id())


def is_google_required() -> bool:
    flag = os.environ.get("OMNICALC_REQUIRE_GOOGLE", "").strip().lower() in ("1", "true", "yes", "on")
    if flag and is_google_enabled():
        return True
    # If Google Client ID + allowed emails are set with no access codes, require Google Sign-In
    if is_google_enabled() and len(_get_allowed_emails()) > 0 and len(_get_access_codes()) == 0:
        return True
    return False


def is_invite_code_enabled() -> bool:
    return len(_get_access_codes()) > 0


def is_protection_enabled() -> bool:
    return is_invite_code_enabled() or is_google_required()


def is_email_required() -> bool:
    return len(_get_allowed_emails()) > 0


def _signing_key() -> bytes:
    explicit = os.environ.get("OMNICALC_ADMIN_SECRET", "").strip()
    if explicit:
        return explicit.encode("utf-8")
    seed = "|".join(_get_access_codes()) + "|" + get_google_client_id() + "::omnicalc-hmac-v2"
    return hashlib.sha256(seed.encode("utf-8")).digest()


def _sign_payload(payload_b64: str) -> str:
    return hmac.new(_signing_key(), payload_b64.encode("ascii"), hashlib.sha256).hexdigest()


def create_session_token(subject: str, profile: Optional[AuthUser] = None) -> str:
    now = int(time.time())
    if profile is not None:
        payload = {
            "sub": profile.sub,
            "email": profile.email,
            "name": profile.name,
            "picture": profile.picture,
            "provider": profile.provider,
            "iat": now,
            "exp": now + SESSION_TTL_SECONDS,
        }
    else:
        payload = {
            "sub": subject,
            "email": subject if "@" in subject else None,
            "name": None,
            "picture": None,
            "provider": "invite",
            "iat": now,
            "exp": now + SESSION_TTL_SECONDS,
        }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii")
    sig = _sign_payload(b64)
    return f"{b64}.{sig}"


def verify_session_profile(token: Optional[str]) -> Optional[AuthUser]:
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
        sub = str(data.get("sub") or "invited-user")
        return AuthUser(
            sub=sub,
            email=data.get("email"),
            name=data.get("name"),
            picture=data.get("picture"),
            provider=str(data.get("provider") or "invite"),
        )
    except Exception:
        return None


def verify_session_token(token: Optional[str]) -> Optional[str]:
    profile = verify_session_profile(token)
    return profile.sub if profile else None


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
    if not is_invite_code_enabled():
        if is_google_required():
            return False, "", "Google Sign-In is required to access this workspace."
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


def _fetch_google_tokeninfo(id_token: str) -> dict:
    """Verify a Google Identity Services ID token via Google's official tokeninfo endpoint."""
    url = "https://oauth2.googleapis.com/tokeninfo?" + urllib.parse.urlencode({"id_token": id_token})
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")[:200]
        raise ValueError(f"Google token verification failed (HTTP {exc.code}): {detail}") from exc


def verify_google_id_token(
    request: Request,
    credential: str,
) -> Tuple[bool, Optional[AuthUser], str]:
    """
    Verify Google Sign-In ID token, enforce audience/expiry/email_verified, and check optional email allowlist.
    """
    client_id = get_google_client_id()
    if not client_id:
        return False, None, "Google Sign-In is not configured on the server (set GOOGLE_CLIENT_ID)."

    ip = _client_ip(request)
    _check_rate_limit(ip)

    token = (credential or "").strip()
    if not token:
        _record_failure(ip)
        return False, None, "Missing Google credential token."

    try:
        info = _fetch_google_tokeninfo(token)
    except Exception as exc:
        _record_failure(ip)
        return False, None, str(exc)

    aud = str(info.get("aud") or "").strip()
    if not hmac.compare_digest(aud, client_id):
        _record_failure(ip)
        return False, None, "Google token audience mismatch."

    email_verified = str(info.get("email_verified") or "").lower() == "true"
    email = str(info.get("email") or "").strip().lower()
    if not email or not email_verified:
        _record_failure(ip)
        return False, None, "Your Google account must have a verified email address."

    exp = int(info.get("exp") or 0)
    if exp and exp < int(time.time()):
        _record_failure(ip)
        return False, None, "Google sign-in token expired. Please try again."

    # Super Protection: enforce explicit email allowlist when configured
    allowed_emails = _get_allowed_emails()
    if allowed_emails and email not in allowed_emails:
        _record_failure(ip)
        return False, None, f"{email} is not on the approved access list for this OmniCalc workspace."

    _FAILED_ATTEMPTS.pop(ip, None)
    user = AuthUser(
        sub=email,
        email=email,
        name=str(info.get("name") or email.split("@")[0]),
        picture=str(info.get("picture") or "") or None,
        provider="google",
    )
    return True, user, ""


def set_session_cookie(
    response: Response,
    request: Request,
    subject: str,
    profile: Optional[AuthUser] = None,
) -> None:
    token = create_session_token(subject, profile=profile)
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


def get_session_profile(request: Request) -> Optional[AuthUser]:
    """Return the signed-in user profile if a valid session cookie exists (even in open mode)."""
    cookie_token = request.cookies.get(COOKIE_NAME)
    profile = verify_session_profile(cookie_token)
    if profile:
        return profile

    hdr_code = (request.headers.get("x-access-code") or "").strip()
    if hdr_code and is_invite_code_enabled() and not is_email_required():
        if any(hmac.compare_digest(hdr_code, vc) for vc in _get_access_codes()):
            return AuthUser(sub="api-key-user", provider="invite")
    return None


def get_authenticated_user(request: Request) -> Optional[str]:
    profile = get_session_profile(request)
    if profile:
        return profile.sub
    if not is_protection_enabled():
        return "local"
    return None


def get_effective_user(request: Request) -> AuthUser:
    """Return authenticated AuthUser for history/prefs storage (or local profile when open)."""
    profile = get_session_profile(request)
    if profile:
        return profile
    if not is_protection_enabled():
        return AuthUser(sub="local", provider="local")
    raise HTTPException(
        status_code=401,
        detail="Authentication required. Please sign in to continue.",
    )


def require_access(request: Request) -> str:
    """FastAPI dependency enforcing private access protection on all compute/OCR/history routes."""
    user = get_authenticated_user(request)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Private access required. Please sign in to continue.",
        )
    return user
