import { Router } from 'express';
import * as versions from '../controllers/prompt-version.controller.js';
import { validate } from '../middleware/validate.js';
import { agentParams } from '../validators/agent.validator.js';
import { createVersionBody, versionParams } from '../validators/prompt-version.validator.js';

export const promptVersionRouter = Router({ mergeParams: true });

promptVersionRouter.post('/', validate({ params: agentParams, body: createVersionBody }), versions.createPromptVersion);
promptVersionRouter.get('/', validate({ params: agentParams }), versions.listPromptVersions);
promptVersionRouter.get('/:versionId', validate({ params: versionParams }), versions.getPromptVersion);
