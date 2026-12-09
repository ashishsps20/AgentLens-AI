import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as executions from '../controllers/execution.controller.js';
import { ApiError } from '../middleware/error-handler.js';
import { validate } from '../middleware/validate.js';
import { agentListQuery, agentParams } from '../validators/agent.validator.js';
import { createExecutionBody, executionParams } from '../validators/execution.validator.js';

export const executionRouter = Router({ mergeParams: true });
const executionRateLimit = rateLimit({
  windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (_req, _res, next) => next(new ApiError(429, 'EXECUTION_RATE_LIMITED', 'Too many execution requests.')),
});

executionRouter.post('/', executionRateLimit, validate({ params: agentParams, body: createExecutionBody }), executions.createExecution);
executionRouter.get('/', validate({ params: agentParams, query: agentListQuery }), executions.listExecutions);
executionRouter.get('/:executionId', validate({ params: executionParams }), executions.getExecution);
