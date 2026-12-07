"""Per-user private calculation & photo-scan history + preference persistence.

Supports:
1. Cloud KV (Upstash Redis / Vercel KV via REST API — zero extra dependencies!) for permanent
   cross-device persistence on Vercel serverless deployments.
2. Local SQLite database fallback for local development and persistent servers.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

_MAX_HISTORY_ITEMS = 200
_SQLITE_LOCK = threading.Lock()


def _kv_config() -> Optional[tuple[str, str]]:
    url = (
        os.environ.get("UPSTASH_REDIS_REST_URL", "").strip()
        or os.environ.get("KV_REST_API_URL", "").strip()
    )
    token = (
        os.environ.get("UPSTASH_REDIS_REST_TOKEN", "").strip()
        or os.environ.get("KV_REST_API_TOKEN", "").strip()
    )
    if url and token:
        return url.rstrip("/"), token
    return None


def storage_backend_name() -> str:
    return "cloud-kv" if _kv_config() else "sqlite"


def _kv_command(cmd: list[Any]) -> Any:
    cfg = _kv_config()
    if not cfg:
        return None
    base_url, token = cfg
    req = urllib.request.Request(
        base_url,
        data=json.dumps(cmd).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=6) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return data.get("result")


def _sqlite_path() -> Path:
    explicit = os.environ.get("OMNICALC_DB_PATH", "").strip()
    if explicit:
        return Path(explicit)
    # Prefer repo backend directory locally; fall back to /tmp on read-only serverless FS
    candidate = Path(__file__).resolve().parent.parent / "omnicalc_users.db"
    try:
        candidate.parent.mkdir(parents=True, exist_ok=True)
        with open(candidate, "a", encoding="utf-8"):
            pass
        return candidate
    except OSError:
        return Path("/tmp/omnicalc_users.db")


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(_sqlite_path()), timeout=10)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS user_history (
            id TEXT PRIMARY KEY,
            user_key TEXT NOT NULL,
            latex TEXT NOT NULL,
            exact_latex TEXT,
            decimal_latex TEXT,
            kind TEXT,
            action TEXT,
            source TEXT,
            created_at INTEGER NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_user_history_key_time ON user_history (user_key, created_at DESC)"
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS user_prefs (
            user_key TEXT PRIMARY KEY,
            prefs_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        )
        """
    )
    return conn


def list_history(user_key: str, limit: int = 100) -> List[Dict[str, Any]]:
    capped = max(1, min(limit, _MAX_HISTORY_ITEMS))
    if _kv_config():
        try:
            raw_list = _kv_command(["LRANGE", f"omnicalc:h:{user_key}", 0, capped - 1])
            if isinstance(raw_list, list):
                items = []
                for entry in raw_list:
                    try:
                        items.append(json.loads(entry))
                    except Exception:
                        continue
                return items
        except Exception:
            pass

    with _SQLITE_LOCK:
        conn = _get_conn()
        try:
            rows = conn.execute(
                """
                SELECT id, latex, exact_latex, decimal_latex, kind, action, source, created_at
                FROM user_history
                WHERE user_key = ?
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (user_key, capped),
            ).fetchall()
            return [
                {
                    "id": r[0],
                    "latex": r[1],
                    "exactLatex": r[2],
                    "decimalLatex": r[3],
                    "kind": r[4],
                    "action": r[5],
                    "source": r[6],
                    "createdAt": r[7],
                }
                for r in rows
            ]
        finally:
            conn.close()


def add_history(
    user_key: str,
    latex: str,
    exact_latex: Optional[str] = None,
    decimal_latex: Optional[str] = None,
    kind: Optional[str] = None,
    action: Optional[str] = None,
    source: str = "calculator",
) -> Dict[str, Any]:
    clean_latex = (latex or "").strip()
    now_ms = int(time.time() * 1000)

    # Deduplicate back-to-back identical entries
    existing = list_history(user_key, limit=1)
    if existing and existing[0].get("latex") == clean_latex and existing[0].get("exactLatex") == exact_latex:
        return existing[0]

    item = {
        "id": uuid.uuid4().hex[:14],
        "latex": clean_latex,
        "exactLatex": exact_latex,
        "decimalLatex": decimal_latex,
        "kind": kind or "expression",
        "action": action or "auto",
        "source": source or "calculator",
        "createdAt": now_ms,
    }

    if _kv_config():
        try:
            key = f"omnicalc:h:{user_key}"
            _kv_command(["LPUSH", key, json.dumps(item, separators=(",", ":"))])
            _kv_command(["LTRIM", key, 0, _MAX_HISTORY_ITEMS - 1])
            return item
        except Exception:
            pass

    with _SQLITE_LOCK:
        conn = _get_conn()
        try:
            conn.execute(
                """
                INSERT INTO user_history (id, user_key, latex, exact_latex, decimal_latex, kind, action, source, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item["id"],
                    user_key,
                    item["latex"],
                    item["exactLatex"],
                    item["decimalLatex"],
                    item["kind"],
                    item["action"],
                    item["source"],
                    item["createdAt"],
                ),
            )
            # Keep newest _MAX_HISTORY_ITEMS per user
            conn.execute(
                """
                DELETE FROM user_history
                WHERE user_key = ? AND id NOT IN (
                    SELECT id FROM user_history WHERE user_key = ? ORDER BY created_at DESC LIMIT ?
                )
                """,
                (user_key, user_key, _MAX_HISTORY_ITEMS),
            )
            conn.commit()
        finally:
            conn.close()
    return item


def delete_history_item(user_key: str, item_id: str) -> bool:
    if _kv_config():
        try:
            key = f"omnicalc:h:{user_key}"
            items = list_history(user_key, limit=_MAX_HISTORY_ITEMS)
            kept = [it for it in items if it.get("id") != item_id]
            _kv_command(["DEL", key])
            for it in reversed(kept):
                _kv_command(["LPUSH", key, json.dumps(it, separators=(",", ":"))])
            return len(kept) < len(items)
        except Exception:
            pass

    with _SQLITE_LOCK:
        conn = _get_conn()
        try:
            cur = conn.execute(
                "DELETE FROM user_history WHERE user_key = ? AND id = ?",
                (user_key, item_id),
            )
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def clear_history(user_key: str) -> None:
    if _kv_config():
        try:
            _kv_command(["DEL", f"omnicalc:h:{user_key}"])
            return
        except Exception:
            pass

    with _SQLITE_LOCK:
        conn = _get_conn()
        try:
            conn.execute("DELETE FROM user_history WHERE user_key = ?", (user_key,))
            conn.commit()
        finally:
            conn.close()


def get_user_prefs(user_key: str) -> Dict[str, Any]:
    if _kv_config():
        try:
            raw = _kv_command(["GET", f"omnicalc:p:{user_key}"])
            if isinstance(raw, str) and raw:
                return json.loads(raw)
        except Exception:
            pass

    with _SQLITE_LOCK:
        conn = _get_conn()
        try:
            row = conn.execute(
                "SELECT prefs_json FROM user_prefs WHERE user_key = ?",
                (user_key,),
            ).fetchone()
            if row and row[0]:
                return json.loads(row[0])
        except Exception:
            pass
        finally:
            conn.close()
    return {}


def save_user_prefs(user_key: str, prefs: Dict[str, Any]) -> Dict[str, Any]:
    clean: Dict[str, Any] = {}
    if prefs.get("theme") in ("light", "dark"):
        clean["theme"] = prefs["theme"]
    if prefs.get("angleMode") in ("rad", "deg"):
        clean["angleMode"] = prefs["angleMode"]
    if isinstance(prefs.get("piGrid"), bool):
        clean["piGrid"] = prefs["piGrid"]
    if prefs.get("mode") in ("calculator", "studio"):
        clean["mode"] = prefs["mode"]

    merged = {**get_user_prefs(user_key), **clean}
    serialized = json.dumps(merged, separators=(",", ":"))

    if _kv_config():
        try:
            _kv_command(["SET", f"omnicalc:p:{user_key}", serialized])
            return merged
        except Exception:
            pass

    with _SQLITE_LOCK:
        conn = _get_conn()
        try:
            conn.execute(
                """
                INSERT INTO user_prefs (user_key, prefs_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(user_key) DO UPDATE SET prefs_json = excluded.prefs_json, updated_at = excluded.updated_at
                """,
                (user_key, serialized, int(time.time() * 1000)),
            )
            conn.commit()
        finally:
            conn.close()
    return merged
