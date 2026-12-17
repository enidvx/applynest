
import os
import re
import sqlite3
from pathlib import Path
from functools import wraps

from flask import (
    Flask, jsonify, request, session, send_file, abort
)
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.middleware.proxy_fix import ProxyFix

BASE_DIR = Path(__file__).resolve().parent
INSTANCE_DIR = BASE_DIR / "instance"
DB_PATH = INSTANCE_DIR / "applynest.sqlite3"

INSTANCE_DIR.mkdir(parents=True, exist_ok=True)

app = Flask(
    __name__,
    static_folder=str(BASE_DIR / "static"),
    static_url_path="/jobboard/static"
)

app.config.update(
    SECRET_KEY=os.environ.get("APPLYNEST_SECRET_KEY"),
    SESSION_COOKIE_NAME="applynest_session",
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "true").lower() == "true",
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_PATH="/jobboard/",
    PERMANENT_SESSION_LIFETIME=60 * 60 * 24 * 7,
    MAX_CONTENT_LENGTH=1 * 1024 * 1024,
)

if not app.config["SECRET_KEY"]:
    raise RuntimeError("Set APPLYNEST_SECRET_KEY in the environment.")

app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    with db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                company TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Wishlist',
                location TEXT NOT NULL DEFAULT '',
                url TEXT NOT NULL DEFAULT '',
                applied_date TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_jobs_user
            ON jobs(user_id);
        """)


init_db()

STATUSES = {"Wishlist", "Applied", "Interview", "Offer", "Rejected"}


def api_error(message, status=400):
    return jsonify({"error": message}), status


def csrf_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        supplied = request.headers.get("X-CSRF-Token", "")
        expected = session.get("csrf_token", "")
        if not expected or not supplied or supplied != expected:
            return api_error("Invalid or missing CSRF token.", 403)
        return fn(*args, **kwargs)
    return wrapper


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not session.get("user_id"):
            return api_error("Authentication required.", 401)
        return fn(*args, **kwargs)
    return wrapper


def job_payload(data, existing=None):
    data = data or {}
    result = {}

    for field in ("title", "company", "status", "location",
                  "url", "applied_date", "notes"):
        value = data.get(field, getattr(existing, field, "") if existing else "")
        if not isinstance(value, str):
            raise ValueError(f"{field} must be text.")
        result[field] = value.strip()

    if not result["title"] or not result["company"]:
        raise ValueError("Job title and company are required.")

    if result["status"] not in STATUSES:
        raise ValueError("Invalid job status.")

    if len(result["title"]) > 200 or len(result["company"]) > 200:
        raise ValueError("Title or company is too long.")

    if len(result["notes"]) > 10000:
        raise ValueError("Notes are too long.")

    if result["url"] and not re.match(r"^https?://", result["url"], re.I):
        raise ValueError("URL must start with http:// or https://.")

    return result


def row_to_dict(row):
    return {key: row[key] for key in row.keys()}


@app.get("/jobboard/")
def index():
    return send_file(BASE_DIR / "index.html")


@app.get("/jobboard")
def redirect_to_slash():
    from flask import redirect
    return redirect("/jobboard/", code=301)


@app.get("/jobboard/api/session")
def session_info():
    import secrets

    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)

    user = None
    if session.get("user_id"):
        user = {"id": session["user_id"], "username": session["username"]}

    return jsonify({
        "user": user,
        "csrf_token": session["csrf_token"]
    })


@app.post("/jobboard/api/register")
@csrf_required
def register():
    data = request.get_json(silent=True) or {}
    username = str(data.get("username", "")).strip()
    password = data.get("password", "")

    if not re.fullmatch(r"[A-Za-z0-9_.-]{3,32}", username):
        return api_error(
            "Username must be 3–32 characters: letters, numbers, dot, dash or underscore."
        )

    if not isinstance(password, str) or len(password) < 12:
        return api_error("Password must be at least 12 characters.")

    if len(password) > 256:
        return api_error("Password is too long.")

    try:
        with db() as conn:
            cursor = conn.execute(
                "INSERT INTO users (username, password_hash) VALUES (?, ?)",
                (username, generate_password_hash(password))
            )
            user_id = cursor.lastrowid
    except sqlite3.IntegrityError:
        return api_error("That username is already registered.", 409)

    session.clear()
    import secrets
    session["user_id"] = user_id
    session["username"] = username
    session["csrf_token"] = secrets.token_urlsafe(32)
    session.permanent = True

    return jsonify({
        "user": {"id": user_id, "username": username},
        "csrf_token": session["csrf_token"]
    }), 201


@app.post("/jobboard/api/login")
@csrf_required
def login():
    data = request.get_json(silent=True) or {}
    username = str(data.get("username", "")).strip()
    password = data.get("password", "")

    with db() as conn:
        user = conn.execute(
            "SELECT id, username, password_hash FROM users WHERE username = ?",
            (username,)
        ).fetchone()

    if not user or not isinstance(password, str) or not check_password_hash(
        user["password_hash"], password
    ):
        return api_error("Invalid username or password.", 401)

    session.clear()
    import secrets
    session["user_id"] = user["id"]
    session["username"] = user["username"]
    session["csrf_token"] = secrets.token_urlsafe(32)
    session.permanent = True

    return jsonify({
        "user": {"id": user["id"], "username": user["username"]},
        "csrf_token": session["csrf_token"]
    })


@app.post("/jobboard/api/logout")
@csrf_required
def logout():
    session.clear()
    return jsonify({"ok": True})


@app.get("/jobboard/api/jobs")
@login_required
def list_jobs():
    with db() as conn:
        rows = conn.execute(
            """SELECT id, title, company, status, location, url,
                      applied_date, notes, created_at, updated_at
               FROM jobs WHERE user_id = ?
               ORDER BY updated_at DESC, id DESC""",
            (session["user_id"],)
        ).fetchall()

    return jsonify({"jobs": [row_to_dict(row) for row in rows]})


@app.post("/jobboard/api/jobs")
@login_required
@csrf_required
def create_job():
    try:
        values = job_payload(request.get_json(silent=True))
    except ValueError as exc:
        return api_error(str(exc))

    with db() as conn:
        cursor = conn.execute(
            """INSERT INTO jobs
               (user_id, title, company, status, location, url, applied_date, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                session["user_id"], values["title"], values["company"],
                values["status"], values["location"], values["url"],
                values["applied_date"], values["notes"]
            )
        )
        row = conn.execute(
            "SELECT * FROM jobs WHERE id = ? AND user_id = ?",
            (cursor.lastrowid, session["user_id"])
        ).fetchone()

    return jsonify({"job": row_to_dict(row)}), 201


@app.put("/jobboard/api/jobs/<int:job_id>")
@login_required
@csrf_required
def update_job(job_id):
    with db() as conn:
        existing = conn.execute(
            "SELECT * FROM jobs WHERE id = ? AND user_id = ?",
            (job_id, session["user_id"])
        ).fetchone()

        if not existing:
            return api_error("Job not found.", 404)

        try:
            values = job_payload(request.get_json(silent=True), existing)
        except ValueError as exc:
            return api_error(str(exc))

        conn.execute(
            """UPDATE jobs SET title=?, company=?, status=?, location=?,
               url=?, applied_date=?, notes=?, updated_at=CURRENT_TIMESTAMP
               WHERE id=? AND user_id=?""",
            (
                values["title"], values["company"], values["status"],
                values["location"], values["url"], values["applied_date"],
                values["notes"], job_id, session["user_id"]
            )
        )

        row = conn.execute(
            "SELECT * FROM jobs WHERE id = ? AND user_id = ?",
            (job_id, session["user_id"])
        ).fetchone()

    return jsonify({"job": row_to_dict(row)})


@app.delete("/jobboard/api/jobs/<int:job_id>")
@login_required
@csrf_required
def delete_job(job_id):
    with db() as conn:
        cursor = conn.execute(
            "DELETE FROM jobs WHERE id = ? AND user_id = ?",
            (job_id, session["user_id"])
        )

    if cursor.rowcount == 0:
        return api_error("Job not found.", 404)

    return jsonify({"ok": True})


@app.get("/jobboard/api/health")
def health():
    return jsonify({"status": "ok"})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8000)
