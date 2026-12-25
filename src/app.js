const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const { pool, tx } = require('./db');
const { sign, requireAuth } = require('./auth');
const { allow } = require('./ratelimit');
const { isAbusive } = require('./moderation');
const { answer } = require('./ask');
const scoring = require('./scoring');
const engine = require('./engine');
const bus = require('./bus');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:",
  });
  if (req.path.startsWith('/api/') && req.path !== '/api/health') engine.touch();
  next();
});
app.use(express.json({ limit: '4kb' }));

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const fail = (res, status, error) => res.status(status).json({ error });
const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

app.get('/api/health', (_, res) => res.json({ status: 'ok' }));

app.post('/api/auth/signup', wrap(async (req, res) => {
  const email = str(req.body?.email, 200)?.toLowerCase();
  const name = str(req.body?.name, 40);
  const password = str(req.body?.password, 72) && req.body.password;
  if (!email || !/^\S+@\S+\.\S+$/.test(email) || !name || !password || password.length < 6) {
    return fail(res, 400, 'Valid email, name and a password of 6+ characters are required');
  }
  const { rows } = await pool.query(
    'INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *', // role is never taken from the client
    [email, name, await bcrypt.hash(password, 10)]);
  if (!rows[0]) return fail(res, 409, 'Email already registered');
  res.status(201).json({ token: sign(rows[0]), user: publicUser(rows[0]) });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const email = str(req.body?.email, 200)?.toLowerCase();
  const password = str(req.body?.password, 72) && req.body.password;
  if (!email || !password) return fail(res, 400, 'Email and password required');
  if (!(await allow(`login:${req.ip}:${email}`, 10, 60000))) return fail(res, 429, 'Too many attempts, wait a minute');
  const { rows: [u] } = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
  if (!u || !(await bcrypt.compare(password, u.password_hash))) return fail(res, 401, 'Wrong email or password');
  res.json({ token: sign(u), user: publicUser(u) });
}));

app.get('/api/matches', wrap(async (_, res) => {
  const { rows } = await pool.query('SELECT id,title,last_seq,state FROM matches ORDER BY id');
  res.json({ matches: rows.map((m) => ({ id: m.id, title: m.title, status: 'live', lastSeq: m.last_seq, score: scoring.scoreboard(m.state) })) });
}));

const match = express.Router({ mergeParams: true });
app.use('/api/matches/:id', wrap(async (req, res, next) => {
  const { rows } = await pool.query('SELECT * FROM matches WHERE id=$1', [req.params.id]);
  if (!rows[0]) return fail(res, 404, 'Match not found');
  req.match = rows[0];
  next();
}), match);

match.get('/', wrap(async (req, res) => {
  const { id, title, last_seq: lastSeq, state } = req.match;
  const summaries = await pool.query('SELECT data FROM summaries WHERE match_id=$1 ORDER BY game DESC, innings DESC LIMIT 1', [id]);
  res.json({ id, title, lastSeq, score: scoring.scoreboard(state), innings: state.innings, summary: summaries.rows[0]?.data || null });
}));

match.get('/balls', wrap(async (req, res) => {
  const since = Number(req.query.since || 0);
  if (!Number.isInteger(since) || since < 0 || since >= 2 ** 31) return fail(res, 400, 'since must be a non-negative integer');
  const { rows } = await pool.query('SELECT data FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq', [req.match.id, since]);
  res.json({ balls: rows.map((r) => r.data) });
}));

match.post('/predictions', requireAuth(), wrap(async (req, res) => {
  const { innings, over, bucket } = req.body || {};
  if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 1 || over > scoring.MAX_OVERS || !scoring.BUCKETS.includes(bucket)) {
    return fail(res, 400, 'innings (1-2), over (1-20) and bucket (0-5, 6-10, 11+) are required');
  }
  const outcome = await tx(async (c) => {
    // FOR SHARE blocks the next ball until we commit, so nobody can predict an over that just started.
    const { rows: [m] } = await c.query('SELECT state FROM matches WHERE id=$1 FOR SHARE', [req.match.id]);
    if (scoring.isLocked(m.state, innings, over)) return 'locked';
    const r = await c.query(
      'INSERT INTO predictions(user_id,match_id,game,innings,over,bucket) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
      [req.user.id, req.match.id, m.state.game, innings, over, bucket]);
    return r.rowCount ? 'ok' : 'duplicate';
  });
  if (outcome === 'locked') return fail(res, 409, 'Predictions for this over are locked');
  if (outcome === 'duplicate') return fail(res, 409, 'You already predicted this over');
  res.status(201).json({ prediction: { innings, over, bucket } });
}));

match.get('/leaderboard', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id "userId", u.name, COALESCE(SUM(p.points),0)::int points,
            COUNT(*) FILTER (WHERE p.points=10)::int correct, COUNT(*)::int predictions
     FROM predictions p JOIN users u ON u.id=p.user_id WHERE p.match_id=$1
     GROUP BY u.id ORDER BY points DESC, correct DESC, u.id LIMIT 50`, [req.match.id]);
  res.json({ leaderboard: rows.map((r, i) => ({ rank: i + 1, ...r })) });
}));

const chatColumns = `c.id, c.text, c.created_at "createdAt", u.name`;
match.get('/chat', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${chatColumns} FROM chat c JOIN users u ON u.id=c.user_id WHERE match_id=$1 ORDER BY c.id DESC LIMIT 50`, [req.match.id]);
  res.json({ messages: rows.reverse() });
}));

match.post('/chat', requireAuth(), wrap(async (req, res) => {
  const text = str(req.body?.text, 300);
  if (!text) return fail(res, 400, 'Message must be 1-300 characters');
  if (!(await allow(`chat:${req.user.id}`, 5, 10000))) return fail(res, 429, 'Slow down: 5 messages per 10 seconds');
  if (await isAbusive(text)) return fail(res, 422, 'Message blocked by moderation');
  const { rows: [m] } = await pool.query(
    'INSERT INTO chat(match_id,user_id,text) VALUES($1,$2,$3) RETURNING id, text, created_at "createdAt"',
    [req.match.id, req.user.id, text]);
  const message = { ...m, name: req.user.name };
  bus.publish({ kind: 'room', matchId: req.match.id, message: { type: 'chat', ...message } });
  res.status(201).json({ message });
}));

match.post('/ask', wrap(async (req, res) => {
  const question = str(req.body?.question, 200);
  if (!question) return fail(res, 400, 'question is required');
  if (!(await allow(`ask:${req.ip}`, 20, 60000))) return fail(res, 429, 'Too many questions, wait a minute');
  res.json({ answer: await answer(question, req.match.state) });
}));

match.post('/simulate', requireAuth('admin'), wrap(async (req, res) => {
  const n = Math.min(Math.max(Number(req.body?.balls) || 1, 1), 12);
  const balls = [];
  for (let i = 0; i < n; i++) balls.push(await engine.bowl(req.match.id));
  res.json({ balls });
}));

app.use('/api', (_, res) => fail(res, 404, 'Not found'));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use((err, req, res, _next) => {
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'Invalid JSON');
  if (err.type === 'entity.too.large') return fail(res, 413, 'Body too large');
  console.error(req.method, req.path, err.message);
  fail(res, 500, 'Something went wrong');
});

module.exports = app;
