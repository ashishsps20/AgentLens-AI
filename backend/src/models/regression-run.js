import { model, Schema } from 'mongoose';
import { assessmentSchema, assertionList, configSnapshotSchema, finalAssessmentStatuses, reference } from './embedded.js';

const testSnapshotSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  input: { type: String, required: true, trim: true, maxlength: 30_000 },
  assertions: assertionList,
}, { _id: false });

const regressionCaseSchema = new Schema({
  testCaseId: reference('TestCase'),
  testSnapshot: { type: testSnapshotSchema, required: true },
  baselineExecutionId: reference('Execution', false),
  candidateExecutionId: reference('Execution', false),
  baselineAssessment: assessmentSchema,
  candidateAssessment: assessmentSchema,
}, { _id: false });

regressionCaseSchema.pre('validate', function () {
  if (this.baselineExecutionId && this.baselineExecutionId.equals(this.candidateExecutionId)) {
    this.invalidate('candidateExecutionId', 'Use a different execution for each version.');
  }
  if (this.baselineAssessment && !this.baselineExecutionId) {
    this.invalidate('baselineExecutionId', 'A baseline assessment requires an execution.');
  }
  if (this.candidateAssessment && !this.candidateExecutionId) {
    this.invalidate('candidateExecutionId', 'A candidate assessment requires an execution.');
  }
});

const regressionRunSchema = new Schema({
  agentId: { ...reference('Agent'), immutable: true },
  baselineVersionId: { ...reference('PromptVersion'), immutable: true },
  candidateVersionId: { ...reference('PromptVersion'), immutable: true },
  configSnapshot: { type: configSnapshotSchema, required: true, immutable: true },
  cases: {
    type: [regressionCaseSchema],
    required: true,
    validate: {
      validator: (cases) => cases.length > 0 && cases.every(Boolean)
        && new Set(cases.map((entry) => String(entry.testCaseId))).size === cases.length,
      message: 'Provide at least one case and include each test case only once.',
    },
  },
  status: { type: String, required: true, enum: ['pending', 'running', 'completed', 'failed'], default: 'pending' },
  completedAt: {
    type: Date,
    required() { return this.status === 'completed' || this.status === 'failed'; },
  },
}, { timestamps: true });

regressionRunSchema.pre('validate', function () {
  if (this.baselineVersionId && this.baselineVersionId.equals(this.candidateVersionId)) {
    this.invalidate('candidateVersionId', 'Use two different prompt versions.');
  }
  if (this.completedAt && ['pending', 'running'].includes(this.status)) {
    this.invalidate('completedAt', 'Only finished regression runs have a completion timestamp.');
  }
  if (this.status === 'completed' && this.cases?.some((entry) => {
    return !finalAssessmentStatuses.includes(entry?.baselineAssessment?.status)
      || !finalAssessmentStatuses.includes(entry?.candidateAssessment?.status);
  })) {
    this.invalidate('cases', 'A completed regression needs both final assessments for each test case.');
  }
});

regressionRunSchema.index({ agentId: 1, createdAt: -1 });

export const RegressionRun = model('RegressionRun', regressionRunSchema);
