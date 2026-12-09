import { Router } from 'express';
import * as executions from '../controllers/execution.controller.js';
import { executionRateLimit } from '../middleware/execution-request.js';
import { validate } from '../middleware/validate.js';
import { agentListQuery, agentParams } from '../validators/agent.validator.js';
import { createExecutionBody, executionParams } from '../validators/execution.validator.js';

export const executionRouter = Router({ mergeParams: true });
executionRouter.post('/', executionRateLimit, validate({ params: agentParams, body: createExecutionBody }), executions.createExecution);
executionRouter.get('/', validate({ params: agentParams, query: agentListQuery }), executions.listExecutions);
executionRouter.get('/:executionId', validate({ params: executionParams }), executions.getExecution);
