import { model, Schema } from 'mongoose';
import { configSnapshotSchema, executionErrorSchema, metricsSchema, reference, traceEventSchema, traceSummarySchema } from './embedded.js';

const executionSchema = new Schema({
  agentId: { ...reference('Agent'), immutable: true },
  promptVersionId: { ...reference('PromptVersion'), immutable: true },
  source: { type: String, required: true, enum: ['playground', 'test', 'regression'], immutable: true },
  input: { type: String, required: true, maxlength: 30_000, validate: (input) => Boolean(input.trim()) },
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
});

function rejectUnsafeUpdate(update, options) {
  if (Array.isArray(update) || options.overwriteImmutable || options.strict === false || update?.$rename) {
    throw new Error('Use an update that preserves immutable execution fields.');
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

executionSchema.index({ agentId: 1, createdAt: -1 });
executionSchema.index({ promptVersionId: 1, createdAt: -1 });

export const Execution = model('Execution', executionSchema);
