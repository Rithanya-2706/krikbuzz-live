const http = require('http');
const app = require('./app');
const config = require('./config');
const { init } = require('./db');
const hub = require('./hub');
const { startSimulator } = require('./engine');

(async () => {
  await init();
  const server = http.createServer(app);
  hub.attach(server);
  server.listen(config.port, () => console.log(`Krikbuzz Live on :${config.port}`));
  startSimulator();
})().catch((e) => { console.error(e); process.exit(1); });
