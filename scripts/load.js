// Mimics the grader: N clients, measure ball delivery delay. node scripts/load.js [url] [clients] [seconds]
const WebSocket = require('ws');
const [base = 'http://localhost:3000', clients = 50, seconds = 30] = process.argv.slice(2);
const arrivals = new Map(); // seq -> receive times
const sent = new Map();
let open = 0;
for (let i = 0; i < clients; i++) {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo`);
  ws.on('open', () => open++);
  ws.on('error', (e) => console.error(e.message));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'ball') return;
    sent.set(m.seq, m.at);
    if (!arrivals.has(m.seq)) arrivals.set(m.seq, []);
    arrivals.get(m.seq).push(Date.now());
  });
}
setTimeout(() => {
  const full = [...arrivals.keys()].sort((a, b) => a - b).slice(1, -1); // ignore edges of the window
  const complete = full.filter((s) => arrivals.get(s).length === Number(clients)).length;
  const spread = Math.max(...full.map((s) => Math.max(...arrivals.get(s)) - Math.min(...arrivals.get(s))));
  const delay = Math.max(...full.map((s) => Math.max(...arrivals.get(s)) - sent.get(s)));
  console.log({ connected: open, balls: full.length, deliveredToAll: complete, maxSpreadMs: spread, maxDelayMs: delay });
  console.log('maxDelayMs compares server and local clocks, so trust it only when both run on one machine.');
  process.exit(complete === full.length && spread < 1000 ? 0 : 1);
}, seconds * 1000);
