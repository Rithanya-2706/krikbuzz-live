const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const config = require('./config');
const { newGame } = require('./scoring');

const pool = new Pool({ connectionString: config.databaseUrl, max: 10, idleTimeoutMillis: 30000 });
pool.on('error', (e) => console.error('pg idle client error', e.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan','admin')));
CREATE TABLE IF NOT EXISTS matches(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, last_seq INT NOT NULL DEFAULT 0, state JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS balls(
  match_id TEXT REFERENCES matches, seq INT, game INT NOT NULL, data JSONB NOT NULL,
  PRIMARY KEY(match_id, seq));
CREATE TABLE IF NOT EXISTS predictions(
  user_id INT REFERENCES users, match_id TEXT REFERENCES matches, game INT, innings INT, over INT,
  bucket TEXT NOT NULL, points INT,
  PRIMARY KEY(user_id, match_id, game, innings, over));
CREATE TABLE IF NOT EXISTS chat(
  id SERIAL PRIMARY KEY, match_id TEXT REFERENCES matches, user_id INT REFERENCES users,
  text TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS summaries(
  match_id TEXT, game INT, innings INT, data JSONB NOT NULL, PRIMARY KEY(match_id, game, innings));
`;

async function tx(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function init() {
  await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(727001)'); // two instances may boot together
    await c.query(SCHEMA);
    await c.query(
      `INSERT INTO matches(id,title,state) VALUES('demo','Chennai Chargers vs Mumbai Mariners',$1) ON CONFLICT DO NOTHING`,
      [newGame()]);
    if (config.adminEmail && config.adminPassword) {
      await c.query(
        `INSERT INTO users(email,name,password_hash,role) VALUES($1,'Admin',$2,'admin')
         ON CONFLICT(email) DO UPDATE SET role='admin', password_hash=EXCLUDED.password_hash`,
        [config.adminEmail, await bcrypt.hash(config.adminPassword, 10)]);
    }
  });
}

module.exports = { pool, tx, init };
