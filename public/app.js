const $ = (s) => document.querySelector(s);
const MATCH = 'demo';
const API = `/api/matches/${MATCH}`;
const store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
let session = store.get('session');
let lastSeq = 0;
let score = null;
let retry = 1000;
const picks = new Map();

const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls || '' });

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(session && { authorization: `Bearer ${session.token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && session && !path.includes('/auth/')) { setSession(null); $('#auth').showModal(); }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function showError(message) {
  $('#error').textContent = message;
  $('#error').hidden = !message;
}

function setSession(value) {
  session = value;
  store.set('session', value);
  $('#account').textContent = value ? `Log out ${value.user.name}` : 'Log in';
}

// The over a fan can still predict.
function nextOver() {
  if (!score || score.result) return null;
  const [done, balls] = score.overs.split('.').map(Number);
  let innings = score.innings;
  let over = done + (balls ? 2 : 1);
  if (over > 20) { if (innings === 2) return null; innings = 2; over = 1; }
  return { game: score.game, innings, over };
}

function showScore(s) {
  score = s;
  store.set('score', s);
  $('#team').textContent = `${s.battingTeam} · innings ${s.innings}`;
  $('#score').textContent = `${s.runs}/${s.wickets}`;
  $('#overs').textContent = `(${s.overs} ov)`;
  $('#meta').textContent = s.result || [`RR ${s.runRate}`, s.target && `Target ${s.target}`, `${s.striker}*, ${s.nonStriker}`].filter(Boolean).join(' · ');
  const n = nextOver();
  $('#next').textContent = n ? `Runs in over ${n.over} (innings ${n.innings})` : 'Predictions reopen next match';
  const chosen = n && picks.get(`${n.game}-${n.innings}-${n.over}`);
  $('#picked').textContent = chosen ? `Locked in: ${chosen}` : '';
  for (const b of $('#buckets').children) b.disabled = !n || Boolean(chosen);
}

function addBall(b) {
  if (b.seq <= lastSeq) return;
  lastSeq = b.seq;
  const li = el('li');
  li.dataset.seq = b.seq;
  const label = b.wicket ? 'W' : b.extra === 'wide' ? 'Wd' : b.extra === 'noball' ? 'Nb' : String(b.runs);
  const chip = el('span', label, `chip ${b.wicket ? 'out' : b.batRuns === 4 ? 'four' : b.batRuns === 6 ? 'six' : ''}`);
  const body = el('div');
  body.append(el('strong', `${b.over - 1}.${b.ball}`), el('p', b.commentary, 'line'));
  li.append(chip, body);
  $('#balls').prepend(li);
  while ($('#balls').children.length > 60) $('#balls').lastChild.remove();
  $('#feed-empty').hidden = true;
  showScore(b.score);
  if (b.wicket) $('#sr').textContent = `Wicket. ${b.score.runs} for ${b.score.wickets}.`;
}

function showSummary(s) {
  if (!s) return;
  const list = el('ul');
  list.append(...s.highlights.map((h) => el('li', h)));
  $('#summary').replaceChildren(el('h2', `Innings summary: ${s.title}`), list);
  $('#summary').hidden = false;
}

async function loadBoard() {
  try {
    const { leaderboard } = await api(`${API}/leaderboard`);
    $('#board').replaceChildren(...leaderboard.map((r) => {
      const li = el('li');
      li.append(el('span', `${r.rank}. ${r.name}`), el('strong', `${r.points} pts`));
      return li;
    }));
    $('#board-empty').hidden = leaderboard.length > 0;
  } catch (e) { showError(e.message); }
}

const seenChat = new Set();
function addChat(m) {
  if (seenChat.has(m.id)) return;
  seenChat.add(m.id);
  const li = el('li');
  li.append(el('strong', `${m.name}: `), document.createTextNode(m.text));
  $('#messages').append(li);
  $('#chat-empty').hidden = true;
}

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${MATCH}&since=${lastSeq}`);
  ws.onopen = () => { retry = 1000; $('#conn').textContent = '● Live'; $('#conn').className = 'on'; showError(''); };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'ball') addBall(m);
    else if (m.type === 'chat') addChat(m);
    else if (m.type === 'leaderboard') loadBoard();
    else if (m.type === 'summary') showSummary(m);
    else if (m.type === 'commentary') {
      const line = $(`#balls li[data-seq="${m.seq}"] .line`);
      if (line) line.textContent = m.text;
    }
  };
  ws.onclose = () => {
    $('#conn').textContent = navigator.onLine ? 'Reconnecting…' : 'Offline';
    $('#conn').className = '';
    setTimeout(connect, retry + Math.random() * 500); // jitter avoids a reconnect stampede
    retry = Math.min(retry * 2, 10000);
  };
}

async function start() {
  setSession(session);
  const cached = store.get('score');
  if (cached) showScore(cached); // offline scorecard
  try {
    const match = await api(API);
    showScore(match.score);
    showSummary(match.summary);
    lastSeq = Math.max(0, match.lastSeq - 30);
    (await api(`${API}/chat`)).messages.forEach(addChat);
    loadBoard();
  } catch {
    showError('Cannot reach the server. Showing the last saved score.');
    return setTimeout(start, 5000);
  }
  connect();
}

for (const tab of document.querySelectorAll('[role=tab]')) {
  tab.onclick = () => {
    for (const other of document.querySelectorAll('[role=tab]')) {
      const on = other === tab;
      other.setAttribute('aria-selected', on);
      $(`#${other.getAttribute('aria-controls')}`).hidden = !on;
    }
    if (tab.id === 't-play') loadBoard();
  };
}

$('#account').onclick = () => (session ? setSession(null) : $('#auth').showModal());
$('#close').onclick = () => $('#auth').close();
$('#auth-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    setSession(await api(`/api/auth/${e.submitter.value}`, Object.fromEntries(new FormData(e.target))));
    $('#auth-error').textContent = '';
    $('#auth').close();
  } catch (err) { $('#auth-error').textContent = err.message; }
};

const needLogin = () => { if (!session) $('#auth').showModal(); return !session; };

$('#buckets').onclick = async (e) => {
  const bucket = e.target.dataset.b;
  const n = nextOver();
  if (!bucket || !n || needLogin()) return;
  try {
    await api(`${API}/predictions`, { innings: n.innings, over: n.over, bucket });
    picks.set(`${n.game}-${n.innings}-${n.over}`, bucket);
    showScore(score);
    loadBoard();
  } catch (err) { $('#picked').textContent = err.message; }
};

$('#chat-form').onsubmit = async (e) => {
  e.preventDefault();
  if (needLogin()) return;
  try {
    addChat((await api(`${API}/chat`, { text: $('#chat-text').value })).message);
    $('#chat-text').value = '';
    showError('');
  } catch (err) { showError(err.message); }
};

$('#ask-form').onsubmit = async (e) => {
  e.preventDefault();
  $('#answer').textContent = 'Checking the scorecard…';
  try { $('#answer').textContent = (await api(`${API}/ask`, { question: $('#question').value })).answer; }
  catch (err) { $('#answer').textContent = err.message; }
};

// Bonus: voice "Ask the match" where the browser supports speech recognition.
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  $('#mic').hidden = false;
  $('#mic').onclick = () => {
    const rec = new Speech();
    rec.lang = 'en-IN';
    rec.onresult = (e) => { $('#question').value = e.results[0][0].transcript; $('#ask-form').requestSubmit(); };
    rec.onerror = () => { $('#answer').textContent = 'Could not hear you. Please type your question.'; };
    $('#answer').textContent = 'Listening…';
    rec.start();
  };
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
start();
