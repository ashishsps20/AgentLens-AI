import { z } from 'zod';
import { config } from '../config.js';
import { argumentAssertion, assertionTypes, isBoundedExpectedValue, isSafeArgumentPath, maxAssertions } from '../evaluation/assertions.js';
import { toolNameSchema } from '../tools/definition.js';
import { agentParams, objectId } from './agent.validator.js';

const assertion = z.union([
  z.strictObject({
    type: z.literal(argumentAssertion),
    toolName: toolNameSchema,
    argumentPath: z.string().refine(isSafeArgumentPath, 'Use a safe dot-separated argument path.'),
    expectedValue: z.custom(isBoundedExpectedValue, 'Provide a JSON value up to 4 KiB.'),
  }),
  z.strictObject({ type: z.enum(assertionTypes.filter((type) => type !== argumentAssertion)), toolName: toolNameSchema }),
]);

export const createTestCaseBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  input: z.string().refine((input) => input.length <= config.EXECUTION_MAX_INPUT_CHARS && Boolean(input.trim()),
    'Input must be nonblank and within the server character limit.'),
  assertions: z.array(assertion).min(1).max(maxAssertions),
});

export const updateTestCaseBody = createTestCaseBody.partial().refine(
  (fields) => Object.keys(fields).length > 0,
  'Provide at least one field to update.',
);

export const testCaseParams = agentParams.extend({ testCaseId: objectId });
export const runTestCaseBody = z.strictObject({ promptVersionId: objectId });
