import { model, Schema } from 'mongoose';
import {
  assessmentSchema, configSnapshotSchema, executionErrorSchema, metricsSchema,
  reference, testSnapshotSchema, traceEventSchema, traceSummarySchema,
} from './embedded.js';

const executionSchema = new Schema({
  userId: { ...reference('User'), immutable: true },
  agentId: { ...reference('Agent'), immutable: true },
  promptVersionId: { ...reference('PromptVersion'), immutable: true },
  source: { type: String, required: true, enum: ['playground', 'test', 'regression'], immutable: true },
  input: { type: String, required: true, maxlength: 30_000, validate: (input) => Boolean(input.trim()) },
  testCaseId: { ...reference('TestCase', false), immutable: true },
  testSnapshot: { type: testSnapshotSchema, immutable: true },
  assessment: assessmentSchema,
  finalResponse: String,
  status: { type: String, required: true, enum: ['pending', 'running', 'succeeded', 'failed'], default: 'pending' },
  configSnapshot: { type: configSnapshotSchema, required: true, immutable: true },
  trace: { type: [traceEventSchema], default: [] },
  traceSummary: traceSummarySchema,
  metrics: metricsSchema,
  error: {
    type: executionErrorSchema,
    required() { return this.status === 'failed'; },
  },
  completedAt: {
    type: Date,
    required() { return this.status === 'succeeded' || this.status === 'failed'; },
  },
}, { timestamps: true });

executionSchema.pre('validate', function () {
  if (this.error && this.status !== 'failed') this.invalidate('error', 'Only failed executions have an error.');
  if (this.completedAt && ['pending', 'running'].includes(this.status)) {
    this.invalidate('completedAt', 'Only finished executions have a completion timestamp.');
  }
  if (Boolean(this.testCaseId) !== Boolean(this.testSnapshot)) {
    this.invalidate('testSnapshot', 'A test case reference and snapshot must be stored together.');
  }
});

function rejectTestSnapshotEdit() {
  throw new Error('A saved test case snapshot cannot be changed.');
}

executionSchema.pre('save', function () {
  if (!this.isNew && (this.isModified('testSnapshot') || this.isModified('testCaseId'))) rejectTestSnapshotEdit();
});

function rejectUnsafeUpdate(update, options) {
  if (Array.isArray(update) || options.overwriteImmutable || options.strict === false || update?.$rename) {
    throw new Error('Use an update that preserves immutable execution fields.');
  }
  for (const [key, value] of Object.entries(update ?? {})) {
    const paths = key.startsWith('$') ? Object.keys(value ?? {}) : [key];
    if (paths.some((path) => /^(?:testSnapshot|testCaseId)(?:\.|$)/.test(path))) rejectTestSnapshotEdit();
  }
}

function rejectReplacement() {
  throw new Error('Execution replacement would bypass immutable field protection.');
}

executionSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate'], function () {
  rejectUnsafeUpdate(this.getUpdate(), this.getOptions());
});
executionSchema.pre(['replaceOne', 'findOneAndReplace'], rejectReplacement);
executionSchema.pre('bulkWrite', function (operations, options) {
  for (const operation of operations) {
    if (operation.replaceOne) rejectReplacement();
    const update = operation.updateOne ?? operation.updateMany;
    if (update) rejectUnsafeUpdate(update.update, { ...options, ...update });
  }
});

executionSchema.index({ userId: 1, agentId: 1, createdAt: -1 });
executionSchema.index({ promptVersionId: 1, createdAt: -1 });

executionSchema.index({ userId: 1, createdAt: -1 });

export const Execution = model('Execution', executionSchema);
