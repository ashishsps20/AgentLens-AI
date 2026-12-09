import { Schema } from 'mongoose';
import { argumentAssertion, assertionTypes, isBoundedExpectedValue, isSafeArgumentPath, maxAssertions } from '../evaluation/assertions.js';
import { maxAgentTools, snapshotToolSchema } from '../tools/definition.js';

const embedded = { _id: false };

export function reference(model, required = true) {
  return { type: Schema.Types.ObjectId, ref: model, required };
}

export const toolList = {
  type: [{ type: String, trim: true, required: true, maxlength: 100 }],
  default: [],
  validate: {
    validator: (tools) => Array.isArray(tools) && new Set(tools).size === tools.length,
    message: 'Tool names must be unique.',
  },
};

export const configSnapshotSchema = new Schema({
  model: { type: String, required: true, trim: true, maxlength: 150 },
  allowedTools: toolList,
  temperature: { type: Number, min: 0, validate: Number.isFinite },
  maxRounds: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  maxToolCalls: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  timeoutMs: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  maxOutputTokens: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  toolRegistryVersion: { type: String, required: true, trim: true, maxlength: 100 },
  maxTraceEvents: { type: Number, min: 1, max: 250, validate: Number.isSafeInteger },
  maxTraceBytes: { type: Number, min: 1024, max: 1_048_576, validate: Number.isSafeInteger },
  toolDefinitions: {
    type: [Schema.Types.Mixed],
    default: undefined,
    castNonArrays: false,
    validate: {
      validator(definitions) {
        if (!Array.isArray(definitions) || definitions.length > maxAgentTools
            || definitions.length !== this.allowedTools?.length) return false;
        const remaining = new Set(this.allowedTools);
        return definitions.every((definition) => snapshotToolSchema.safeParse(definition).success
          && remaining.delete(definition.name));
      },
      message: 'Snapshot definitions must be valid and match the selected tools exactly.',
    },
  },
}, { ...embedded, minimize: false });

const eventTypes = [
  'model_request', 'model_response', 'tool_call', 'tool_rejected', 'tool_started', 'tool_result', 'tool_error',
  'tool_fallback', 'error',
];

function isToolEvent() {
  return this.type?.startsWith('tool_');
}

export const traceEventSchema = new Schema({
  type: { type: String, enum: eventTypes, required: true },
  at: { type: Date, required: true, default: Date.now },
  toolName: {
    type: String,
    maxlength: 100,
    required: isToolEvent,
    validate: (name) => Boolean(name.trim()),
  },
  toolCallId: { type: String, trim: true, maxlength: 200, required: isToolEvent },
  data: Schema.Types.Mixed,
}, { ...embedded, minimize: false });

const countField = { type: Number, min: 0, validate: Number.isSafeInteger };

export const metricsSchema = new Schema({
  latencyMs: { type: Number, min: 0, validate: Number.isFinite },
  inputTokens: { type: Number, min: 0, validate: Number.isSafeInteger },
  outputTokens: { type: Number, min: 0, validate: Number.isSafeInteger },
  totalTokens: { type: Number, min: 0, validate: Number.isSafeInteger },
  modelRequests: countField,
  attemptedToolCalls: countField,
  executedTools: countField,
  successfulTools: countField,
  rejectedTools: countField,
  tokenUsage: { type: String, enum: ['complete', 'partial', 'unavailable'] },
}, embedded);

export const traceSummarySchema = new Schema({
  complete: { type: Boolean, required: true },
  omittedEvents: { ...countField, required: true },
  omittedPayloads: { ...countField, required: true },
}, embedded);

export const executionErrorSchema = new Schema({
  code: { type: String, required: true, trim: true, maxlength: 100 },
  message: { type: String, required: true, trim: true, maxlength: 2000 },
}, embedded);

const assertionSchema = new Schema({
  type: {
    type: String,
    required: true,
    enum: assertionTypes,
  },
  toolName: { type: String, required: true, trim: true, maxlength: 100 },
  argumentPath: {
    type: String,
    trim: true,
    maxlength: 200,
    validate: { validator: isSafeArgumentPath, message: 'Use a safe dot-separated argument path.' },
    required() { return this.type === argumentAssertion; },
  },
  expectedValue: { type: Schema.Types.Mixed, validate: isBoundedExpectedValue },
}, { ...embedded, minimize: false });

assertionSchema.pre('validate', function () {
  if (this.type === argumentAssertion && this.expectedValue === undefined) {
    this.invalidate('expectedValue', 'An argument assertion requires an expected value.');
  }
  if (this.type !== argumentAssertion && (this.argumentPath != null || this.expectedValue !== undefined)) {
    this.invalidate('argumentPath', 'Argument fields only apply to argument assertions.');
  }
});

export const assertionList = {
  type: [assertionSchema],
  required: true,
  validate: {
    validator: (assertions) => assertions.length > 0 && assertions.length <= maxAssertions && assertions.every(Boolean),
    message: 'Provide between 1 and 20 assertions without empty entries.',
  },
};

export const testSnapshotSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  input: { type: String, required: true, trim: true, maxlength: 30_000 },
  assertions: assertionList,
}, { ...embedded, minimize: false });

const assessmentDetailSchema = new Schema({
  assertionIndex: {
    type: Number, min: 0, validate: Number.isSafeInteger,
    required() { return this.state === 'passed' || this.state === 'failed'; },
  },
  state: { type: String, required: true, enum: ['passed', 'failed', 'error'] },
  type: { type: String, enum: assertionTypes },
  toolName: { type: String, maxlength: 100 },
  expected: Schema.Types.Mixed,
  observed: Schema.Types.Mixed,
  observedMissing: Boolean,
  expectedOmitted: Boolean,
  observedOmitted: Boolean,
  message: { type: String, required: true, trim: true, maxlength: 2000 },
  toolCallId: { type: String, trim: true, maxlength: 200 },
}, { ...embedded, minimize: false });

export const finalAssessmentStatuses = ['passed', 'failed', 'error'];

export const assessmentSchema = new Schema({
  status: { type: String, required: true, enum: [...finalAssessmentStatuses, 'not_evaluated'] },
  details: { type: [assessmentDetailSchema], default: [] },
  summary: new Schema({
    passed: { ...countField, required: true },
    failed: { ...countField, required: true },
    unevaluated: { ...countField, required: true },
  }, embedded),
}, embedded);

assessmentSchema.pre('validate', function () {
  const states = this.details?.map((detail) => detail?.state) ?? [];
  const valid = {
    passed: states.every((state) => state === 'passed'),
    failed: states.includes('failed') && states.every((state) => state === 'passed' || state === 'failed'),
    error: states.includes('error') && states.every((state) => ['passed', 'failed', 'error'].includes(state)),
    not_evaluated: states.length === 0,
  };
  if (valid[this.status] === false) this.invalidate('details', 'Assessment details must match the assessment status.');
});
