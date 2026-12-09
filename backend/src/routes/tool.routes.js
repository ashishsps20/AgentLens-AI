import { Router } from 'express';
import { getTool, listTools, registerTool } from '../controllers/tool.controller.js';
import { validate } from '../middleware/validate.js';
import { registerToolBody, toolParams } from '../validators/tool.validator.js';

export const toolRouter = Router();

toolRouter.get('/', listTools);
toolRouter.post('/', validate({ body: registerToolBody }), registerTool);
toolRouter.get('/:toolName', validate({ params: toolParams }), getTool);
