import { z } from 'zod';
import { config } from '../config.js';
import { agentParams, objectId } from './agent.validator.js';

export const executionParams = agentParams.extend({ executionId: objectId });

export const createExecutionBody = z.strictObject({
  promptVersionId: objectId,
  input: z.string().refine((input) => input.length <= config.EXECUTION_MAX_INPUT_CHARS && Boolean(input.trim()),
    'Input must be nonblank and within the server character limit.'),
});
