import { z } from 'zod';
import { config } from '../config.js';
import { agentParams, objectId } from './agent.validator.js';

const normalizedId = objectId.transform((value) => value.toLowerCase());
export const regressionAgentParams = agentParams.extend({ agentId: normalizedId });
export const regressionParams = regressionAgentParams.extend({ regressionId: normalizedId });
export const createRegressionBody = z.strictObject({
  baselineVersionId: normalizedId,
  candidateVersionId: normalizedId,
  testCaseIds: z.array(normalizedId).min(1).max(3)
    .refine((ids) => ids.length <= config.REGRESSION_MAX_CASES, 'Too many test cases for this server.')
    .refine((ids) => new Set(ids).size === ids.length, 'Test cases must be unique.'),
}).refine((body) => body.baselineVersionId !== body.candidateVersionId, {
  path: ['candidateVersionId'], message: 'Choose two different prompt versions.',
});
