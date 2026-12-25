// Delivers events to every server instance. One instance: in-process. Several (G1): Redis pub/sub.
const { EventEmitter } = require('events');
const config = require('./config');

const local = new EventEmitter();
let pub = null;

if (config.redisUrl) {
  const Redis = require('ioredis');
  pub = new Redis(config.redisUrl);
  const sub = new Redis(config.redisUrl);
  for (const r of [pub, sub]) r.on('error', (e) => console.error('redis', e.message));
  sub.subscribe('kb');
  sub.on('message', (_, raw) => local.emit('event', JSON.parse(raw)));
}

function publish(event) {
  if (pub) pub.publish('kb', JSON.stringify(event)).catch((e) => console.error('publish', e.message));
  else local.emit('event', event);
}

module.exports = { publish, subscribe: (fn) => local.on('event', fn), redis: () => pub };
