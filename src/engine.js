const { pool, tx } = require('./db');
const config = require('./config');
const bus = require('./bus');
const scoring = require('./scoring');
const commentary = require('./commentary');
const { inningsSummary } = require('./ask');

let lastActivity = Date.now();
let viewers = () => 0;
const touch = () => { lastActivity = Date.now(); };
const setViewerCount = (fn) => { viewers = fn; };

/** Bowl one ball. The row lock serialises writers, so seq is gap-free and strictly increasing. */
async function bowl(matchId, outcome = scoring.randomOutcome()) {
  const result = await tx(async (c) => {
    const { rows: [match] } = await c.query('SELECT * FROM matches WHERE id=$1 FOR UPDATE', [matchId]);
    if (!match) return null;
    const { state, ball, endedOver, inningsEnded } = scoring.applyBall(match.state, outcome);
    const data = { ...ball, type: 'ball', seq: match.last_seq + 1, matchId, at: Date.now() };
    data.commentary = commentary.template(data);
    data.commentarySource = 'template';
    data.score = scoring.scoreboard(state);
    await c.query('INSERT INTO balls(match_id,seq,game,data) VALUES($1,$2,$3,$4)', [matchId, data.seq, state.game, data]);
    await c.query('UPDATE matches SET state=$2,last_seq=$3 WHERE id=$1', [matchId, state, data.seq]);

    let scored = false;
    if (endedOver) {
      const { rows } = await c.query(
        'SELECT user_id,bucket FROM predictions WHERE match_id=$1 AND game=$2 AND innings=$3 AND over=$4',
        [matchId, state.game, endedOver.innings, endedOver.over]);
      for (const p of rows) {
        await c.query(
          'UPDATE predictions SET points=$6 WHERE user_id=$1 AND match_id=$2 AND game=$3 AND innings=$4 AND over=$5',
          [p.user_id, matchId, state.game, endedOver.innings, endedOver.over, scoring.pointsFor(p.bucket, endedOver.runs)]);
      }
      scored = rows.length > 0;
    }
    let summary = null;
    if (inningsEnded) {
      summary = inningsSummary(scoring.current(state));
      await c.query('INSERT INTO summaries VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [matchId, state.game, summary.innings, summary]);
    }
    if (state.result) {
      // Keep the last 30 games (several hours) so a free database never fills up.
      await c.query('DELETE FROM balls WHERE match_id=$1 AND game<$2', [matchId, state.game - 30]);
    }
    return { data, scored, summary };
  });
  if (!result) return null;

  const { data, scored, summary } = result;
  bus.publish({ kind: 'ball', matchId, message: data });
  if (scored) bus.publish({ kind: 'room', matchId, message: { type: 'leaderboard' } });
  if (summary) bus.publish({ kind: 'room', matchId, message: { type: 'summary', ...summary } });
  // With several instances, viewers may all be on another one, so always generate.
  if (viewers() > 0 || config.redisUrl) {
    commentary.enqueue(data, async (line) => {
      await pool.query(
        `UPDATE balls SET data = data || jsonb_build_object('commentary',$3::text,'commentarySource','ai') WHERE match_id=$1 AND seq=$2`,
        [matchId, data.seq, line]);
      bus.publish({ kind: 'room', matchId, message: { type: 'commentary', seq: data.seq, text: line } });
    });
  }
  return data;
}

/** Only one instance may run the simulator: whoever holds this Postgres advisory lock. */
async function startSimulator() {
  let leader = null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (!leader) {
        const client = await pool.connect();
        const { rows } = await client.query('SELECT pg_try_advisory_lock(727002) ok');
        if (!rows[0].ok) return client.release();
        client.on('error', () => { leader = null; client.release(true); });
        leader = client;
      }
      const idle = config.idlePauseMs > 0 && viewers() === 0 && Date.now() - lastActivity > config.idlePauseMs;
      // With several instances the leader cannot see the others' viewers, so never pause.
      if (idle && !config.redisUrl) {
        leader.release(true); // let the database go to sleep
        leader = null;
        return;
      }
      await bowl('demo');
    } catch (e) {
      console.error('simulator', e.message);
    } finally {
      running = false;
    }
  };
  setInterval(tick, config.ballMs);
  setInterval(commentary.flush, 6000);
}

module.exports = { bowl, startSimulator, touch, setViewerCount };
