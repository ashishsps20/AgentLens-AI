import { Router } from 'express';
import * as agents from '../controllers/agent.controller.js';
import { validate } from '../middleware/validate.js';
import { agentListQuery, agentParams, createAgentBody, updateAgentBody } from '../validators/agent.validator.js';
import { promptVersionRouter } from './prompt-version.routes.js';
import { executionRouter } from './execution.routes.js';

export const agentRouter = Router();

agentRouter.post('/', validate({ body: createAgentBody }), agents.createAgent);
agentRouter.get('/', validate({ query: agentListQuery }), agents.listAgents);
agentRouter.use('/:agentId/versions', promptVersionRouter);
agentRouter.use('/:agentId/executions', executionRouter);
agentRouter.get('/:agentId', validate({ params: agentParams }), agents.getAgent);
agentRouter.patch('/:agentId', validate({ params: agentParams, body: updateAgentBody }), agents.updateAgent);
