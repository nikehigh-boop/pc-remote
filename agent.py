"""PCRemote agent — runs on your Windows PC via Task Scheduler.

Connects outbound to the cloud relay so no port-forwarding is needed.
"""
import asyncio
import json
import socket
import sys
from pathlib import Path

import aiohttp

import control
import updater

HERE = Path(__file__).resolve().parent
CONFIG_PATH = HERE / "config.json"


def load_config() -> dict:
    return json.loads(CONFIG_PATH.read_text("utf-8"))


CFG = load_config()
RELAY: str = CFG.get("relay", "")
CODE: str = CFG.get("code", "")

if not RELAY:
    sys.exit("config.json is missing 'relay'. Add the Render URL and restart.")
if not CODE:
    sys.exit("config.json is missing 'code'.")

# Convert https → wss if user pasted an HTTP URL
if RELAY.startswith("https://"):
    RELAY = RELAY.replace("https://", "wss://", 1)
elif RELAY.startswith("http://"):
    RELAY = RELAY.replace("http://", "ws://", 1)
RELAY = RELAY.rstrip("/")

HOST_URL = f"{RELAY}/host?k={CODE}"
PING_URL  = RELAY.replace("wss://", "https://").replace("ws://", "http://") + "/ping"

held: set[str] = set()
screen_streaming = False
screen_task: asyncio.Task | None = None
# Current screen-view settings. Updated by every screen_start, so switching
# monitors (or resizing) while streaming takes effect on the next frame.
screen_params = {"w": 1280, "q": 55, "monitor": 0}
mons: list = control.get_monitors()


def active_monitor_rect():
    i = screen_params.get("monitor", 0)
    return mons[i] if 0 <= i < len(mons) else mons[0]


def hello() -> str:
    global mons
    mons = control.get_monitors()  # re-check: a screen may have been plugged in
    return json.dumps({
        "t": "hello",
        "host": socket.gethostname(),
        "launchers": [l["name"] for l in CFG.get("launchers", [])],
        "monitors": [{"w": r[2] - r[0], "h": r[3] - r[1]} for r in mons],
    })


def dispatch(msg: dict):
    t = msg.get("t")
    if t == "move":
        control.move(float(msg.get("dx", 0)), float(msg.get("dy", 0)))
    elif t == "scroll":
        control.scroll(float(msg.get("h", 0)), float(msg.get("v", 0)))
    elif t == "click":
        control.click(msg.get("b", "left"), msg.get("n", 1))
    elif t == "down":
        b = msg.get("b", "left"); control.button(b, True); held.add(b)
    elif t == "up":
        b = msg.get("b", "left"); control.button(b, False); held.discard(b)
    elif t == "abs":
        control.move_abs(float(msg["x"]), float(msg["y"]), active_monitor_rect())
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
        launchers = CFG.get("launchers", [])
        if 0 <= i < len(launchers):
            control.launch(launchers[i]["target"])
    elif t == "url":
        u = str(msg.get("u", "")).strip()
        if u and "://" not in u:
            u = "https://" + u
        if u.lower().startswith(("http://", "https://")):
            control.launch(u)


async def screen_loop(ws: aiohttp.ClientWebSocketResponse):
    global screen_streaming
    loop = asyncio.get_running_loop()
    while screen_streaming and not ws.closed:
        try:
            p = screen_params
            data = await loop.run_in_executor(None, control.screenshot_jpeg, p["w"], p["q"], p["monitor"])
            await ws.send_bytes(data)
            await asyncio.sleep(0.12)
        except Exception:
            break
    screen_streaming = False


async def keepalive():
    """Ping the relay every 4 minutes to prevent Render free-tier spindown."""
    async with aiohttp.ClientSession() as s:
        while True:
            await asyncio.sleep(240)
            try:
                await s.get(PING_URL, timeout=aiohttp.ClientTimeout(total=10))
            except Exception:
                pass


async def run():
    global screen_streaming, screen_task
    asyncio.create_task(keepalive())
    backoff = 2
    while True:
        try:
            async with aiohttp.ClientSession() as session:
                async with session.ws_connect(HOST_URL, heartbeat=20) as ws:
                    print(f"Connected to relay  ({CODE[:4]}…)")
                    backoff = 2
                    async for msg in ws:
                        if msg.type == aiohttp.WSMsgType.TEXT:
                            try:
                                data = json.loads(msg.data)
                                t = data.get("t")
                                if t == "client_joined":
                                    await ws.send_str(hello())
                                elif t == "screen_start":
                                    screen_params["w"] = max(320, min(2560, int(data.get("w", 1280))))
                                    screen_params["q"] = max(20, min(90, int(data.get("q", 55))))
                                    screen_params["monitor"] = max(0, min(int(data.get("monitor", 0)), len(mons) - 1))
                                    if not screen_streaming:
                                        screen_streaming = True
                                        screen_task = asyncio.create_task(screen_loop(ws))
                                elif t in ("screen_stop", "client_left"):
                                    screen_streaming = False
                                    if screen_task:
                                        screen_task.cancel()
                                        screen_task = None
                                elif t == "ping":
                                    await ws.send_str(json.dumps({"t": "pong", "id": data.get("id")}))
                                else:
                                    dispatch(data)
                            except Exception as e:
                                print(f"bad message: {e}")
                        elif msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.ERROR):
                            break
        except Exception as e:
            print(f"Connection error: {e}")
        finally:
            screen_streaming = False
            if screen_task:
                screen_task.cancel()
                screen_task = None
            for b in list(held):
                control.button(b, False)
            held.clear()
        print(f"Reconnecting in {backoff}s…")
        await asyncio.sleep(backoff)
        backoff = min(backoff * 2, 60)


if __name__ == "__main__":
    updater.startup_delay()
    print(f"PC Remote agent starting  relay={RELAY}  code={CODE}")
    updater.auto_update(CFG)        # pull new versions from GitHub
    updater.watch_for_new_code()    # restart when the code changes
    asyncio.run(run())
