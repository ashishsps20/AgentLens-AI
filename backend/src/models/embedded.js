import { Schema } from 'mongoose';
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
  'model_request', 'model_response', 'tool_call', 'tool_rejected', 'tool_started', 'tool_result', 'tool_error', 'error',
];

function isToolEvent() {
  return this.type?.startsWith('tool_');
}

export const traceEventSchema = new Schema({
  type: { type: String, enum: eventTypes, required: true },
  at: { type: Date, required: true, default: Date.now },
  toolName: {
    type: String,
    trim: true,
    maxlength: 100,
    required: isToolEvent,
  },
  toolCallId: { type: String, trim: true, maxlength: 200, required: isToolEvent },
  data: Schema.Types.Mixed,
}, embedded);

export const metricsSchema = new Schema({
  latencyMs: { type: Number, min: 0, validate: Number.isFinite },
  inputTokens: { type: Number, min: 0, validate: Number.isSafeInteger },
  outputTokens: { type: Number, min: 0, validate: Number.isSafeInteger },
  totalTokens: { type: Number, min: 0, validate: Number.isSafeInteger },
}, embedded);

export const executionErrorSchema = new Schema({
  code: { type: String, required: true, trim: true, maxlength: 100 },
  message: { type: String, required: true, trim: true, maxlength: 2000 },
}, embedded);

const argumentAssertion = 'tool_argument_equals';

const assertionSchema = new Schema({
  type: {
    type: String,
    required: true,
    enum: ['tool_attempted', 'tool_executed', argumentAssertion, 'tool_not_attempted', 'tool_not_executed'],
  },
  toolName: { type: String, required: true, trim: true, maxlength: 100 },
  argumentPath: {
    type: String,
    trim: true,
    maxlength: 200,
    match: /^[^.\s]+(?:\.[^.\s]+)*$/,
    required() { return this.type === argumentAssertion; },
  },
  expectedValue: Schema.Types.Mixed,
}, embedded);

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
    validator: (assertions) => assertions.length > 0 && assertions.every(Boolean),
    message: 'Provide at least one assertion and omit empty entries.',
  },
};

const assessmentDetailSchema = new Schema({
  assertionIndex: {
    type: Number, min: 0, validate: Number.isSafeInteger,
    required() { return this.state === 'passed' || this.state === 'failed'; },
  },
  state: { type: String, required: true, enum: ['passed', 'failed', 'error'] },
  expected: Schema.Types.Mixed,
  observed: Schema.Types.Mixed,
  message: { type: String, required: true, trim: true, maxlength: 2000 },
  toolCallId: { type: String, trim: true, maxlength: 200 },
}, embedded);

export const finalAssessmentStatuses = ['passed', 'failed', 'error'];

export const assessmentSchema = new Schema({
  status: { type: String, required: true, enum: [...finalAssessmentStatuses, 'not_evaluated'] },
  details: { type: [assessmentDetailSchema], default: [] },
}, embedded);

assessmentSchema.pre('validate', function () {
  const states = this.details?.map((detail) => detail?.state) ?? [];
  const valid = {
    passed: states.every((state) => state === 'passed'),
    failed: states.includes('failed') && states.every((state) => state === 'passed' || state === 'failed'),
    error: states.includes('error') && states.every((state) => state === 'passed' || state === 'error'),
    not_evaluated: states.length === 0,
  };
  if (valid[this.status] === false) this.invalidate('details', 'Assessment details must match the assessment status.');
});
