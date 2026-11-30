"""PCRemote relay — deploy this to Render.com.

PC agent  connects to: wss://<host>/host?k=CODE
Phone     connects to: wss://<host>/ws?k=CODE
"""
import asyncio
import json
import os
from aiohttp import WSMsgType, web

rooms: dict = {}  # code -> {host: ws|None, clients: set}


def room(code: str) -> dict:
    if code not in rooms:
        rooms[code] = {"host": None, "clients": set()}
    return rooms[code]


async def host_handler(request: web.Request) -> web.WebSocketResponse:
    code = request.query.get("k", "").strip().upper()
    if not code:
        raise web.HTTPBadRequest()
    ws = web.WebSocketResponse(heartbeat=30)
    await ws.prepare(request)
    r = room(code)
    if r["host"] and not r["host"].closed:
        await r["host"].close()
    r["host"] = ws
    print(f"host connected  {code[:4]}…")
    for client in list(r["clients"]):
        try:
            await client.send_str(json.dumps({"t": "host_ready"}))
        except Exception:
            pass
    try:
        async for msg in ws:
            if msg.type == WSMsgType.TEXT:
                for c in list(r["clients"]):
                    try:
                        await c.send_str(msg.data)
                    except Exception:
                        r["clients"].discard(c)
            elif msg.type == WSMsgType.BINARY:
                for c in list(r["clients"]):
                    try:
                        await c.send_bytes(msg.data)
                    except Exception:
                        r["clients"].discard(c)
            elif msg.type in (WSMsgType.CLOSE, WSMsgType.ERROR):
                break
    finally:
        if r["host"] is ws:
            r["host"] = None
        print(f"host disconnected  {code[:4]}…")
        for c in list(r["clients"]):
            try:
                await c.send_str(json.dumps({"t": "host_gone"}))
            except Exception:
                pass
    return ws


async def client_handler(request: web.Request) -> web.WebSocketResponse:
    code = request.query.get("k", "").strip().upper()
    if not code:
        raise web.HTTPBadRequest()
    ws = web.WebSocketResponse(heartbeat=30)
    await ws.prepare(request)
    r = room(code)
    r["clients"].add(ws)
    print(f"client connected  {code[:4]}…")
    if r["host"] and not r["host"].closed:
        try:
            await r["host"].send_str(json.dumps({"t": "client_joined"}))
        except Exception:
            pass
    else:
        await ws.send_str(json.dumps({"t": "waiting", "msg": "PC agent not connected yet"}))
    try:
        async for msg in ws:
            if msg.type == WSMsgType.TEXT:
                host = r.get("host")
                if host and not host.closed:
                    try:
                        await host.send_str(msg.data)
                    except Exception:
                        r["host"] = None
            elif msg.type in (WSMsgType.CLOSE, WSMsgType.ERROR):
                break
    finally:
        r["clients"].discard(ws)
        print(f"client disconnected  {code[:4]}…")
        host = r.get("host")
        if host and not host.closed:
            try:
                await host.send_str(json.dumps({"t": "client_left"}))
            except Exception:
                pass
    return ws


async def ping(request: web.Request) -> web.Response:
    return web.Response(text="ok")


app = web.Application()
app.router.add_get("/host", host_handler)
app.router.add_get("/ws", client_handler)
app.router.add_get("/ping", ping)

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 10765))
    print(f"Relay starting on port {port}")
    web.run_app(app, host="0.0.0.0", port=port, print=None)
