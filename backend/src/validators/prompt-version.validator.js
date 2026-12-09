import { z } from 'zod';
import { agentParams, objectId } from './agent.validator.js';

export const versionParams = agentParams.extend({ versionId: objectId });

export const createVersionBody = z.strictObject({
  systemPrompt: z.string().max(30_000).refine((prompt) => prompt.trim().length > 0, 'Provide a nonblank system prompt.'),
  changeNote: z.string().trim().max(2000).optional(),
});
