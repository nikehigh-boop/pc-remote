/**
 * PC Remote relay — deploy to Cloudflare Workers.
 *
 * PC agent  connects to: wss://<host>/host?k=CODE
 * Phone     connects to: wss://<host>/ws?k=CODE
 *
 * One Durable Object per pairing code holds both sides open and
 * bridges messages between them, including binary screen frames.
 */

export class Room {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const isHost = url.pathname === '/host';

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.state.acceptWebSocket(server, [isHost ? 'host' : 'client']);

    if (isHost) {
      // Replace any stale host connection
      for (const existing of this.state.getWebSockets('host')) {
        if (existing !== server) {
          try { existing.close(1001, 'replaced'); } catch {}
        }
      }
      // Let waiting clients know the host arrived
      for (const c of this.state.getWebSockets('client')) {
        try { c.send(JSON.stringify({ t: 'host_ready' })); } catch {}
      }
    } else {
      const hosts = this.state.getWebSockets('host');
      if (hosts.length) {
        try { hosts[0].send(JSON.stringify({ t: 'client_joined' })); } catch {}
      } else {
        server.send(JSON.stringify({ t: 'waiting', msg: 'PC agent not connected yet' }));
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    const isHost = this.state.getTags(ws).includes('host');
    const targets = this.state.getWebSockets(isHost ? 'client' : 'host');
    for (const t of targets) {
      try { t.send(message); } catch {}
    }
  }

  webSocketClose(ws) {
    const isHost = this.state.getTags(ws).includes('host');
    const msg = JSON.stringify({ t: isHost ? 'host_gone' : 'client_left' });
    const targets = this.state.getWebSockets(isHost ? 'client' : 'host');
    for (const t of targets) {
      try { t.send(msg); } catch {}
    }
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/ping') {
      return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*' } });
    }

    if (url.pathname === '/host' || url.pathname === '/ws') {
      const code = (url.searchParams.get('k') || '').trim().toUpperCase();
      if (!code) return new Response('Missing pairing code', { status: 400 });
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      return room.fetch(request);
    }

    return new Response('PC Remote Relay', { status: 200 });
  },
};
