import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { endpointTemplate } from './tools/definition.js';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ }).default('http://localhost:5173'),
  MONGODB_URI: z.string().trim().optional(),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  JWT_ACCESS_SECRET: z.string().min(32).optional(),
  JWT_REFRESH_SECRET: z.string().min(32).optional(),
  AUTH_COOKIE_SAME_SITE: z.enum(['lax', 'none']).default('lax'),
  EXECUTION_MAX_ROUNDS: z.coerce.number().int().min(1).max(12).default(5),
  EXECUTION_MAX_TOOL_CALLS: z.coerce.number().int().min(0).max(40).default(10),
  EXECUTION_TIMEOUT_MS: z.coerce.number().int().min(1).max(120_000).default(45_000),
  EXECUTION_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1).max(8192).default(1024),
  EXECUTION_MAX_INPUT_CHARS: z.coerce.number().int().min(1).max(30_000).default(4000),
  EXECUTION_MAX_TRACE_EVENTS: z.coerce.number().int().min(1).max(250).default(100),
  EXECUTION_MAX_TRACE_BYTES: z.coerce.number().int().min(1024).max(1_048_576).default(524_288),
  EXECUTION_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  EXECUTION_MODEL_REQUESTS_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(60),
  REGRESSION_MAX_CASES: z.coerce.number().int().min(1).max(3).default(3),
  REGRESSION_TIMEOUT_MS: z.coerce.number().int().min(1).max(120_000).default(90_000),
  HTTP_TOOL_ALLOWED_ENDPOINTS: z.string().prefault('').transform((value) =>
    value.split(',').map((endpoint) => endpoint.trim()).filter(Boolean),
  ).pipe(z.array(endpointTemplate).max(50)),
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
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (env.NODE_ENV === 'production' && !env[key]) {
      context.addIssue({ code: 'custom', path: [key], message: 'A JWT signing secret is required in production.' });
    }
  }
  if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    context.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'Use distinct JWT signing secrets.' });
  }
  if (env.AUTH_COOKIE_SAME_SITE === 'none' && env.NODE_ENV !== 'production') {
    context.addIssue({ code: 'custom', path: ['AUTH_COOKIE_SAME_SITE'], message: 'Cross-site cookies require production HTTPS.' });
  }
});

export const config = envSchema.parse(process.env);
config.JWT_ACCESS_SECRET ??= randomBytes(48).toString('base64url');
config.JWT_REFRESH_SECRET ??= randomBytes(48).toString('base64url');
export const serverCredentials = () =>
  [config.JWT_ACCESS_SECRET, config.JWT_REFRESH_SECRET, config.GEMINI_API_KEY, config.MONGODB_URI].filter(Boolean);
