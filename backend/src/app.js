import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { config } from './config.js';
import { ApiError, errorHandler } from './middleware/error-handler.js';
import { requireReviewer } from './middleware/reviewer-access.js';
import { agentRouter } from './routes/agent.routes.js';
import { toolRouter } from './routes/tool.routes.js';

export const app = express();

app.disable('x-powered-by');
if (process.env.RENDER === 'true') app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: new URL(config.FRONTEND_ORIGIN).origin }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api', rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again later.')),
}));
app.use('/api', requireReviewer);
app.use('/api', express.json({ limit: '256kb' }));
app.use('/api/agents', agentRouter);
app.use('/api/tools', toolRouter);
app.use('/api', (_req, _res, next) => next(new ApiError(404, 'ROUTE_NOT_FOUND', 'API endpoint not found.')));
app.use(errorHandler);
