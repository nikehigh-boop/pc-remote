"""PC Remote — control this Windows PC from your phone.

Run start.bat (or: python server.py). Then scan the QR code with your phone.
"""
import argparse
import asyncio
import base64
import io
import json
import secrets
import socket
import sys
import time
import webbrowser
from pathlib import Path

from aiohttp import WSMsgType, web

import control
import updater

HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
PUBLIC = HERE / "public"  # the same phone app Vercel serves: one app, every feature
CONFIG_PATH = HERE / "config.json"
ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

DEFAULT_LAUNCHERS = [
    {"name": "Browser", "target": "https://www.google.com"},
    {"name": "YouTube", "target": "https://www.youtube.com"},
    {"name": "Spotify", "target": "spotify:"},
    {"name": "Netflix", "target": "https://www.netflix.com"},
    {"name": "File Explorer", "target": "explorer.exe"},
    {"name": "Task Manager", "target": "taskmgr.exe"},
    {"name": "Settings", "target": "ms-settings:"},
    {"name": "Notepad", "target": "notepad.exe"},
]


def load_config():
    cfg = {}
    if CONFIG_PATH.exists():
        try:
            cfg = json.loads(CONFIG_PATH.read_text("utf-8"))
        except Exception:
            print("config.json could not be read; creating a fresh one.")
    before = json.dumps(cfg, sort_keys=True)
    if not cfg.get("code"):
        cfg["code"] = "".join(secrets.choice(ALPHABET) for _ in range(8))
    cfg.setdefault("port", 8765)
    cfg.setdefault("launchers", DEFAULT_LAUNCHERS)
    if json.dumps(cfg, sort_keys=True) != before:
        CONFIG_PATH.write_text(json.dumps(cfg, indent=2), "utf-8")
    return cfg


CFG = load_config()


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


# ---------------------------------------------------------------- auth
FAILS = {}  # ip -> [count, first_ts]
LOCK_AFTER, LOCK_SECS = 10, 300


def check_code(request):
    ip, now = request.remote, time.time()
    rec = FAILS.get(ip)
    if rec and now - rec[1] >= LOCK_SECS:
        FAILS.pop(ip, None)
        rec = None
    if rec and rec[0] >= LOCK_AFTER:
        return "locked"
    given = request.query.get("k", "").strip().upper().encode("utf-8", "ignore")
    if secrets.compare_digest(given, CFG["code"].encode()):
        FAILS.pop(ip, None)
        return "ok"
    if rec:
        rec[0] += 1
    else:
        FAILS[ip] = [1, now]
    return "bad"


def is_local(request):
    return request.remote in ("127.0.0.1", "::1")


# ---------------------------------------------------------------- handlers
async def index(request):
    return web.FileResponse(PUBLIC / "index.html", headers={"Cache-Control": "no-cache"})


async def api_config(request):
    return web.json_response({"relay": CFG.get("relay", "")}, headers={"Cache-Control": "no-store"})


async def manifest(request):
    k = "".join(c for c in request.query.get("k", "").upper() if c in ALPHABET)[:32]
    return web.json_response({
        "name": "PC Remote",
        "short_name": "PC Remote",
        "start_url": f"/?k={k}" if k else "/",
        "display": "standalone",
        "orientation": "portrait",
        "background_color": "#07080b",
        "theme_color": "#07080b",
        "icons": [
            {"src": "/static/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "/static/icon-512.png", "sizes": "512x512", "type": "image/png"},
        ],
    }, content_type="application/manifest+json")


async def screen(request):
    if check_code(request) != "ok":
        raise web.HTTPUnauthorized()
    try:
        w = max(320, min(2560, int(request.query.get("w", 1280))))
        q = max(20, min(90, int(request.query.get("q", 60))))
    except ValueError:
        w, q = 1280, 60
    data = await asyncio.get_running_loop().run_in_executor(None, control.screenshot_jpeg, w, q)
    return web.Response(body=data, content_type="image/jpeg", headers={"Cache-Control": "no-store"})


def handle(msg, held, monitor_rect=None):
    t = msg.get("t")
    if t == "move":
        control.move(float(msg.get("dx", 0)), float(msg.get("dy", 0)))
    elif t == "scroll":
        control.scroll(float(msg.get("h", 0)), float(msg.get("v", 0)))
    elif t == "click":
        control.click(msg.get("b", "left"), msg.get("n", 1))
    elif t == "down":
        b = msg.get("b", "left")
        control.button(b, True)
        held.add(b)
    elif t == "up":
        b = msg.get("b", "left")
        control.button(b, False)
        held.discard(b)
    elif t == "abs":
        control.move_abs(float(msg["x"]), float(msg["y"]), monitor_rect)
        if msg.get("click"):
            control.click(msg["click"], 1)
    elif t == "key":
        mods = [m for m in msg.get("mods", []) if m in control.MODS]
        control.press(msg.get("k", ""), mods)
    elif t == "text":
        control.type_text(str(msg.get("s", ""))[:2000])
    elif t == "bs":
        control.backspace(msg.get("n", 1))
    elif t == "power":
        if msg.get("a") in ("lock", "screenoff", "sleep", "shutdown", "restart"):
            control.power(msg["a"])
    elif t == "launch":
        i = int(msg.get("i", -1))
        if 0 <= i < len(CFG["launchers"]):
            control.launch(CFG["launchers"][i]["target"])
    elif t == "url":
        u = str(msg.get("u", "")).strip()
        if u and "://" not in u:
            u = "https://" + u
        if u.lower().startswith(("http://", "https://")):
            control.launch(u)


async def ws_handler(request):
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(request)
    status = check_code(request)
    if status != "ok":
        await ws.send_json({"t": "auth", "ok": False, "reason": status})
        await ws.close()
        return ws
    mons = control.get_monitors()
    await ws.send_json({
        "t": "hello",
        "host": socket.gethostname(),
        "launchers": [l["name"] for l in CFG["launchers"]],
        "monitors": [{"w": r[2] - r[0], "h": r[3] - r[1]} for r in mons],
    })
    print(f"  phone connected: {request.remote}")
    held = set()
    screen_task = None
    screen_params = {"w": 1280, "q": 55, "monitor": 0}

    async def screen_loop():
        while True:
            await asyncio.sleep(1 / 8)
            if ws.closed:
                break
            try:
                data = await asyncio.get_running_loop().run_in_executor(
                    None, control.screenshot_jpeg,
                    screen_params["w"], screen_params["q"], screen_params.get("monitor", 0)
                )
                await ws.send_bytes(data)
            except asyncio.CancelledError:
                raise
            except Exception as e:
                print(f"  screen error: {e}")

    try:
        async for m in ws:
            if m.type != WSMsgType.TEXT:
                continue
            try:
                msg = json.loads(m.data)
                t = msg.get("t")
                if t == "ping":
                    await ws.send_json({"t": "pong", "id": msg.get("id")})
                elif t == "screen_start":
                    screen_params["w"] = int(msg.get("w", 1280))
                    screen_params["q"] = int(msg.get("q", 55))
                    screen_params["monitor"] = min(int(msg.get("monitor", 0)), len(mons) - 1)
                    if screen_task is None or screen_task.done():
                        screen_task = asyncio.create_task(screen_loop())
                elif t == "screen_stop":
                    if screen_task and not screen_task.done():
                        screen_task.cancel()
                    screen_task = None
                else:
                    mon_i = screen_params.get("monitor", 0)
                    mon_rect = mons[mon_i] if mon_i < len(mons) else mons[0]
                    handle(msg, held, mon_rect)
            except Exception as e:
                print("  bad message:", e)
    finally:
        if screen_task and not screen_task.done():
            screen_task.cancel()
        for b in list(held):  # never leave a mouse button stuck down
            control.button(b, False)
        print(f"  phone disconnected: {request.remote}")
    return ws


def phone_url():
    return f"http://{lan_ip()}:{CFG['port']}/?k={CFG['code']}"


async def pair_page(request):
    if not is_local(request):
        raise web.HTTPForbidden()
    import qrcode
    url = phone_url()
    buf = io.BytesIO()
    qrcode.make(url, border=2, box_size=10).save(buf, "PNG")
    qr = base64.b64encode(buf.getvalue()).decode()
    html = (STATIC / "pair.html").read_text("utf-8")
    html = html.replace("{{QR}}", qr).replace("{{URL}}", url).replace("{{CODE}}", CFG["code"])
    return web.Response(text=html, content_type="text/html")


def banner():
    url = phone_url()
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    print("\n  PC Remote is running\n")
    print(f"  On your phone (same Wi-Fi) open:  {url}")
    print(f"  Pairing code: {CFG['code']}\n")
    try:
        import qrcode
        qr = qrcode.QRCode(border=1)
        qr.add_data(url)
        qr.print_ascii(invert=True)
    except Exception:
        pass
    print("  Keep this window open. Close it to stop the remote.\n")


async def api_version(request):
    # The phone app compares this to the version it loaded and reloads itself when it changes.
    return web.json_response({"v": updater.head() or "dev"}, headers={"Cache-Control": "no-store"})


def main():
    updater.startup_delay()
    updater.watch_for_new_code()          # restart when an update lands on disk
    if not CFG.get("relay"):              # no agent on this PC: let the server do the updating
        updater.auto_update(CFG)
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-browser", action="store_true", help="don't open the pairing page")
    ap.add_argument("--port", type=int, default=None)
    args = ap.parse_args()
    if args.port:
        CFG["port"] = args.port

    app = web.Application()
    app.router.add_get("/", index)
    app.router.add_get("/manifest.webmanifest", manifest)
    app.router.add_get("/ws", ws_handler)
    app.router.add_get("/screen.jpg", screen)
    app.router.add_get("/pair", pair_page)
    app.router.add_get("/api/config", api_config)
    app.router.add_get("/api/version", api_version)
    app.router.add_static("/static", STATIC)   # pairing page assets
    app.router.add_static("/", PUBLIC)         # phone app files (app.js, style.css, images)

    pair = f"http://localhost:{CFG['port']}/pair"

    async def on_start(_app):
        banner()
        if not args.no_browser:
            asyncio.get_running_loop().call_later(0.6, webbrowser.open, pair)

    app.on_startup.append(on_start)
    try:
        web.run_app(app, host="0.0.0.0", port=CFG["port"], print=None)
    except OSError:
        print(f"\n  Port {CFG['port']} is busy — PC Remote is probably already running.")
        if not args.no_browser:
            webbrowser.open(pair)


if __name__ == "__main__":
    main()
