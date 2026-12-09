import { z } from 'zod';

export const maxAgentTools = 20;
const maxParameters = 20;
const maxMockBytes = 16 * 1024;
const dangerousKeys = new Set(['__proto__', 'prototype', 'constructor']);
export const isSafeToolField = (name) => !dangerousKeys.has(name);
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export const toolNameSchema = z.string().trim().regex(identifier, 'Expected a function name of up to 64 letters, digits, or underscores.')
  .refine(isSafeToolField, 'Unsafe function name.');
const parameterName = z.string().regex(identifier).refine(isSafeToolField, 'Unsafe parameter name.');

function namedFields(valueSchema) {
  return z.custom((value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length <= maxParameters && Object.keys(value).every((key) => parameterName.safeParse(key).success),
  { message: 'Expected at most 20 safely named properties.' }).pipe(z.record(parameterName, valueSchema));
}

const numericConstraints = {
  minimum: z.number().optional(),
  maximum: z.number().optional(),
};
const parameterDescription = z.string().trim().min(1).max(300).optional();

function parameterSchema(allowDateFormat) {
  const property = z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('string'), description: parameterDescription,
      ...(allowDateFormat ? { format: z.literal('date').optional() } : {}),
    }),
    z.strictObject({ type: z.literal('number'), description: parameterDescription, ...numericConstraints }),
    z.strictObject({ type: z.literal('integer'), description: parameterDescription, ...numericConstraints }),
    z.strictObject({ type: z.literal('boolean'), description: parameterDescription }),
  ]).refine(({ minimum, maximum }) => minimum === undefined || maximum === undefined || minimum <= maximum,
  'Minimum cannot exceed maximum.');

  return z.strictObject({
    type: z.literal('object'),
    properties: namedFields(property),
    required: z.array(parameterName).max(maxParameters).default([]),
    additionalProperties: z.literal(false).default(false),
  }).superRefine(({ properties, required }, context) => {
    if (new Set(required).size !== required.length || required.some((name) => !Object.hasOwn(properties, name))) {
      context.addIssue({ code: 'custom', path: ['required'], message: 'Required names must be unique and declared in properties.' });
    }
  });
}

const endpointPattern = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?(?:\/(?:[A-Za-z0-9_-][A-Za-z0-9._~-]*|\{[A-Za-z_][A-Za-z0-9_]{0,63}\}))*\/?$/;
export const endpointTemplate = z.string().max(500).regex(endpointPattern,
  'Expected a fixed HTTPS host and path, with optional full-segment path placeholders.');

const httpConfig = z.strictObject({
  method: z.literal('GET'),
  endpoint: endpointTemplate,
  path: namedFields(parameterName).default({}),
  query: namedFields(parameterName).default({}),
});

function isBoundedJson(value, depth = 0) {
  if (depth > 12) return false;
  if (Array.isArray(value)) return value.every((item) => isBoundedJson(item, depth + 1));
  if (value !== null && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    return (prototype === Object.prototype || prototype === null)
      && Object.entries(value).every(([key, item]) => isSafeToolField(key) && isBoundedJson(item, depth + 1));
  }
  return value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value);
}

const mockResponse = z.custom((value) => isBoundedJson(value)
  && Buffer.byteLength(JSON.stringify(value)) <= maxMockBytes,
{ message: 'Provide a JSON response of at most 16 KiB and 12 nested levels.' });

const metadata = {
  name: toolNameSchema,
  description: z.string().trim().min(1).max(1000),
  parameterSchema: parameterSchema(false),
};

const httpDefinition = z.strictObject({
  ...metadata, type: z.literal('http'), httpConfig, fallbackResponse: mockResponse.optional(),
});
const mockDefinition = z.strictObject({ ...metadata, type: z.literal('mock'), mockResponse });

function validateHttpMappings(definition, context) {
  if (definition.type !== 'http') return;
  const { endpoint, path, query } = definition.httpConfig;
  const { properties, required } = definition.parameterSchema;
  const placeholders = [...endpoint.matchAll(/\{([^{}]+)\}/g)].map(([, name]) => name);

  if (new Set(placeholders).size !== Object.keys(path).length
      || placeholders.some((name) => !Object.hasOwn(path, name))) {
    context.addIssue({ code: 'custom', path: ['httpConfig', 'path'], message: 'Map every path placeholder and no extra paths.' });
  }
  if (Object.values(path).some((argument) => !required.includes(argument))) {
    context.addIssue({ code: 'custom', path: ['httpConfig', 'path'], message: 'Path arguments must be declared as required.' });
  }
  if (Object.values(query).some((argument) => !Object.hasOwn(properties, argument))) {
    context.addIssue({ code: 'custom', path: ['httpConfig', 'query'], message: 'Query arguments must be declared in properties.' });
  }
}

export const registerToolSchema = z.discriminatedUnion('type', [httpDefinition, mockDefinition])
  .superRefine(validateHttpMappings);

const version = z.number().int().positive();
export const snapshotToolSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...metadata, type: z.literal('builtin'), parameterSchema: parameterSchema(true), version }),
  httpDefinition.extend({ version }),
  mockDefinition.extend({ version }),
]).superRefine(validateHttpMappings);
