import { z } from 'zod';
import { toolNameSchema } from '../tools/definition.js';

export { registerToolSchema as registerToolBody } from '../tools/definition.js';
export const toolParams = z.strictObject({ toolName: toolNameSchema });
