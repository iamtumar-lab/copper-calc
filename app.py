"""
Copper concentrate value calculator — web server.

Serves the single-page calculator and stores every calculation in a private
SQLite database. Stored data is never returned to ordinary visitors; it can be
read only through the /admin endpoints with ADMIN_TOKEN.
"""
import csv
import hmac
import io
import json
import os
import sqlite3
import threading
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timezone

from flask import Flask, Response, abort, g, jsonify, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("DATA_DIR", os.path.join(BASE_DIR, "data"))
DB_PATH = os.path.join(DATA_DIR, "calculations.db")
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "")
MAX_BODY = 64 * 1024
RATE_LIMIT = int(os.environ.get("RATE_LIMIT_PER_MIN", "60"))
SHOW_NOTICE = os.environ.get("SHOW_STORAGE_NOTICE", "1") != "0"

os.makedirs(DATA_DIR, exist_ok=True)

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = MAX_BODY

SCHEMA = """
CREATE TABLE IF NOT EXISTS calculations (
    id            TEXT PRIMARY KEY,
    created_at    TEXT NOT NULL,
    session_id    TEXT,
    event         TEXT NOT NULL,
    scenario_name TEXT,
    lang          TEXT,
    cu_pct        REAL,
    au_gpt        REAL,
    ag_gpt        REAL,
    net_usd_dmt   REAL,
    total_usd     REAL,
    inputs_json   TEXT NOT NULL,
    results_json  TEXT
);
CREATE INDEX IF NOT EXISTS idx_calc_created ON calculations(created_at);
"""


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH, timeout=10)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    with sqlite3.connect(DB_PATH) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA)


init_db()

# --- Simple in-memory rate limiting (per client IP, not stored) -------------
_hits = defaultdict(deque)
_hits_lock = threading.Lock()


def client_ip():
    fwd = request.headers.get("X-Forwarded-For", "")
    return fwd.split(",")[0].strip() if fwd else (request.remote_addr or "?")


def rate_limited():
    now = time.time()
    ip = client_ip()
    with _hits_lock:
        q = _hits[ip]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= RATE_LIMIT:
            return True
        q.append(now)
        if len(_hits) > 10000:  # keep memory bounded
            _hits.clear()
    return False


def _num(d, *path):
    cur = d
    for p in path:
        if not isinstance(cur, dict):
            return None
        cur = cur.get(p)
    try:
        return float(cur)
    except (TypeError, ValueError):
        return None


def _clean_str(v, limit):
    if not isinstance(v, str):
        return None
    return v.strip()[:limit] or None


# --- Public routes ------------------------------------------------------------
@app.after_request
def security_headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "same-origin"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; img-src 'self' data:; connect-src 'self'"
    )
    return resp


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/api/config")
def config():
    return jsonify({"storageNotice": SHOW_NOTICE})


@app.get("/healthz")
def health():
    return jsonify({"ok": True})


@app.post("/api/calculations")
def save_calculation():
    if rate_limited():
        return jsonify({"ok": False, "error": "rate_limited"}), 429
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("inputs"), dict):
        return jsonify({"ok": False, "error": "bad_request"}), 400

    event = data.get("event") if data.get("event") in ("calculate", "save_scenario") else "calculate"
    inputs = data["inputs"]
    results = data.get("results") if isinstance(data.get("results"), dict) else None
    row = (
        uuid.uuid4().hex,
        datetime.now(timezone.utc).isoformat(timespec="seconds"),
        _clean_str(data.get("sessionId"), 64),
        event,
        _clean_str(data.get("scenarioName"), 120),
        _clean_str(data.get("lang"), 5),
        _num(inputs, "assays", "cu"),
        _num(inputs, "assays", "au"),
        _num(inputs, "assays", "ag"),
        _num(results or {}, "perDmt", "net"),
        _num(results or {}, "totals", "usd"),
        json.dumps(inputs, ensure_ascii=False),
        json.dumps(results, ensure_ascii=False) if results else None,
    )
    db = get_db()
    db.execute(
        "INSERT INTO calculations (id, created_at, session_id, event, scenario_name, lang,"
        " cu_pct, au_gpt, ag_gpt, net_usd_dmt, total_usd, inputs_json, results_json)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        row,
    )
    db.commit()
    # Only acknowledge; stored data is never echoed back to visitors.
    return jsonify({"ok": True}), 201


# --- Admin (token-protected) -------------------------------------------------
def require_admin():
    if not ADMIN_TOKEN:
        abort(404)
    auth = request.headers.get("Authorization", "")
    token = auth[7:] if auth.startswith("Bearer ") else request.args.get("token", "")
    if not hmac.compare_digest(token.encode(), ADMIN_TOKEN.encode()):
        abort(404)  # do not reveal that the endpoint exists


def _rows(limit=None):
    sql = "SELECT * FROM calculations ORDER BY created_at DESC"
    params = ()
    if limit:
        sql += " LIMIT ?"
        params = (limit,)
    return get_db().execute(sql, params).fetchall()


@app.get("/admin")
def admin_page():
    if not ADMIN_TOKEN:
        abort(404)
    return send_from_directory(app.static_folder, "admin.html")


@app.get("/admin/api/calculations")
def admin_list():
    require_admin()
    limit = min(int(request.args.get("limit", 500)), 5000)
    out = []
    for r in _rows(limit):
        d = dict(r)
        d["inputs"] = json.loads(d.pop("inputs_json"))
        rj = d.pop("results_json")
        d["results"] = json.loads(rj) if rj else None
        out.append(d)
    return jsonify(out)


@app.get("/admin/export.csv")
def admin_csv():
    require_admin()
    buf = io.StringIO()
    w = csv.writer(buf)
    cols = ["created_at", "event", "scenario_name", "session_id", "lang", "cu_pct", "au_gpt",
            "ag_gpt", "net_usd_dmt", "total_usd", "inputs_json", "results_json"]
    w.writerow(cols)
    for r in _rows():
        w.writerow([r[c] for c in cols])
    return Response(
        "﻿" + buf.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=calculations.csv"},
    )


@app.get("/admin/stats")
def admin_stats():
    require_admin()
    db = get_db()
    total = db.execute("SELECT COUNT(*) FROM calculations").fetchone()[0]
    sessions = db.execute("SELECT COUNT(DISTINCT session_id) FROM calculations").fetchone()[0]
    return jsonify({"calculations": total, "sessions": sessions})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 8000)), debug=False)
