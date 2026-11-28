import 'dotenv/config';
import { createApp } from './app.js';
import { config } from './config.js';

const server = createApp().listen(config.API_PORT, () => {
  console.log(`Rally Court API v0.1.0 listening on port ${config.API_PORT}`);
});

const shutdown = (signal: string) => {
  console.log(`${signal} received; closing HTTP server.`);
  server.close(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
