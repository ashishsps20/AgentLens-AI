import { z } from 'zod';
import { maxAgentTools, toolNameSchema } from '../tools/definition.js';

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid MongoDB ObjectId.');
export const agentParams = z.strictObject({ agentId: objectId });

const allowedTools = z.array(toolNameSchema).max(maxAgentTools)
  .refine((tools) => new Set(tools).size === tools.length, 'Tool names must be unique.');

export const createAgentBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  allowedTools: allowedTools.optional(),
});

export const updateAgentBody = createAgentBody.partial().refine(
  (fields) => Object.keys(fields).length > 0,
  'Provide at least one field to update.',
);

function positiveInteger(max, fallback) {
  return z.string().regex(/^\d+$/, 'Expected a positive integer.')
    .transform(Number).pipe(z.number().int().min(1).max(max)).default(fallback);
}

export const agentListQuery = z.strictObject({
  page: positiveInteger(10_000, 1),
  limit: positiveInteger(100, 20),
});
