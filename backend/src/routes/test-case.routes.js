import { Router } from 'express';
import * as tests from '../controllers/test-case.controller.js';
import { executionRateLimit } from '../middleware/execution-request.js';
import { validate } from '../middleware/validate.js';
import { agentListQuery, agentParams } from '../validators/agent.validator.js';
import { createTestCaseBody, runTestCaseBody, testCaseParams, updateTestCaseBody } from '../validators/test-case.validator.js';

export const testCaseRouter = Router({ mergeParams: true });

testCaseRouter.post('/', validate({ params: agentParams, body: createTestCaseBody }), tests.createTestCase);
testCaseRouter.get('/', validate({ params: agentParams, query: agentListQuery }), tests.listTestCases);
testCaseRouter.get('/:testCaseId', validate({ params: testCaseParams }), tests.getTestCase);
testCaseRouter.patch('/:testCaseId', validate({ params: testCaseParams, body: updateTestCaseBody }), tests.updateTestCase);
testCaseRouter.post('/:testCaseId/run', executionRateLimit,
  validate({ params: testCaseParams, body: runTestCaseBody }), tests.runTestCase);
