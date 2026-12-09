# AgentLens AI

## Local setup

Use Node.js 22.12 or later in the Node 22 release line and npm. Install from the lockfiles:

```sh
npm --prefix backend ci
npm --prefix frontend ci
```

Copy either package's `.env.example` to `.env` to override its local defaults. Set `MONGODB_URI` and `GEMINI_API_KEY` in the backend environment when those services are available. With a MongoDB URI configured, the API connects before listening.

Start each app in a separate terminal:

```sh
npm --prefix backend run dev
npm --prefix frontend run dev
```

Open http://localhost:5173 and select **Check API**. To check the API directly in Postman, send `GET http://localhost:3000/api/health` and expect HTTP 200 with `{"status":"ok"}`. This check can run without external credentials.

With both credentials set in `backend/.env`, run `npm --prefix backend run check:services` to ping MongoDB and send one small Gemini generation request. The command reports each result without printing credentials. Set `GEMINI_MODEL` to override the default model.

## Frontend workspace

### Pages and API integration

Open the Vite app and choose **Create an account**, or sign in with your email and password. The backend sets HttpOnly cookies. The frontend restores the session when you reload and offers **Log out** in the navbar profile. Credentials stay out of browser storage. Each account sees its own agents, prompt versions, custom tools, test cases, executions, regressions, and dashboard metrics. Built-in tools are available to every account.

| Page | Workflow and API |
| --- | --- |
| Overview `/` | Reads `GET /api/workspace?view=overview` for complete agent, tool and execution totals, saved pass/fail counts, seven UTC days of activity, and recent records. Evaluation pass rate uses only passed and failed assessments. An empty denominator displays “Unavailable.” |
| Agents `/agents` | Searches the agent directory across server pages. Create and edit forms read the unified tool registry and submit to the agents collection or individual agent. |
| Agent details `/agents/:agentId` | Reads configuration and immutable version history. Select a saved prompt as a starting point to see the original next to the editable draft. Saving posts a new version. |
| Tools `/tools`, `/tools/new` | Lists public registry metadata. The registration form builds the parameter schema, previews the Gemini declaration, validates mock JSON, and supports approved GET path/query mappings. Existing definitions are immutable. |
| Playground `/playground` | Select an agent, version and input. Run posts to its executions collection. The response contains the stored output, trace, per-call IDs, terminal error and usage coverage. A completed request can prefill a new test. |
| Executions `/executions` | Lists saved executions for the selected agent using server pagination. Opening a row reads the saved detail, including its configuration, trace and historical test snapshot. |
| Test cases `/test-cases` | Create or edit agent-scoped cases. Use JSON for typed expected values. Negative checks accept arbitrary valid tool identifiers. Running a case posts its prompt version to the case's run endpoint and opens the saved execution and assessment. |
| Regressions `/regressions`, `/regressions/new` | Select distinct versions and cases, review the execution count, then start one synchronous comparison. The saved report links both executions and distinguishes paired rates, independent denominators and incomplete evidence. |

Playground, executions, test cases and regressions also have agent-specific routes under `/agents/:agentId/`. Details use `/agents/:agentId/executions/:executionId` and `/agents/:agentId/regressions/:regressionId`. Refreshing a detail page only reads saved data. The API supports pagination on execution history and does not currently offer source or status filters.

The protected `GET /api/workspace` read endpoint exposes the configured maximum cases per batch, maximum input characters, and HTTP request limits. Its overview view aggregates stored executions separately from the bounded recent lists. Tool metadata excludes HTTP endpoint allowlists and private registration configuration. HTTP execution still depends on the server's current endpoint approval. Regression batches support built-in, mock, and approved HTTP tools.

### Browser walkthrough

1. Start both apps using the local setup above. Sign in and choose **Register tool**. Create a mock named `inventory_lookup` with a description, zero parameters, and simulated JSON response `{"stock":12}`. Use a fresh name if that definition already exists.
2. Create an agent, select the registered tool, and save. In its detail page save a system prompt instructing Gemini to call the tool once, then report its returned stock count.
3. Open **Playground**, select the version, and ask for the stock count. Open the saved execution. Expand the attempted call, handler invocation and result, and compare their call IDs.
4. From the playground result choose **Create test from input**. Name the case, choose **Handler invoked**, select the tool, and save. Run it from **Test cases** against the first version and inspect the saved assertion evidence.
5. Open the agent, choose the first version as the starting point, revise its instructions and save. In **Regressions**, compare the original and revised versions on that case. One case starts two executions. Inspect the paired denominators, case outcome and both linked traces.
6. Refresh the report, navigate back to history, and end the session. Opening a protected deep link again should request the token. The workspace also includes this sequence under **Workflow guide**.

The browser uses a 180-second timeout for expensive POSTs. On a lost connection, check history before starting another run. Configure Vercel to call the Render origin directly and set Render's `FRONTEND_ORIGIN` to the exact frontend origin. Production requires working Atlas access, valid Gemini access with available quota, and two distinct JWT signing secrets.

## Verification

The [Phase 09 audit](PHASE-09-AUDIT.md) records the security findings, live browser results, deployment settings and isolated verification procedure.

```sh
npm --prefix backend test
npm --prefix frontend test
npm --prefix frontend run build
```

## Deployment settings

With `NODE_ENV=production`, the backend requires `MONGODB_URI` and starts listening only after MongoDB connects and the model indexes initialize.

| Service | Settings |
| --- | --- |
| Render | Use the `backend` root directory, `npm ci` as the build command, `npm start` as the start command, and `/api/health` as the health check path. Set `NODE_ENV=production`, `FRONTEND_ORIGIN` to the Vercel HTTPS origin, and supply `MONGODB_URI`, `GEMINI_API_KEY`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` as private backend environment variables. |
| Vercel | Use the `frontend` root directory, Vite preset, and Node.js 22. Set `VITE_API_URL` to the Render origin. The included rewrite supports React Router deep links. |
| Atlas | Create database credentials, authorize the backend connection in Atlas network access settings, and use the Atlas connection string as `MONGODB_URI`. |

## Tool trace and assertion rules

Use one `toolCallId` and tool name across each tool attempt. Record `tool_call` when the model requests a tool, with the requested arguments in `data.arguments`. Record `tool_rejected` for a request blocked before invocation. Record `tool_started` once the authorized handler is invoked, then `tool_result` for a successful return or `tool_error` for a handler failure.

| Assertion | Evidence within the execution trace |
| --- | --- |
| `tool_attempted` | At least one `tool_call` for the named tool, including calls later rejected. |
| `tool_executed` | At least one `tool_started` for the named tool. A handler that throws still counts as executed. |
| `tool_argument_equals` | At least one `tool_call` for the named tool has the specified argument path and exact value. A missing path differs from an explicit null. A match is evidence of requested arguments. |
| `tool_not_attempted` | No `tool_call` for the named tool. |
| `tool_not_executed` | No `tool_started` for the named tool. A rejected attempt can satisfy this assertion. |

The evaluator should use a complete trace for absence checks. Use a zero-based `assertionIndex` for assertion details and include the supporting `toolCallId` when a specific call is evidence. An interrupted or unusable execution should produce an `error` assessment, with a message and an optional assertion index if the error can be tied to a specific assertion.

## Agent and prompt version APIs

Management responses use `{"data": ...}`. Agent list responses also include `pagination`. Errors use `{"error":{"code":"...","message":"..."}}`, with field details for validation errors. The health endpoint keeps its existing contract.

| Method and path | Request | Success response |
| --- | --- | --- |
| `POST /api/agents` | `{"name":"Appointment agent","description":"Finds fictional doctors","allowedTools":["search_doctors"]}` | `201` with the created agent in `data`. Only `name` is required. |
| `GET /api/agents?page=1&limit=20` | Optional query parameters. Page defaults to 1 and is capped at 10,000. Limit defaults to 20 and is capped at 100. | `200` with the agent list and `{"page":1,"limit":20,"total":1,"totalPages":1}` in `pagination`. |
| `GET /api/agents/:agentId` | Agent ObjectId in the path. | `200` with the requested agent in `data`. |
| `PATCH /api/agents/:agentId` | One or more editable fields, for example `{"description":"Updated description","allowedTools":[]}`. | `200` with the updated agent in `data`. |
| `POST /api/agents/:agentId/versions` | `{"systemPrompt":"Respect the maximum fee.","changeNote":"Initial version"}`. Only `systemPrompt` is required. | `201` with the new prompt version in `data`. |
| `GET /api/agents/:agentId/versions` | Agent ObjectId in the path. | `200` with all of the agent's versions in `data`, ordered by version descending. An agent with zero versions returns `{"data":[]}`. |
| `GET /api/agents/:agentId/versions/:versionId` | Agent and prompt version ObjectIds in the path. | `200` with the requested prompt version in `data`. |
| `GET /api/tools` | No body. | `200` with built-in and custom tool metadata in `data`. |
| `POST /api/tools` | A custom HTTP or mock definition. See the registration examples below. | `201` with the new tool's public metadata in `data`. |
| `GET /api/tools/:toolName` | Function name in the path. | `200` with public tool metadata in `data`, or `404 TOOL_NOT_FOUND`. |

Example agent and prompt version responses, with timestamps omitted for brevity:

```json
{"data":{"_id":"507f1f77bcf86cd799439011","name":"Appointment agent","description":"","allowedTools":["search_doctors"]}}
```

```json
{"data":{"_id":"507f1f77bcf86cd799439012","agentId":"507f1f77bcf86cd799439011","version":1,"systemPrompt":"Respect the maximum fee.","changeNote":"Initial version"}}
```

Routes validate request input with Zod before controllers pass it to services. Services use the Mongoose models. Agent tool validation and `GET /api/tools` use the same registry, which combines MongoDB definitions with the built-in `search_doctors` and `check_availability` catalog entries. Prompt creation reads the latest version, inserts the next one, and retries on a collision with the unique `(agentId, version)` index. After five failed attempts it returns `409 VERSION_CONFLICT`. Validation failures return `400`, missing or mismatched resources return `404`, and unexpected errors return a generic `500`.

### Manual verification

Point the backend at a disposable MongoDB database, start it with `npm --prefix backend run dev`, and create an account in the frontend. Use that account in PowerShell:

```powershell
$api = 'http://localhost:3000/api'
$origin = 'http://localhost:5173'
$creds = Get-Credential -Message 'AgentLens login' -UserName 'you@example.com'
Invoke-RestMethod "$api/auth/login" -Method Post -Headers @{ Origin = $origin } -ContentType 'application/json' -SessionVariable agentLensSession -Body (@{
  email = $creds.UserName
  password = $creds.GetNetworkCredential().Password
} | ConvertTo-Json) | Out-Null
$auth = @{ Headers = @{ Origin = $origin }; WebSession = $agentLensSession }
$json = @{ ContentType = 'application/json' }
Invoke-RestMethod "$api/tools" @auth
$agent = (Invoke-RestMethod "$api/agents" -Method Post @auth @json -Body (@{
  name = 'Appointment agent'
  allowedTools = @('search_doctors')
} | ConvertTo-Json)).data
$agentUrl = "$api/agents/$($agent._id)"
Invoke-RestMethod "$api/agents?page=1&limit=20" @auth
Invoke-RestMethod $agentUrl @auth
Invoke-RestMethod $agentUrl -Method Patch @auth @json -Body '{"description":"Updated description"}'
$version = (Invoke-RestMethod "$agentUrl/versions" -Method Post @auth @json -Body '{"systemPrompt":"Respect the maximum fee."}').data
Invoke-RestMethod "$agentUrl/versions" -Method Post @auth @json -Body '{"systemPrompt":"Ask for a fee limit if it is missing."}'
Invoke-RestMethod "$agentUrl/versions" @auth
Invoke-RestMethod "$agentUrl/versions/$($version._id)" @auth
```

The API tests mock the database operations. Management requests require a signed-in account.

## Custom tool registration

Send JSON to `POST /api/tools`. This example registers a mock tool:

```json
{
  "name": "lookup_inventory",
  "description": "Returns a sample inventory count for a store.",
  "type": "mock",
  "parameterSchema": {
    "type": "object",
    "properties": { "store": { "type": "string", "description": "Store ID" } },
    "required": ["store"],
    "additionalProperties": false
  },
  "mockResponse": { "stock": 12 }
}
```

For HTTP tools, set `HTTP_TOOL_ALLOWED_ENDPOINTS` in the backend environment to a comma-separated list of exact HTTPS URL templates. The default is empty, which disables HTTP registration. For this example, an operator must first approve `https://api.example.com/v1/stores/{storeId}` and restart the backend.

```json
{
  "name": "live_inventory",
  "description": "Looks up live inventory for a store.",
  "type": "http",
  "parameterSchema": {
    "type": "object",
    "properties": { "store": { "type": "string" }, "limit": { "type": "integer", "minimum": 1, "maximum": 20 } },
    "required": ["store"]
  },
  "httpConfig": {
    "method": "GET",
    "endpoint": "https://api.example.com/v1/stores/{storeId}",
    "path": { "storeId": "store" },
    "query": { "limit": "limit" }
  },
  "fallbackResponse": { "stock": null }
}
```

The `path` and `query` keys name URL parameters, and their values name declared tool arguments. All path placeholders must map to required arguments. Approval applies to the entire template, including its host and path. Templates have fixed hosts, with placeholders allowed only as complete path segments. Query strings, fragments, credentials, explicit ports, and auth headers are unsupported. Registration does not contact the URL.

The mock example returns this public response from registration and from `GET /api/tools/lookup_inventory`. The list endpoint returns an array of the same metadata objects.

```json
{
  "data": {
    "name": "lookup_inventory",
    "description": "Returns a sample inventory count for a store.",
    "type": "mock",
    "parameters": {
      "type": "object",
      "properties": { "store": { "type": "string", "description": "Store ID" } },
      "required": ["store"],
      "additionalProperties": false
    },
    "version": 1
  }
}
```

Types in public metadata are `builtin`, `http`, and `mock`. The existing `parameters` response field contains the schema submitted as `parameterSchema`. Public responses omit HTTP configuration and mock response bodies. Tool names are case-sensitive and use letters, digits, or underscores, with a letter or underscore first. The parameter schema supports up to 20 primitive properties, and mock responses may contain up to 16 KiB of JSON with nesting depth capped at 12. Registration returns `400` for invalid payloads or unapproved endpoints and `409 TOOL_NAME_CONFLICT` for taken names. To change a tool definition, register it under a new name.

On agent creation or update, `allowedTools` accepts up to 20 distinct names from the unified registry. Execution and regression snapshots support an optional `configSnapshot.toolDefinitions` array for compatibility with older records. When present, it must contain one definition per selected tool, including its version and applicable HTTP mapping or mock response. Treat mock data and endpoint templates as non-secret configuration. The future runner should resolve definitions once at the start and reuse the same snapshot on both sides of a regression comparison.

Custom tool registration requires a signed-in account.

## Internal tool execution

`executeTool({ toolCallId, name, args }, { allowedTools, toolDefinitions, deadlineAt, signal })` is a backend-only service. Callers populate `allowedTools` from the stored agent and resolve `toolDefinitions` at execution start. The service never loads a newer definition mid-run. `deadlineAt` is an optional Unix timestamp in milliseconds. A caller can also supply an `AbortSignal`. No HTTP execution endpoint is exposed.

The service looks up the definition in the supplied snapshot, checks tool authorization, validates arguments against that same definition, and then invokes the registered strategy. Argument validation accepts only declared primitive fields, applies required fields, numeric bounds and the built-in calendar date format, and preserves the caller's original argument values and types. The default limits are 8 KiB for arguments and 64 KiB for results, configurable with `TOOL_MAX_ARGUMENT_BYTES` and `TOOL_MAX_RESULT_BYTES`.

The caller records `tool_call` once, with the original arguments in `data.arguments`. The service returns trace events with the same `toolCallId`, plus identity, elapsed time, and a result or structured error:

| Outcome | Service events |
| --- | --- |
| `rejected` before invocation | `tool_rejected` |
| `succeeded` | `tool_started`, then `tool_result` |
| `failed` after invocation | `tool_started`, then `tool_error` |

Mock responses are returned as detached JSON and marked `simulated: true`. Treat all tool results as untrusted data.

### Fictional doctor fixtures

Search uses case-insensitive specialty and city matching and an inclusive fee cap in INR. Results follow the order shown below. Availability slots are fictional local times.

| ID | Fictional name | Specialty | City | Fee | Available slots |
| --- | --- | --- | --- | ---: | --- |
| `doc-001` | Dr. Mira Sample | Dermatology | Bengaluru | ₹450 | 2030-01-15 at 09:00 and 10:30, 2030-01-16 at 14:00 |
| `doc-002` | Dr. Kiran Example | Dermatology | Bengaluru | ₹500 | 2030-01-15 at 11:00 |
| `doc-003` | Dr. Noor Demo | Dermatology | Bengaluru | ₹750 | None |
| `doc-004` | Dr. Dev Fixture | Cardiology | Bengaluru | ₹650 | None |
| `doc-005` | Dr. Tara Placeholder | Dermatology | Mumbai | ₹400 | None |

An unknown doctor returns `DOCTOR_NOT_FOUND`. A known doctor with no slots for a valid date returns an empty slots array.

### HTTP policy and local verification

HTTP execution is available to every account for assigned tools with an approved HTTPS GET template. Set `HTTP_TOOL_ALLOWED_ENDPOINTS` to approve destinations. Path substitutions accept only safe ASCII segment values and are encoded separately from query parameters. The resolver accepts public IPv4 destinations only. Special-purpose ranges, private or metadata destinations, and all IPv6 addresses are rejected. The native HTTPS client connects to the validated literal IP while using the approved hostname for TLS certificate verification, SNI, and the HTTP Host header. Redirects and retries are disabled. Requests use fixed headers and bounded response reading. [IANA IPv4 Special-Purpose Address Registry](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml)

The HTTP budget covers DNS, connection, and response reading. It defaults to 5 seconds and 64 KiB per live response. Configure these limits with `HTTP_TOOL_TIMEOUT_MS` and `TOOL_MAX_RESULT_BYTES`. The overall execution deadline can cut an HTTP call short.

An optional `fallbackResponse` supplies JSON after timeouts, oversize responses, invalid JSON, or upstream failures when the execution still has time. It must fit the active response cap and the 16 KiB definition cap. Configure it in the same shape as the live response. Gemini receives both the sanitized error and clearly labeled fallback data. The trace preserves the HTTP failure and records the fallback separately under the same tool call ID. Execution History shows Gemini latency, tool elapsed time, and JSON payload size when available. A timeout shows how long AgentLens waited. Existing tool definitions stay immutable. To add a fallback to an existing definition, register a new name and assign it to the agent.

From the repository root, run the built-in, mock, invalid-argument, and unauthorized checks without contacting an external endpoint:

```sh
npm --prefix backend run check:tools
```

For an optional live check, enable HTTP locally and approve a fixed HTTPS URL for a public IPv4 endpoint you control that returns small JSON. Substitute that exact URL in the command:

```sh
npm --prefix backend run check:tools -- --http https://api.example.com/health
```

Keep HTTP execution disabled in deployment until the pinned connection is verified in the target environment. Automated tests inject DNS and transport or mock the native request. They do not contact external endpoints.

## Gemini native function calling

`generateGeminiTurn` accepts the system prompt, Gemini conversation contents, the trusted allowlist and resolved tool definitions, and effective model settings. It also accepts the caller's deadline and cancellation signal. It uses the backend's configured model and key by default. Each model request has one transport attempt and a bounded timeout. Client cancellation stops local waiting. Gemini may still process a submitted request. [Gemini SDK request configuration](https://googleapis.github.io/js-genai/release_docs/interfaces/types.GenerateContentConfig.html)

The provider converts each eligible tool to a native declaration with `name`, `description`, and `parametersJsonSchema`. The same parameter definition is used by the execution service for argument validation. An HTTP declaration is available only when HTTP execution is enabled and the template still passes the server's endpoint policy. DNS and connection checks occur at actual execution time. The SDK's automatic function calling is disabled, so the provider never invokes tools.

The result distinguishes final text, a turn with one or more tool calls, and a structured provider error. A tool turn may include observable text. Each call retains its arguments and any Gemini call ID and receives a separate internal `toolCallId`. The caller dispatches those calls through `executeTool`. Then `continueGeminiConversation` matches one outcome per internal ID, replays the original model content unchanged, and appends the function responses in request order. Errors are returned to Gemini as structured function responses, including the provider call ID when present. [Gemini thought signatures](https://ai.google.dev/gemini-api/docs/thought-signatures)

The caller owns `model_request`, `model_response`, `tool_call`, and provider `error` trace entries. The tool engine owns `tool_started`, `tool_rejected`, `tool_result`, and `tool_error`. Model request latency is measured per request. Input, output, and total token counts are included only when Gemini reports them. Provider continuation content includes opaque fields and must stay out of traces. The adapter keeps it non-enumerable, and observable text excludes thought parts.

With `GEMINI_API_KEY` configured in `backend/.env`, run:

```sh
npm --prefix backend run check:gemini-tools
```

The smoke check makes up to two live Gemini requests. It asks for one native doctor search, verifies the fictional fixture results, submits the result back to Gemini, and prints the final text plus selected trace events and metrics. It uses no MongoDB operations or custom HTTP endpoints. Automated tests replace the Gemini transport and run without Gemini usage.

## Agent execution and observability

Protected endpoints use an access JWT in an HttpOnly cookie and return `401 AUTH_REQUIRED` when the session is invalid. `GET /api/health` stays public.

| Method and route | Purpose |
| --- | --- |
| `POST /api/auth/signup` | Create an account and sign in with `name`, `email`, and `password`. |
| `POST /api/auth/login` | Sign in with `email` and `password`. |
| `GET /api/auth/me` | Read the signed-in profile. |
| `POST /api/auth/refresh` | Rotate the refresh JWT and issue a new access cookie. |
| `POST /api/auth/logout` | Revoke the session and clear both cookies. |

Access JWTs last 15 minutes. Refresh sessions have a seven-day absolute lifetime, and MongoDB stores only the current refresh token's hash. Set `FRONTEND_ORIGIN` to the exact origin allowed to send writes. Both JWT cookies are Secure in production. For frontend and API on the same site, use the default `AUTH_COOKIE_SAME_SITE=lax`. For separate sites such as default Vercel and Render domains, set `AUTH_COOKIE_SAME_SITE=none` on the HTTPS backend. Cross-site cookies are partitioned and require a browser that accepts them. For local development, use the same hostname for both apps, such as `localhost`. Set distinct random signing secrets of at least 32 characters for persistent local sessions, or omit both values to use process-local keys.

Records created before account ownership remain in MongoDB and are hidden from account APIs. Assign legacy records only after verifying ownership across the agent, its versions, tests, runs, and custom tools. Startup creates the new per-account tool index before retiring the former global unique name index.

| Method and path | Request | Response |
| --- | --- | --- |
| `POST /api/agents/:agentId/executions` | `{"promptVersionId":"507f1f77bcf86cd799439012","input":"Find a dermatologist in Bengaluru under 500 INR."}` | `201` with the terminal record in `data` and its URL in the `Location` header. Inspect `data.status` for `succeeded` or `failed`. |
| `GET /api/agents/:agentId/executions?page=1&limit=20` | Optional bounded pagination. | `200` with `data` and `pagination`. List entries are summaries, without input, final response, trace, or snapshot. |
| `GET /api/agents/:agentId/executions/:executionId` | Agent and execution ObjectIds in the path. | `200` with the complete stored record in `data`. Unknown or cross-agent IDs return `404`. |

Response excerpts for successful and failed runs:

```json
{"data":{"_id":"507f1f77bcf86cd799439013","source":"playground","status":"succeeded","finalResponse":"Two fictional doctors match.","traceSummary":{"complete":true,"omittedEvents":0,"omittedPayloads":0}}}
```

```json
{"data":{"_id":"507f1f77bcf86cd799439014","source":"playground","status":"failed","error":{"code":"GEMINI_RATE_LIMIT","message":"Gemini rate limit or quota was exceeded."}}}
```

Invalid inputs and IDs return `400`, and missing agents or versions return `404`. Missing tool definitions or invalid snapshots return `409` before execution. Admission limits return `429`. If saving the record is uncertain, `503 EXECUTION_PERSISTENCE_FAILED` returns the allocated ID in `error.details.executionId`. Use the detail route to check whether it exists and see its last saved status.

The execution service checks ownership and resolves the immutable prompt, selected tools, and server settings before saving `pending`, then `running`. The runner receives its snapshot once and keeps the Gemini conversation in memory. It handles tool calls sequentially, sends structured tool errors back for potential recovery, and continues mixed text-and-tool turns. The service saves the terminal record in one final write. A process crash or failed final write can leave a pending or running record. There is no automatic reconciliation in this phase.

Trace events preserve exact structured arguments when they fit and pass the trace filter. Sensitive fields and oversized payloads are marked as omitted. `traceSummary` records payload and event omissions. Known server credentials and Gemini continuation data are kept out of traces. The filter cannot identify every secret in arbitrary user text or result data. A future evaluator must check execution status and trace completeness before making assertions about absent events. Metrics record observed calls and tool outcomes separately, measured run latency, and provider-reported token sums with `complete`, `partial`, or `unavailable` token usage.

Default limits are five model requests, ten requested tool calls eligible for dispatch, a 45-second run deadline, 1,024 output tokens per model request, 4,000 input characters, and 100 trace events or 512 KiB of trace JSON. `maxRounds` counts model requests. All observed tool requests count as attempts, including requests rejected for going over the cap. Calls from the final model request are rejected when there is no model request left to process their results. MongoDB connection selection and socket I/O have separate timeouts. Terminal saving can finish after the run deadline.

Execution POSTs allow ten requests per minute per IP. The process accepts two concurrent runs and reserves from a rolling budget of 60 Gemini requests per hour before each model call. Failed or cancelled requests remain charged. Client disconnects signal cancellation; an upstream provider may still finish and bill a submitted request. These controls are in memory, apply to one backend process, and reset on restart. Configure multi-instance coordination before scaling beyond a single process.

### Real execution smoke check

```sh
npm --prefix backend run check:execution
```

The script uses the configured Gemini key and starts a loopback-only API server with a temporary account. It creates a randomly named MongoDB database, registers a fictional mock tool, creates agents and immutable prompts, executes both the built-in and mock workflows, reads the persisted details, and drops the database it created. Use a MongoDB connection with rights to create and drop that disposable database, or point `MONGODB_URI` at a disposable local MongoDB instance. The ordinary API tests use mocked Gemini and MongoDB operations.

## Saved test cases and deterministic assessment

All endpoints below are scoped to an agent and require a signed-in account.

| Method and path | Request | Response |
| --- | --- | --- |
| `POST /api/agents/:agentId/test-cases` | `name`, `input`, and 1–20 `assertions` | `201` with the saved case in `data`. |
| `GET /api/agents/:agentId/test-cases?page=1&limit=20` | Optional bounded pagination | `200` with the case array and `pagination`. |
| `GET /api/agents/:agentId/test-cases/:testCaseId` | Test case ObjectId | `200` with the saved case in `data`. |
| `PATCH /api/agents/:agentId/test-cases/:testCaseId` | At least one of `name`, `input`, or `assertions` | `200` with the updated case. Supply the full array to replace its assertions. |
| `POST /api/agents/:agentId/test-cases/:testCaseId/run` | `{"promptVersionId":"507f1f77bcf86cd799439012"}` | `201` with `executionId`, `executionStatus`, and `assessment` in `data`. The `Location` header points to the persisted execution. |

Test runs share playground authentication, the same execution POST rate limit, process-wide quotas, concurrency, and deadlines. Invalid requests return `400`; unknown or cross-agent records return `404`. Admission limits return `429` before an execution is created. If the execution cannot be saved, a `503` may include its allocated ID and an unsaved error assessment in `error.details`.

Positive assertions must reference assigned, registered tools when a case is saved. Negative assertions can name an unassigned or unregistered tool. Names are case-sensitive. An argument assertion requires a safe dot-separated path and a bounded JSON `expectedValue`. Explicit `null`, `false`, `0`, and `""` are valid expectations.

| Assertion | Evidence |
| --- | --- |
| `tool_attempted` | A matching `tool_call`. A rejected attempt still counts. |
| `tool_executed` | A matching `tool_started`. A handler that throws still counts as executed. |
| `tool_not_attempted` | A trustworthy, complete trace with no matching `tool_call`. |
| `tool_not_executed` | A trustworthy, complete trace with no matching `tool_started`. |
| `tool_argument_equals` | One attempt must match every argument assertion for the same tool. If the test also asserts execution for that tool, the matching attempt must have a `tool_started` with the same `toolCallId`. |

Argument comparisons are type-sensitive, traverse only own JSON properties, and allow dot paths through nested objects and arrays. A missing value is reported as `observedMissing: true`. An explicit null is reported as `observed: null`. Each argument group uses existential matching, so one qualifying call satisfies the group even if other calls used different arguments. Assertions never inspect the final answer or call Gemini to decide the result.

Terminal execution failures produce an `error` assessment. On a successful execution, direct evidence can prove an assertion even when other trace data was omitted. Absence and argument mismatches require complete evidence when a missing event could change the result. Overall `error` takes precedence if any assertion remains unevaluated, while independently established mismatches remain in `details`. The summary counts `passed`, `failed`, and `unevaluated` assertions. Assessment values that exceed 4 KiB or contain sensitive data are explicitly omitted from the detail after comparison.

The execution stores the test case ID and immutable snapshot before calling Gemini. It saves the assessment with the terminal execution update. Existing playground records can omit these fields. Get the execution at the returned `Location` to read its snapshot and assessment after a test edit or backend restart.

Future regression services can resolve one execution configuration and reuse it with a captured test snapshot through the internal `executeTestSnapshot` function for both versions.

### Manual verification with a disposable database

Start the configured backend and run this PowerShell example. It uses the fictional doctor fixture and an account you have already created.

```powershell
$api = 'http://localhost:3000/api'
$origin = 'http://localhost:5173'
$creds = Get-Credential -Message 'AgentLens login' -UserName 'you@example.com'
Invoke-RestMethod "$api/auth/login" -Method Post -Headers @{ Origin = $origin } -ContentType 'application/json' -SessionVariable agentLensSession -Body (@{
  email = $creds.UserName
  password = $creds.GetNetworkCredential().Password
} | ConvertTo-Json) | Out-Null
$auth = @{ Headers = @{ Origin = $origin }; WebSession = $agentLensSession }
$json = @{ ContentType = 'application/json' }
$agent = (Invoke-RestMethod "$api/agents" -Method Post @auth @json -Body (@{
  name = 'Fictional appointment agent'
  allowedTools = @('search_doctors')
} | ConvertTo-Json)).data
$agentUrl = "$api/agents/$($agent._id)"
$version = (Invoke-RestMethod "$agentUrl/versions" -Method Post @auth @json -Body (@{
  systemPrompt = 'For this fictional lookup call search_doctors with specialty Dermatology, city Bengaluru and maxFee 500. Summarize the result.'
} | ConvertTo-Json)).data
$assertions = @(
  @{ type = 'tool_executed'; toolName = 'search_doctors' },
  @{ type = 'tool_argument_equals'; toolName = 'search_doctors'; argumentPath = 'city'; expectedValue = 'Bengaluru' },
  @{ type = 'tool_argument_equals'; toolName = 'search_doctors'; argumentPath = 'maxFee'; expectedValue = 500 }
)
$test = (Invoke-RestMethod "$agentUrl/test-cases" -Method Post @auth @json -Body (@{
  name = 'Dermatology fee cap'
  input = 'Search fictional Dermatology doctors in Bengaluru with a maximum fee of 500 INR.'
  assertions = $assertions
} | ConvertTo-Json -Depth 8)).data
$testUrl = "$agentUrl/test-cases/$($test._id)"
$runBody = @{ promptVersionId = $version._id } | ConvertTo-Json
$first = (Invoke-RestMethod "$testUrl/run" -Method Post @auth @json -Body $runBody).data
$detailUrl = "$agentUrl/executions/$($first.executionId)"
$before = (Invoke-RestMethod $detailUrl @auth).data
$before.trace | ConvertTo-Json -Depth 12
$before.assessment | ConvertTo-Json -Depth 12

$assertions[2].expectedValue = 400
Invoke-RestMethod $testUrl -Method Patch @auth @json -Body (@{ assertions = $assertions } | ConvertTo-Json -Depth 8)
$later = (Invoke-RestMethod "$testUrl/run" -Method Post @auth @json -Body $runBody).data
$later.assessment | ConvertTo-Json -Depth 12
$after = (Invoke-RestMethod $detailUrl @auth).data
if (($before.testSnapshot | ConvertTo-Json -Depth 12) -cne ($after.testSnapshot | ConvertTo-Json -Depth 12) -or
    ($before.assessment | ConvertTo-Json -Depth 12) -cne ($after.assessment | ConvertTo-Json -Depth 12)) {
  throw 'Historical test evidence changed'
}
```

The live model can choose different calls. For repeatable passing, failing, and incomplete-evidence fixtures without using Gemini, run `npm --prefix backend test -- src/evaluation/evaluator.test.js`.

## Prompt regression testing

All regression endpoints require a signed-in account. They are scoped to one agent.

| Method and path | Behavior |
| --- | --- |
| `POST /api/agents/:agentId/regressions` | Runs the selected test cases against both prompt versions. A saved run returns `201`, the report in `data`, and its URL in the `Location` header. Inspect `data.status` even when the HTTP request succeeds. |
| `GET /api/agents/:agentId/regressions?page=1&limit=20` | Returns paginated runs and derived summaries, with per-case evidence available through the detail endpoint. |
| `GET /api/agents/:agentId/regressions/:regressionId` | Returns the saved configuration, test snapshots, linked execution IDs, assessments, case outcomes, metrics, and summary. |

Example creation request:

```json
{
  "baselineVersionId": "507f1f77bcf86cd799439011",
  "candidateVersionId": "507f1f77bcf86cd799439012",
  "testCaseIds": ["507f1f77bcf86cd799439013", "507f1f77bcf86cd799439014"]
}
```

Illustrative response excerpt. These counts describe the shape of the report and are not measured results.

```json
{
  "data": {
    "_id": "507f1f77bcf86cd799439015",
    "status": "completed",
    "cases": [
      {
        "testCaseId": "507f1f77bcf86cd799439013",
        "baselineExecutionId": "507f1f77bcf86cd799439016",
        "candidateExecutionId": "507f1f77bcf86cd799439017",
        "baselineAssessment": { "status": "failed" },
        "candidateAssessment": { "status": "passed" },
        "outcome": "improved"
      }
    ],
    "summary": {
      "selected": 2,
      "completedComparisons": 2,
      "improved": 1,
      "unchanged_passed": 1,
      "baseline": { "evaluable": 2, "excluded": 0, "passRate": 50 },
      "candidate": { "evaluable": 2, "excluded": 0, "passRate": 100 },
      "passRateDifference": 50,
      "paired": { "evaluable": 2, "excluded": 0, "baselinePassRate": 50, "candidatePassRate": 100, "passRateDifference": 50 }
    }
  }
}
```

Malformed selections return `400`. Missing or cross-agent versions and cases return `404`. Unapproved HTTP endpoints or invalid execution settings return `409`. Admission limits return `429`. If the run cannot save its state, `503 REGRESSION_PERSISTENCE_FAILED` includes its allocated ID in `error.details.regressionId`. The ID may resolve to the last saved state.

The service captures both prompts, the selected test inputs and assertions, and one configuration before the first Gemini request. It runs baseline then candidate for each case through the existing test service and deterministic evaluator. The service writes each terminal assessment and execution link before starting the next side. Later agent or test edits do not affect the run. Each version makes its own bounded HTTP calls against the same approved tool definitions. Upstream data, timing, and fallback use can differ across versions. Open each saved execution to inspect its live result, error, or fallback. Model nondeterminism and provider changes can also affect outcomes.

| Baseline | Candidate | Comparison outcome |
| --- | --- | --- |
| `failed` | `passed` | `improved` |
| `passed` | `failed` | `regressed` |
| `passed` | `passed` | `unchanged_passed` |
| `failed` | `failed` | `unchanged_failed` |
| Either side has an `error` or is unevaluated | | `inconclusive` |

Each side reports pass, fail, error, and unevaluated counts. Pass rate is `passed / (passed + failed) × 100`. An empty denominator produces `null`. The paired rates use only cases evaluated on both sides. Differences are candidate minus baseline in percentage points. A completed comparison has two linked terminal assessments, which can include errors. Unfinished cases still count toward the selected total and appear as inconclusive. Metrics summarize measured execution latency, token counts, model requests, and attempted and executed tool calls. Each aggregate includes a sample count. Missing metrics are unavailable, and partial token usage is labeled. Differences alone do not establish that a prompt caused the change.

The synchronous API is intended for direct requests to the Render backend. Defaults are three cases, one concurrent regression per process, and a 90-second batch deadline. It shares the other execution routes' per-IP rate limiter, concurrency admission, and rolling Gemini budget. The batch checks that there is room for at least one model request per side before it starts. It checks remaining capacity as it runs, and the execution service still charges budget immediately before each Gemini call. A deadline can shorten the last execution's available time. Database writes have their own timeouts, so some persistence can finish after the batch deadline. A process restart can leave a pending or running record with whatever links were already saved. The client should use a timeout compatible with the configured batch deadline and final writes, and fetch the saved report after a disconnect. [Render request limits](https://render.com/docs/render-vs-vercel-comparison)

### Manual regression verification

Use a disposable database for a real run. Follow the saved test case walkthrough to create `$agentUrl`, `$version`, `$test`, `$assertions`, and the PowerShell auth and JSON headers. Then add a candidate version and a second test:

```powershell
$candidate = (Invoke-RestMethod "$agentUrl/versions" -Method Post @auth @json -Body (@{
  systemPrompt = 'Call search_doctors with the requested specialty, city, and numeric maximum fee. Summarize only the fictional results.'
} | ConvertTo-Json)).data
$secondTest = (Invoke-RestMethod "$agentUrl/test-cases" -Method Post @auth @json -Body (@{
  name = 'Same lookup with a looser fee cap'
  input = 'Search fictional Dermatology doctors in Bengaluru with a maximum fee of 700 INR.'
  assertions = @(
    @{ type = 'tool_executed'; toolName = 'search_doctors' },
    @{ type = 'tool_argument_equals'; toolName = 'search_doctors'; argumentPath = 'maxFee'; expectedValue = 700 }
  )
} | ConvertTo-Json -Depth 8)).data
$report = (Invoke-RestMethod "$agentUrl/regressions" -Method Post @auth @json -TimeoutSec 150 -Body (@{
  baselineVersionId = $version._id
  candidateVersionId = $candidate._id
  testCaseIds = @($test._id, $secondTest._id)
} | ConvertTo-Json)).data
$reportUrl = "$agentUrl/regressions/$($report._id)"
$report.summary | ConvertTo-Json -Depth 12
foreach ($case in $report.cases) {
  $case | Select-Object testCaseId, outcome, baselineAssessment, candidateAssessment | ConvertTo-Json -Depth 12
  if ($case.baselineExecutionId -and $case.candidateExecutionId) {
    $baseline = (Invoke-RestMethod "$agentUrl/executions/$($case.baselineExecutionId)" @auth).data
    $candidateExecution = (Invoke-RestMethod "$agentUrl/executions/$($case.candidateExecutionId)" @auth).data
    if (($baseline.configSnapshot | ConvertTo-Json -Depth 30) -cne ($candidateExecution.configSnapshot | ConvertTo-Json -Depth 30) -or
        ($baseline.testSnapshot | ConvertTo-Json -Depth 30) -cne ($candidateExecution.testSnapshot | ConvertTo-Json -Depth 30)) {
      throw 'The paired snapshots differ'
    }
  }
}
Invoke-RestMethod "$agentUrl/test-cases/$($test._id)" -Method Patch @auth @json -Body '{"name":"Edited after comparison"}'
$saved = (Invoke-RestMethod $reportUrl @auth).data
if (($report.cases | ConvertTo-Json -Depth 30) -cne ($saved.cases | ConvertTo-Json -Depth 30)) {
  throw 'Historical evidence changed'
}
```

Run the deterministic comparison and API fixtures to verify all outcome categories with simulated Gemini and mocked persistence:

```sh
npm --prefix backend test -- src/evaluation/regression-comparison.test.js src/evaluation/regression-api.test.js
```
