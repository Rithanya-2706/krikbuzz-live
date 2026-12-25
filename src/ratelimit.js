// Sliding window. Uses Redis when configured, so the limit holds across instances.
const bus = require('./bus');
const memory = new Map();

const LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

async function allow(key, limit, windowMs) {
  const now = Date.now();
  const redis = bus.redis();
  if (redis) return (await redis.eval(LUA, 1, `rl:${key}`, now, windowMs, limit, `${now}-${Math.random()}`)) === 1;
  const hits = (memory.get(key) || []).filter((t) => now - t < windowMs);
  const ok = hits.length < limit;
  if (ok) hits.push(now);
  memory.set(key, hits);
  if (memory.size > 10000) memory.clear();
  return ok;
}

module.exports = { allow };
