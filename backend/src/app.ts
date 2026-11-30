import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config/env';
import apiRouter from './routes/api';

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(
    cors({
      origin: config.frontendUrl,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  app.use('/api', apiRouter);

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[Express Error]', err);
    res.status(err?.status || 500).json({ error: err?.message || 'Internal server error' });
  });

  return app;
}
