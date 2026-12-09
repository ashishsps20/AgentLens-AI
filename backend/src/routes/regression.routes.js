import { Router } from 'express';
import * as regressions from '../controllers/regression.controller.js';
import { executionRateLimit } from '../middleware/execution-request.js';
import { validate } from '../middleware/validate.js';
import { agentListQuery } from '../validators/agent.validator.js';
import { createRegressionBody, regressionAgentParams, regressionParams } from '../validators/regression.validator.js';

export const regressionRouter = Router({ mergeParams: true });

regressionRouter.post('/', executionRateLimit,
  validate({ params: regressionAgentParams, body: createRegressionBody }), regressions.createRegression);
regressionRouter.get('/', validate({ params: regressionAgentParams, query: agentListQuery }), regressions.listRegressions);
regressionRouter.get('/:regressionId', validate({ params: regressionParams }), regressions.getRegression);
