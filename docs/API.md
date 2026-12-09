# AgentLens AI API reference

The local API is at `http://localhost:3000/api`. Paths below include the `/api` prefix. IDs in paths are MongoDB ObjectIds unless the path uses `:toolName`. JSON examples use illustrative IDs and fictional data. Long responses are shown as excerpts.

[Authentication](#authentication-and-request-conventions) · [Agents](#agents) · [Prompt versions](#prompt-versions) · [Dynamic tools](#dynamic-tools) · [Executions and logs](#playground-execution-and-saved-logs) · [Test cases](#test-cases) · [Test case execution](#test-case-execution) · [Regression testing](#regression-testing)

## Authentication and request conventions

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /api/health` | Public | `200` with `{"status":"ok"}` |
| `POST /api/auth/signup` | `name`, `email`, `password` | `201` with `data.id`, `data.name`, `data.email`, and two cookies |
| `POST /api/auth/login` | `email`, `password` | `200` with the same profile shape and two cookies |
| `GET /api/auth/me` | Access cookie | `200` with the signed-in profile |
| `POST /api/auth/refresh` | Refresh cookie | `204` with rotated cookies |
| `POST /api/auth/logout` | Current session cookies | `204` with cookies cleared and the session revoked |

All workspace endpoints below require the `agentlens_access` HttpOnly cookie. The `agentlens_refresh` cookie is scoped to `/api/auth`. Sign in with a browser that sends credentials or keep the server’s cookies in your HTTP client. Use `Content-Type: application/json` for JSON bodies. All state-changing requests require an `Origin` header matching the backend’s `FRONTEND_ORIGIN`.

Example local signup using curl in a POSIX shell. This creates a disposable example account and saves the issued cookies outside the project.

```bash
jar="$(mktemp)"
curl -sS -c "$jar" \
  -H 'Origin: http://localhost:5173' \
  -H 'Content-Type: application/json' \
  --data '{"name":"Demo Reviewer","email":"reviewer@example.test","password":"local-example-only"}' \
  http://localhost:3000/api/auth/signup
curl -sS -b "$jar" http://localhost:3000/api/agents
```

Successful workspace responses use `{"data": ...}`. Agent, execution, test case, and regression lists also return `pagination` with `page`, `limit`, `total`, and `totalPages`. Their default page is 1 and default page size is 20. Maximum values are 10,000 and 100, respectively.

### Error format

```json
{
  "error": {
    "code": "INVALID_REQUEST",
    "message": "Request validation failed.",
    "details": [
      {
        "path": ["body", "name"],
        "message": "Expected a function name of up to 64 letters, digits, or underscores."
      }
    ]
  }
}
```

| Status | Codes and meaning |
| --- | --- |
| `400` | `INVALID_REQUEST` for validation, `INVALID_JSON` for malformed JSON, and `SENSITIVE_INPUT` when a request body contains a configured server credential |
| `401` | `AUTH_REQUIRED` for a missing, expired, or revoked session, or `INVALID_CREDENTIALS` for a failed login |
| `403` | `ORIGIN_NOT_ALLOWED` for a write from a missing or mismatched origin |
| `404` | Resource-specific errors such as `AGENT_NOT_FOUND`, `VERSION_NOT_FOUND`, `EXECUTION_NOT_FOUND`, `TOOL_NOT_FOUND`, `TEST_CASE_NOT_FOUND`, and `REGRESSION_NOT_FOUND`. Out-of-scope resource IDs also return `404` |
| `409` | Conflicts such as `EMAIL_IN_USE`, `VERSION_CONFLICT`, `TOOL_NAME_CONFLICT`, or `REGRESSION_HTTP_ENDPOINT_NOT_APPROVED` |
| `413` | `BODY_TOO_LARGE` for an oversized request body |
| `429` | Request, concurrency, or model-budget limits, including `RATE_LIMITED`, `AUTH_RATE_LIMITED`, `EXECUTION_RATE_LIMITED`, `EXECUTION_CONCURRENCY_LIMIT`, `REGRESSION_CONCURRENCY_LIMIT`, and `MODEL_REQUEST_BUDGET_EXHAUSTED` |
| `503` | Persistence failures such as `EXECUTION_PERSISTENCE_FAILED` and `REGRESSION_PERSISTENCE_FAILED`. Details may include the allocated `executionId` or `regressionId` |

`error.details` is optional. A successfully persisted execution or comparison can return `201` with a failed run status. Check the result state in the body and the error saved with that run.

## Agents

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/agents` | Required `name`, optional `description` and `allowedTools` | `201` with the created agent |
| `GET /api/agents?page=1&limit=20` | Optional pagination | `200` with the account’s agents and pagination |
| `GET /api/agents/:agentId` | Agent ID | `200` with the agent |
| `PATCH /api/agents/:agentId` | At least one of `name`, `description`, or `allowedTools` | `200` with the updated agent |

Example body for `POST /api/agents` after registering the mock tool below.

```json
{"name":"Inventory assistant","description":"Answers demo stock questions.","allowedTools":["inventory_lookup"]}
```

Example `201` response excerpt. The API derives `userId` from the session.

```json
{"data":{"_id":"507f1f77bcf86cd799439011","userId":"507f1f77bcf86cd799439010","name":"Inventory assistant","description":"Answers demo stock questions.","allowedTools":["inventory_lookup"]}}
```

An example PATCH body is `{"description":"Checks fictional stock by item."}`. Supply the complete tool-name array to replace `allowedTools`. Tool names must be registered in the caller’s workspace or available in the built-in catalog.

## Prompt versions

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/agents/:agentId/versions` | Required `systemPrompt`, optional `changeNote` | `201` with a newly numbered version |
| `GET /api/agents/:agentId/versions` | Agent ID | `200` with all versions in descending version order |
| `GET /api/agents/:agentId/versions/:versionId` | Agent and version IDs | `200` with the selected version |

```json
{"systemPrompt":"Call inventory_lookup with the requested item before answering.","changeNote":"Initial inventory prompt"}
```

Example create response excerpt.

```json
{"data":{"_id":"507f1f77bcf86cd799439012","agentId":"507f1f77bcf86cd799439011","version":1,"systemPrompt":"Call inventory_lookup with the requested item before answering.","changeNote":"Initial inventory prompt"}}
```

The server assigns `version`. Create another version to change a prompt. Concurrent version allocation can return `409 VERSION_CONFLICT`.

## Dynamic tools

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/tools` | A mock or HTTP definition | `201` with tool metadata |
| `GET /api/tools` | No body | `200` with built-in and account-owned tool metadata |
| `GET /api/tools/:toolName` | Function name | `200` with metadata |

Mock registration body. Its response is simulated.

```json
{
  "name": "inventory_lookup",
  "description": "Returns fictional inventory for an item.",
  "type": "mock",
  "parameterSchema": {
    "type": "object",
    "properties": {"item":{"type":"string"}},
    "required": ["item"],
    "additionalProperties": false
  },
  "mockResponse": {"stock":12}
}
```

Example response. Registration uses `parameterSchema`, and metadata returns `parameters`.

```json
{"data":{"name":"inventory_lookup","description":"Returns fictional inventory for an item.","type":"mock","parameters":{"type":"object","properties":{"item":{"type":"string"}},"required":["item"],"additionalProperties":false},"version":1}}
```

HTTP registration body. The example endpoint is a placeholder for an operator-approved template.

```json
{
  "name": "live_inventory",
  "description": "Reads inventory from an approved endpoint.",
  "type": "http",
  "parameterSchema": {
    "type": "object",
    "properties": {"item":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":20}},
    "required": ["item"],
    "additionalProperties": false
  },
  "httpConfig": {
    "method": "GET",
    "endpoint": "https://inventory.example.com/items/{sku}",
    "path": {"sku":"item"},
    "query": {"limit":"limit"}
  },
  "fallbackResponse": {"stock":null}
}
```

HTTP metadata adds `endpointApproved` and `hasFallback`. The path mapping keys are template placeholders, query mapping keys are outgoing query names, and their values refer to declared tool arguments. Every path mapping uses a required argument. Tool names begin with a letter or underscore and contain up to 64 letters, digits, or underscores. Custom schemas support `string`, `boolean`, `number`, and `integer` properties. Numbers can have `minimum` and `maximum` bounds. Invalid approval or fallback validation can return `400 ENDPOINT_NOT_ALLOWED` or `400 INVALID_FALLBACK_RESPONSE`.

## Playground execution and saved logs

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/agents/:agentId/executions` | `promptVersionId` and `input` | `201` with the saved execution and its URL in `Location` |
| `GET /api/agents/:agentId/executions?page=1&limit=20` | Optional pagination | `200` with execution summaries and pagination |
| `GET /api/agents/:agentId/executions/:executionId` | Agent and execution IDs | `200` with the saved execution and trace |

```json
{"promptVersionId":"507f1f77bcf86cd799439012","input":"How many demo widgets are in stock?"}
```

Example execution detail response excerpt. The same shape is returned after a playground run completes.

```json
{
  "data": {
    "_id": "507f1f77bcf86cd799439013",
    "agentId": "507f1f77bcf86cd799439011",
    "promptVersionId": "507f1f77bcf86cd799439012",
    "source": "playground",
    "input": "How many demo widgets are in stock?",
    "status": "succeeded",
    "finalResponse": "The demo inventory shows 12 widgets in stock.",
    "trace": [
      {
        "type": "tool_result",
        "at": "2026-01-01T00:00:00.000Z",
        "toolName": "inventory_lookup",
        "toolCallId": "47f1ac3a-c05a-434f-b4f2-b814e20f6eba",
        "data": {"result":{"stock":12},"simulated":true}
      }
    ],
    "traceSummary": {"complete":true,"omittedEvents":0,"omittedPayloads":0},
    "metrics": {"modelRequests":2,"attemptedToolCalls":1,"executedTools":1,"successfulTools":1,"tokenUsage":"unavailable"}
  }
}
```

Execution sources are `playground`, `test`, and `regression`. The detail response includes `configSnapshot` and can include `testCaseId`, `testSnapshot`, `assessment`, and `error`. The list response omits input, final response, trace, snapshots, and assessment details. Trace event types include `model_request`, `model_response`, `tool_call`, `tool_rejected`, `tool_started`, `tool_result`, `tool_error`, `tool_fallback`, and `error`. Failed records store a structured `data.error` object. For example, `{"code":"EXECUTION_TIMEOUT","message":"The execution deadline expired."}`.

## Test cases

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/agents/:agentId/test-cases` | `name`, `input`, and `assertions` | `201` with the saved case |
| `GET /api/agents/:agentId/test-cases?page=1&limit=20` | Optional pagination | `200` with cases and pagination |
| `GET /api/agents/:agentId/test-cases/:testCaseId` | Agent and test case IDs | `200` with the saved case |
| `PATCH /api/agents/:agentId/test-cases/:testCaseId` | At least one of `name`, `input`, or `assertions` | `200` with the updated case |

```json
{
  "name": "Check the inventory tool and item",
  "input": "How many demo widgets are in stock?",
  "assertions": [
    {"type":"tool_executed","toolName":"inventory_lookup"},
    {"type":"tool_argument_equals","toolName":"inventory_lookup","argumentPath":"item","expectedValue":"widgets"}
  ]
}
```

Example create response excerpt.

```json
{
  "data": {
    "_id": "507f1f77bcf86cd799439014",
    "agentId": "507f1f77bcf86cd799439011",
    "name": "Check the inventory tool and item",
    "input": "How many demo widgets are in stock?",
    "assertions": [
      {"type":"tool_executed","toolName":"inventory_lookup"},
      {"type":"tool_argument_equals","toolName":"inventory_lookup","argumentPath":"item","expectedValue":"widgets"}
    ]
  }
}
```

Use 1–20 assertions. Supported types are `tool_attempted`, `tool_executed`, `tool_not_attempted`, `tool_not_executed`, and `tool_argument_equals`. The last one requires `argumentPath` and a typed JSON `expectedValue`. Positive assertions require a registered tool assigned to the agent. An unavailable positive assertion tool returns `400 TEST_CASE_TOOL_UNAVAILABLE`.

## Test case execution

`POST /api/agents/:agentId/test-cases/:testCaseId/run` accepts the following body.

```json
{"promptVersionId":"507f1f77bcf86cd799439012"}
```

Example `201` response excerpt. Open the execution in `Location` to inspect the saved test snapshot and trace.

```json
{
  "data": {
    "executionId": "507f1f77bcf86cd799439015",
    "executionStatus": "succeeded",
    "assessment": {
      "status": "passed",
      "summary": {"passed":2,"failed":0,"unevaluated":0},
      "details": [
        {
          "assertionIndex": 0,
          "state": "passed",
          "type": "tool_executed",
          "toolName": "inventory_lookup",
          "expected": true,
          "observed": true,
          "toolCallId": "47f1ac3a-c05a-434f-b4f2-b814e20f6eba",
          "message": "Observed a matching handler invocation."
        }
      ]
    }
  }
}
```

`executionStatus` describes the run. `assessment.status` describes the assertion evidence and can be `passed`, `failed`, `error`, or `not_evaluated`. Operational execution errors produce an `error` assessment.

## Regression testing

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/agents/:agentId/regressions` | `baselineVersionId`, `candidateVersionId`, `testCaseIds` | `201` with the saved report and its URL in `Location` |
| `GET /api/agents/:agentId/regressions?page=1&limit=20` | Optional pagination | `200` with saved run summaries and pagination |
| `GET /api/agents/:agentId/regressions/:regressionId` | Agent and regression IDs | `200` with configuration, snapshots, paired execution IDs, and assessments |

Choose two different versions and distinct, existing test cases within the batch limit. Example request.

```json
{"baselineVersionId":"507f1f77bcf86cd799439012","candidateVersionId":"507f1f77bcf86cd799439016","testCaseIds":["507f1f77bcf86cd799439014"]}
```

Example response excerpt with illustrative assessment statuses.

```json
{
  "data": {
    "_id": "507f1f77bcf86cd799439017",
    "agentId": "507f1f77bcf86cd799439011",
    "baselineVersionId": "507f1f77bcf86cd799439012",
    "candidateVersionId": "507f1f77bcf86cd799439016",
    "status": "completed",
    "cases": [
      {
        "testCaseId": "507f1f77bcf86cd799439014",
        "baselineExecutionId": "507f1f77bcf86cd799439018",
        "candidateExecutionId": "507f1f77bcf86cd799439019",
        "baselineAssessment": {"status":"passed"},
        "candidateAssessment": {"status":"passed"},
        "outcome": "unchanged_passed"
      }
    ],
    "summary": {"selected":1,"completedComparisons":1,"unchanged_passed":1}
  }
}
```

Case outcomes are `improved`, `regressed`, `unchanged_passed`, `unchanged_failed`, and `inconclusive`. Individual rates use `passed / (passed + failed)`. Paired rates consider tests with a pass or fail on both sides. Empty denominators produce `null` rates. The report includes measured latency, token coverage, and activity metrics where available. A failed batch can retain completed case evidence and return a structured `data.error`. An unapproved assigned HTTP tool returns `409 REGRESSION_HTTP_ENDPOINT_NOT_APPROVED` before the batch starts.
