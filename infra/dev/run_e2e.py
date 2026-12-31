"""One-command Playwright E2E harness for MIREX.

Starts a project-local embedded Postgres, applies migrations, seeds demo data,
starts the FastAPI and Next.js production servers, runs Playwright against
system Chrome at 1440x900 and 390x844, then tears everything down.

Usage:
  .venv/Scripts/python.exe infra/dev/run_e2e.py
  .venv/Scripts/python.exe infra/dev/run_e2e.py --project=desktop-chrome
  .venv/Scripts/python.exe infra/dev/run_e2e.py --build
"""
from __future__ import annotations

import argparse
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
API_DIR = REPO_ROOT / "apps" / "api"
WEB_DIR = REPO_ROOT / "apps" / "web"
VENV_PY = Path(sys.executable)


def _port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) != 0


def _wait_http(url: str, timeout: float = 120.0, proc: subprocess.Popen | None = None) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if proc is not None and proc.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status < 500:
                    return True
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError):
            time.sleep(0.5)
    return False


def _stop_proc(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
    else:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()


def _tail(path: Path, lines: int = 40) -> str:
    try:
        content = path.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(content[-lines:])
    except OSError:
        return "(no log)"


def main() -> int:
    parser = argparse.ArgumentParser(description="MIREX E2E orchestrator")
    parser.add_argument("--project", default=None, help="Playwright project (desktop-chrome or mobile-chrome)")
    parser.add_argument("--build", action="store_true", help="force a fresh Next.js production build")
    parser.add_argument("--no-build", action="store_true", help="fail if the E2E Next.js build is missing instead of building")
    parser.add_argument("--ui", action="store_true", help="open Playwright UI mode")
    args, extra = parser.parse_known_args()

    web_port = int(os.environ.get("E2E_WEB_PORT", "3100"))
    # Keep the production bundle isolated from a developer `next dev` server
    # on the same machine, which otherwise rewrites apps/web/.next.
    web_dist_dir = os.environ.get("E2E_NEXT_DIST_DIR", ".next-e2e")
    for port in (8000, web_port):
        if not _port_free(port):
            print(f"Port {port} is already in use. Stop the process using it and retry.", file=sys.stderr)
            return 2

    os.environ["npm_config_cache"] = str(REPO_ROOT / ".cache" / "npm")
    os.environ["PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD"] = "1"

    # 1. Embedded Postgres
    from embedded_postgres import get_server

    pgdata = REPO_ROOT / ".pgdata" / "e2e"
    pgdata.parent.mkdir(parents=True, exist_ok=True)
    server = get_server(pgdata, cleanup_mode="stop")
    uri = server.get_uri()

    storage_dir = REPO_ROOT / ".data" / "e2e-objects"
    if storage_dir.exists():
        shutil.rmtree(storage_dir, ignore_errors=True)
    storage_dir.mkdir(parents=True, exist_ok=True)
    (REPO_ROOT / ".data").mkdir(parents=True, exist_ok=True)

    os.environ.update(
        {
            "DATABASE_URL": uri,
            "APP_ENV": "development",
            "OTP_DEV_MODE": "true",
            "STORAGE_BACKEND": "local",
            "LOCAL_STORAGE_DIR": ".data/e2e-objects",
            "API_PUBLIC_URL": "http://localhost:8000",
            "WEB_ORIGIN": f"http://localhost:{web_port}",
            "NEXT_PUBLIC_API_URL": "http://localhost:8000",
            "NEXT_DIST_DIR": web_dist_dir,
            "JWT_SECRET": "e2e-jwt-secret-long-enough-for-local-testing-1234567890",
            "OTP_PEPPER": "e2e-otp-pepper-long-enough",
            "SEED_MEDIATOR_PASSWORD": "Mediator#12345",
            "SEED_ADMIN_PASSWORD": "Admin#12345",
            # ₹0 auth: Google OAuth (guarded dev double locally) primary + Email OTP fallback; SMS OTP dormant.
            "AUTH_ENABLE_GOOGLE_OAUTH": "true",
            "AUTH_ENABLE_EMAIL_OTP": "true",
            "AUTH_ENABLE_SMS_OTP": "false",
            "AUTH_GOOGLE_DEV_MODE": "true",
            "AUTH_GOOGLE_DEV_EMAIL": "google-demo@mirex.test",
            "AUTH_GOOGLE_DEV_SUB": "e2e-google-sub-001",
            "AUTH_GOOGLE_DEV_NAME": "Google Demo Buyer",
            "GOOGLE_CLIENT_ID": "e2e-dev-google-client-id",
            "GOOGLE_CLIENT_SECRET": "e2e-dev-google-client-secret",
            "GOOGLE_REDIRECT_URI": "http://localhost:8000/api/auth/buyer/google/callback",
            "E2E_MANAGED_SERVERS": "1",
            "E2E_WEB_PORT": str(web_port),
            "E2E_BASE_URL": f"http://localhost:{web_port}",
            "PYTHONPATH": f"{API_DIR}{os.pathsep}{REPO_ROOT}",
        }
    )

    sys.path.insert(0, str(REPO_ROOT))
    sys.path.insert(0, str(API_DIR))
    from app.config import get_settings

    get_settings.cache_clear()
    from app.db import apply_migrations, connect
    from infra.seed.seed_demo import seed

    with connect(uri) as conn:
        apply_migrations(conn)
        seed(conn, reset=True)
    print(f"[e2e] embedded Postgres ready at {uri}")

    api_log = (REPO_ROOT / ".data" / "e2e-api.log").open("w", encoding="utf-8")
    web_log = (REPO_ROOT / ".data" / "e2e-web.log").open("w", encoding="utf-8")
    api_proc: subprocess.Popen | None = None
    web_proc: subprocess.Popen | None = None

    try:
        # 2. Build web if needed
        build_dir = WEB_DIR / web_dist_dir
        build_id = build_dir / "BUILD_ID"
        if args.build or not build_id.exists():
            if args.no_build:
                print(f"apps/web/{web_dist_dir} is missing. Run the E2E harness without --no-build first.", file=sys.stderr)
                return 2
            print("[e2e] building Next.js production bundle…")
            if os.name == "nt":
                build_cmd = ["cmd", "/c", "npm", "run", "build"]
            else:
                build_cmd = ["npm", "run", "build"]
            res = subprocess.run(build_cmd, cwd=str(WEB_DIR), env=os.environ.copy())
            if res.returncode != 0:
                print("[e2e] Next.js build failed", file=sys.stderr)
                return res.returncode
            build_id = build_dir / "BUILD_ID"

        # 3. Start API
        env = os.environ.copy()
        api_proc = subprocess.Popen(
            [str(VENV_PY), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000", "--log-level", "warning"],
            cwd=str(API_DIR),
            env=env,
            stdout=api_log,
            stderr=subprocess.STDOUT,
        )
        if not _wait_http("http://127.0.0.1:8000/api/health", timeout=90, proc=api_proc):
            print("[e2e] API failed to become healthy. Log tail:\n" + _tail(REPO_ROOT / ".data" / "e2e-api.log"), file=sys.stderr)
            return 3
        print("[e2e] API healthy on http://127.0.0.1:8000")

        # 4. Start web
        if os.name == "nt":
            web_cmd = ["cmd", "/c", "npm", "run", "start", "--", "-p", str(web_port)]
        else:
            web_cmd = ["npm", "run", "start", "--", "-p", str(web_port)]
        web_proc = subprocess.Popen(web_cmd, cwd=str(WEB_DIR), env=env, stdout=web_log, stderr=subprocess.STDOUT)
        if not _wait_http(f"http://127.0.0.1:{web_port}/login", timeout=90, proc=web_proc):
            print("[e2e] Web server failed to become healthy. Log tail:\n" + _tail(REPO_ROOT / ".data" / "e2e-web.log"), file=sys.stderr)
            return 4
        print(f"[e2e] Web healthy on http://127.0.0.1:{web_port}")

        # 5. Run Playwright with system Chrome (channel: chrome) — no browser download.
        node = shutil.which("node") or "node"
        cli = REPO_ROOT / "node_modules" / "@playwright" / "test" / "cli.js"
        cmd = [node, str(cli), "test"]
        if args.project:
            cmd.append(f"--project={args.project}")
        if args.ui:
            cmd.append("--ui")
        cmd.extend(extra)
        print("[e2e] running:", " ".join(cmd))
        res = subprocess.run(cmd, cwd=str(REPO_ROOT), env=env)
        print(f"[e2e] Playwright exited with code {res.returncode}")
        return res.returncode
    finally:
        _stop_proc(web_proc)
        _stop_proc(api_proc)
        api_log.close()
        web_log.close()
        try:
            server._cleanup()
        except Exception:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
