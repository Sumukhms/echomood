import hashlib
from home_speed import measure
import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from flask import Blueprint, g, jsonify, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address


ISSUER = "echomood-api"
AUDIENCE = "echomood-web"
SESSION_DURATION = timedelta(hours=8)
PUBLIC_API = {"health_check", "proxy_audio", "account.register", "account.login", "account.reset_password",
              "operations.visit"}


def credentials():
    payload = request.get_json(silent=True)
    return payload if isinstance(payload, dict) else {}


def field(payload, name):
    value = payload.get(name)
    return value if isinstance(value, str) else ""


def account_key():
    return "account:" + field(credentials(), "username").strip().casefold()[:256]


def failure(message, status):
    return jsonify(success=False, message=message), status


def recovery_digest(code):
    return hashlib.sha256(code.encode()).hexdigest()


def configure_account_auth(app, users):
    signing_key = os.environ.get("JWT_SECRET", "").encode()
    if len(signing_key) < 32:
        raise RuntimeError("Set JWT_SECRET to a randomly generated secret of at least 32 bytes.")

    limiter = Limiter(
        get_remote_address,
        # In memory: the server is one process (gunicorn -w 1), and storing counters in a
        # remote MongoDB added several ~0.2 s round trips to every rate-limited request.
        # Set RATELIMIT_STORAGE_URI only if you run several processes.
        storage_uri=os.getenv("RATELIMIT_STORAGE_URI") or "memory://",
        key_prefix="echomood-auth",
    )
    routes = Blueprint("account", __name__, url_prefix="/api/auth")

    def session_response(username, version, **extra):
        now = datetime.now(timezone.utc)
        token = jwt.encode({
            "sub": username, "ver": version, "iss": ISSUER, "aud": AUDIENCE,
            "iat": now, "exp": now + SESSION_DURATION,
        }, signing_key, algorithm="HS256")
        return jsonify(success=True, user={"username": username}, token=token, **extra)

    @app.before_request
    def authenticate_api():
        if (request.endpoint is None or request.method == "OPTIONS"
                or not request.path.startswith("/api/") or request.endpoint in PUBLIC_API):
            return
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        if scheme.lower() != "bearer" or not token:
            return failure("Sign in to continue.", 401)
        try:
            claims = jwt.decode(
                token, signing_key, algorithms=["HS256"], issuer=ISSUER, audience=AUDIENCE,
                options={"require": ["sub", "ver", "iss", "aud", "iat", "exp"]},
            )
        except jwt.InvalidTokenError:
            return failure("Your session has expired or is invalid. Sign in again.", 401)
        account = measure("account", users.session_account, claims["sub"])
        version = account.get("auth_version", "0") if account else None
        if version is None or version != claims["ver"]:
            return failure("Your session has expired or is invalid. Sign in again.", 401)
        g.username = claims["sub"]
        g.auth_version = version
        g.account = account

    @app.after_request
    def disable_account_caching(response):
        if request.path.startswith("/api/") and request.endpoint not in {"health_check", "proxy_audio"}:
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(429)
    def rate_limit_reached(error):
        response = error.get_response()
        response.set_data(app.json.dumps({"success": False, "message": "Too many attempts. Try again later."}))
        response.mimetype = "application/json"
        return response

    @routes.post("/register")
    @limiter.limit("5 per hour")
    def register():
        payload = credentials()
        username = field(payload, "username").strip()
        password = field(payload, "password")
        if not 1 <= len(username) <= 128 or any(ord(char) < 32 for char in username):
            return failure("Enter a username of 1 to 128 characters.", 400)
        if not 15 <= len(password) <= 128:
            return failure("Use a password of 15 to 128 characters.", 400)
        code = secrets.token_urlsafe(32)
        if not users.register_user(username, password, recovery_digest(code)):
            return failure("Username already exists.", 409)
        return session_response(username, "0", recovery_code=code)

    @routes.post("/login")
    @limiter.limit("30 per minute")
    @limiter.limit("10 per 15 minutes", key_func=account_key, deduct_when=lambda response: response.status_code == 401)
    def login():
        payload = credentials()
        username = field(payload, "username").strip()
        password = field(payload, "password")
        if not username or not password:
            return failure("Username and password are required.", 400)
        user = users.verify_user(username, password)
        if not user:
            return failure("Invalid username or password.", 401)
        return session_response(username, user.get("auth_version", "0"))

    @routes.post("/reset_password")
    @limiter.limit("10 per hour")
    @limiter.limit("10 per hour", key_func=account_key, deduct_when=lambda response: response.status_code == 401)
    def reset_password():
        payload = credentials()
        username = field(payload, "username").strip()
        code = field(payload, "recovery_code").strip()
        password = field(payload, "password")
        if not username or not code:
            return failure("Username and recovery code are required.", 400)
        if not 15 <= len(password) <= 128:
            return failure("Use a password of 15 to 128 characters.", 400)
        if not users.reset_password(username, password, recovery_digest(code)):
            return failure("Invalid username or recovery code.", 401)
        return jsonify(success=True, message="Password reset. Sign in with your new password.")

    @routes.post("/recovery_code")
    @limiter.limit("10 per hour", key_func=lambda: g.username, exempt_when=lambda: request.method == "OPTIONS")
    def issue_recovery_code():
        if not users.verify_user(g.username, field(credentials(), "password")):
            return failure("Incorrect password.", 403)
        code = secrets.token_urlsafe(32)
        if not users.set_recovery_code(g.username, g.auth_version, recovery_digest(code)):
            return failure("Your session has expired or is invalid. Sign in again.", 401)
        return jsonify(success=True, recovery_code=code)

    limiter.init_app(app)
    app.register_blueprint(routes)
    return limiter
