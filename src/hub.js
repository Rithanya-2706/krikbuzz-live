// WebSocket fan-out with gap-free replay.
const { WebSocketServer, OPEN } = require('ws');
const { pool } = require('./db');
const bus = require('./bus');
const engine = require('./engine');

const rooms = new Map(); // matchId -> Set<socket>

const send = (ws, text) => {
  if (ws.readyState !== OPEN) return;
  if (ws.bufferedAmount > 16e6) return ws.terminate(); // slow client: drop it, it will replay on reconnect
  ws.send(text);
};

async function missed(matchId, since) {
  const { rows } = await pool.query('SELECT data FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq', [matchId, since]);
  return rows.map((r) => r.data);
}

function deliverBall(ws, ball, text) {
  if (ball.seq <= ws.lastSeq) return;
  send(ws, text);
  ws.lastSeq = ball.seq;
}

// Balls that arrive during a replay are held, so missed balls always come first and in order.
async function catchUp(ws) {
  ws.pending ||= [];
  try {
    for (const b of await missed(ws.matchId, ws.lastSeq)) deliverBall(ws, b, JSON.stringify(b));
    for (const b of ws.pending.sort((a, c) => a.seq - c.seq)) deliverBall(ws, b, JSON.stringify(b));
    ws.pending = null;
  } catch (e) {
    console.error('replay', e.message);
    ws.close(1011, 'replay failed'); // client reconnects with its last seq
  }
}

bus.subscribe(({ kind, matchId, message }) => {
  const room = rooms.get(matchId);
  if (!room) return;
  const text = JSON.stringify(message); // serialise once for all clients
  for (const ws of room) {
    if (kind !== 'ball') send(ws, text);
    else if (ws.pending) ws.pending.push(message);
    else if (ws.lastSeq !== null && message.seq > ws.lastSeq + 1) { ws.pending = [message]; catchUp(ws); }
    else if (ws.lastSeq === null) { send(ws, text); ws.lastSeq = message.seq; }
    else deliverBall(ws, message, text);
  }
});

function attach(server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });
  const count = () => wss.clients.size;
  engine.setViewerCount(count);

  wss.on('connection', (ws, req) => {
    const params = new URL(req.url, 'http://x').searchParams;
    const matchId = params.get('matchId') || 'demo';
    const since = params.has('since') ? Number(params.get('since')) : null;
    if (since !== null && !(Number.isInteger(since) && since >= 0 && since < 2 ** 31)) return ws.close(1008, 'bad since');
    Object.assign(ws, { matchId, lastSeq: since, pending: since === null ? null : [], alive: true });
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(ws); // join BEFORE replay so nothing slips between
    engine.touch();
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { rooms.get(matchId)?.delete(ws); engine.touch(); });
    if (since !== null) catchUp(ws);
  });

  setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 25000);
}

module.exports = { attach };
