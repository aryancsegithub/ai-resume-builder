import { config } from './config/env';
import { db } from './db/database';
import { createApp } from './app';
import { bulkWorker } from './workers/bulkWorker';

async function bootstrap() {
  await db.init();
  await db.ensureDefaultOrg('Default Workspace');
  await bulkWorker.start();

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(
      `[Server] AI Resume Platform Backend listening on http://localhost:${config.port} (DB: ${db.mode}, Gemini: ${
        config.geminiApiKey ? config.geminiModel : 'deterministic-fallback'
      })`
    );
  });

  const shutdown = async () => {
    console.log('[Server] Shutting down gracefully...');
    bulkWorker.stop();
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
