import 'dotenv/config';
import { z } from 'zod';
import { endpointTemplate } from './tools/definition.js';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ }).default('http://localhost:5173'),
  MONGODB_URI: z.string().trim().optional(),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  HTTP_TOOL_ALLOWED_ENDPOINTS: z.string().prefault('').transform((value) =>
    value.split(',').map((endpoint) => endpoint.trim()).filter(Boolean),
  ).pipe(z.array(endpointTemplate).max(50)),
  HTTP_TOOL_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  HTTP_TOOL_TIMEOUT_MS: z.coerce.number().int().min(1).max(60_000).default(5_000),
  TOOL_MAX_ARGUMENT_BYTES: z.coerce.number().int().min(1).max(65_536).default(8_192),
  TOOL_MAX_RESULT_BYTES: z.coerce.number().int().min(1).max(262_144).default(65_536),
}).superRefine((env, context) => {
  if (env.NODE_ENV === 'production' && !env.MONGODB_URI) {
    context.addIssue({
      code: 'custom',
      path: ['MONGODB_URI'],
      message: 'MONGODB_URI is required in production.',
    });
  }
});

export const config = envSchema.parse(process.env);
