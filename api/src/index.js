import { loadConfig } from './config.js';
import { start } from './server.js';

start({ config: loadConfig() }).catch((err) => {
  console.error(err);
  process.exit(1);
});
