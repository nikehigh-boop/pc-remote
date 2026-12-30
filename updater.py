"""Self-update: keeps this PC on the latest PC Remote from GitHub.

- agent.py checks GitHub every 30 minutes (and shortly after start). When there's
  a newer version it fast-forwards this folder (never overwrites your own edits
  or config.json), installs any new Python packages, and restarts itself.
- server.py notices the new code on disk and restarts itself too.

Turn it off by adding  "auto_update": false  to config.json.
Everything it does is written to update.log in this folder.
"""
import os
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG = HERE / "update.log"
IS_WIN = sys.platform == "win32"
NO_WINDOW = 0x08000000 if IS_WIN else 0          # CREATE_NO_WINDOW: no console flashes
DETACHED = 0x00000008 if IS_WIN else 0           # DETACHED_PROCESS

CHECK_EVERY = float(os.environ.get("PCR_UPDATE_INTERVAL", 30 * 60))
FIRST_CHECK = float(os.environ.get("PCR_UPDATE_FIRST", 90))
WATCH_EVERY = float(os.environ.get("PCR_WATCH_INTERVAL", 60))

# Never let a background git call pop up a sign-in window or wait for typing.
GIT_ENV = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never")


def log(msg):
    try:
        if LOG.exists() and LOG.stat().st_size > 200_000:
            LOG.write_text(LOG.read_text("utf-8", "ignore")[-50_000:], "utf-8")
        with LOG.open("a", encoding="utf-8") as f:
            f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S}  {Path(sys.argv[0]).name}: {msg}\n")
    except Exception:
        pass


def _git(*args, timeout=60):
    try:
        r = subprocess.run(["git", "-C", str(HERE), *args], capture_output=True, text=True,
                           timeout=timeout, env=GIT_ENV, creationflags=NO_WINDOW)
        return r.returncode, r.stdout.strip(), r.stderr.strip()
    except Exception as e:  # git not installed, timeout, ...
        return 1, "", str(e)


def head():
    rc, out, _ = _git("rev-parse", "HEAD")
    return out if rc == 0 else None


def is_repo():
    return (HERE / ".git").exists()


def startup_delay():
    """After an auto-restart, give the old process a moment to let go of its port."""
    d = os.environ.pop("PCR_RESTART_DELAY", "")
    if d:
        time.sleep(float(d))


def restart():
    """Start a fresh copy of this program (same Python, same arguments) and exit."""
    env = dict(os.environ, PCR_RESTART_DELAY="3")
    subprocess.Popen([sys.executable, *sys.argv], cwd=str(HERE), env=env,
                     creationflags=DETACHED | NO_WINDOW, close_fds=True)
    os._exit(0)


def pull_latest():
    """Fetch from GitHub and fast-forward if there's something new. True if code changed."""
    rc, _, err = _git("fetch", "-q", "origin", timeout=120)
    if rc:
        log(f"couldn't reach GitHub: {err[:200]}")
        return False
    rc, branch, _ = _git("rev-parse", "--abbrev-ref", "HEAD")
    upstream = f"origin/{branch if rc == 0 and branch not in ('', 'HEAD') else 'main'}"
    rc, behind, _ = _git("rev-list", "--count", f"HEAD..{upstream}")
    if rc or behind in ("", "0"):
        return False
    old = head() or "?"
    _, changed, _ = _git("diff", "--name-only", "HEAD", upstream)
    rc, _, err = _git("merge", "--ff-only", "-q", upstream)
    if rc:
        log(f"update available but skipped (files edited on this PC?): {err[:200]}")
        return False
    log(f"updated {old[:7]} -> {(head() or '?')[:7]}")
    if "requirements.txt" in changed.split():
        r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check",
                            "-r", str(HERE / "requirements.txt")], creationflags=NO_WINDOW,
                           capture_output=True, text=True, timeout=900)
        log("installed new packages" if r.returncode == 0 else f"package install failed: {r.stderr[-300:]}")
    return True


def auto_update(cfg):
    """Background thread: check GitHub regularly and update this folder."""
    if not cfg.get("auto_update", True) or not is_repo():
        return

    def loop():
        time.sleep(FIRST_CHECK)
        while True:
            try:
                pull_latest()   # watch_for_new_code() below restarts us if it changed anything
            except Exception as e:
                log(f"update error: {e}")
            time.sleep(CHECK_EVERY)

    threading.Thread(target=loop, daemon=True, name="auto-update").start()


def watch_for_new_code():
    """Background thread: restart this program when the code on disk changes."""
    start = head()
    if not start:
        return

    def loop():
        while True:
            time.sleep(WATCH_EVERY)
            h = head()
            if h and h != start:
                log(f"new version {h[:7]} on disk, restarting")
                restart()

    threading.Thread(target=loop, daemon=True, name="code-watch").start()
