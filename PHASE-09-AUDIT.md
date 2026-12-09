# AgentLens AI predeployment audit

**Verdict, 9 December 2026.** The working tree passed a local reviewer demonstration with real Gemini, the production Express entry point, a disposable MongoDB, and the compiled frontend. The current Git revision ends at Phase 07B. A Git-based release must include the frontend, workspace controller, audit fixes, and their imports. Hosted Vercel, Render and Atlas configuration still needs verification.

## Findings and disposition

| Priority | Evidence in the audited code | Disposition |
| --- | --- | --- |
| P0 release blocker | The current commit omits the Phase 08 experience. Required working-tree files include `frontend/src/features/`, `frontend/src/components/` and `backend/src/controllers/workspace.controller.js`. | Local verification used these files. Selecting and committing the release revision remains with the owner. |
| P1 sensitive tool data | `backend/src/execution/trace.js` filtered persisted evidence, but `services/tool-execution.service.js` returned the raw successful result for the next Gemini turn. This mattered in particular for an approved HTTP endpoint returning a credential-bearing field. | Filter the result before emitting success or constructing a function response. Record a sanitized handler error. Credential-bearing model arguments stop the run before dispatch. Verified with synthetic data and a mocked provider. HTTP execution remains off by default. |
| P1 management data | Agent, prompt and tool creation could store a configured server credential entered into an ordinary JSON field. Later execution checks came too late to protect those management records. | Request validation rejects configured credential values in decoded JSON strings and member names before persistence. A test verifies the error omits the value and the model write is never called. See `backend/src/middleware/validate.js`. |
| P1 historical integrity | `backend/src/models/tool-definition.js` marked fields immutable but lacked the model write protections used for prompt versions. Both definition types have historical references. | Added common insert-only definition middleware in `backend/src/models/immutable.js`, covering saved documents, query changes, replacements, deletion and non-insert bulk writes. The public API already exposed creation and reads only. Direct database administrators remain outside Mongoose enforcement. |
| P1 batch finality | `backend/src/services/regression.service.js` checked the batch deadline before each side. An interruption during the last candidate could still leave the batch marked completed. | Recheck cancellation and deadline after saving the last side and before finalization. Both completed links survive. Ordinary terminal provider errors still produce inconclusive pairs. |
| P1 hosted frontend configuration | `frontend/src/lib/api.js` fell back to the reviewer's localhost when the deployed bundle lacked its API origin. | Hosted pages now require an explicit HTTPS API origin before sending requests. Loopback development remains supported. The Render settings table now includes the reviewer token. |
| P2 operational limitations | Process-local controls in `backend/src/execution/limits.js`, synchronous batches in `services/regression.service.js`, and browser-tab submission guards in `frontend/src/lib/api.js`. | Use a single backend instance for this MVP. Restarts reset the rolling budget and can leave running records. A refreshed tab or a separate client can submit a new run. Consult saved history following a disconnect. |
| P2 growth and tooling | Agent pickers fetch all pages. Overview computes global counts from stored data. Neither package defines a lint script. | Acceptable for the small reviewer workspace. Revisit directory search, aggregation cost and linting as the project grows. |

## Feature and contract audit

All resource paths below are relative to `/api`. The router mounts authentication before JSON parsing, validation, database access and model execution. The public health route returns `{"status":"ok"}`. CORS allows the configured frontend origin. The allowed origin still receives 401 on every protected route without a bearer credential. An unconfigured reviewer token produces 503.

| Area | Implemented behavior and evidence |
| --- | --- |
| Access, navigation and dashboard | `frontend/src/App.jsx`, `components/session.jsx`, `components/shell.jsx`, `features/overview.jsx` and `backend/src/controllers/workspace.controller.js`. Tab-scoped sign-in and logout, protected deep links, selected-agent navigation, complete workspace counts and seven UTC days of saved activity. Evaluation rates exclude unevaluable executions. |
| Agents and prompts | `GET/POST /agents`, `GET/PATCH /agents/:agentId`, and `GET/POST /agents/:agentId/versions`, with a scoped detail GET. Agent tool assignments use the actual registry. Per-agent version numbering uses a compound unique index and bounded retries on collisions. The frontend edits a draft and saves a new immutable version. |
| Tool registry | `GET/POST /tools` and `GET /tools/:toolName`. Public metadata uses `parameters`. Registration uses `parameterSchema` plus `mockResponse` or `httpConfig`. Built-in names are reserved and the custom name index is unique. The UI preserves typed schema constraints and shows HTTP availability. |
| Execution and observability | `GET/POST /agents/:agentId/executions` and scoped detail GET. `services/gemini.js` and `gemini-functions.js` construct native declarations from eligible assignments, disable automatic execution, handle multiple calls and preserve the private provider turn for continuation. `execution/runner.js` dispatches through the authorized executor. Attempts, denials, handler starts, results and handler errors use correlated IDs. Provider token fields retain missing or partial coverage. Trace omissions are explicit. |
| Tests and evaluation | Agent-scoped `test-cases` list/create, detail/update, and `POST /:testCaseId/run`. The run response supplies `executionId`, `executionStatus` and `assessment`. The UI follows the persisted execution. The evaluator handles all five assertion types, safe own-property traversal, type-sensitive values, missing versus null, and same-invocation argument groups. Negative findings require complete evidence. Evaluation uses the saved test snapshot and makes zero additional model calls. |
| Regression comparisons | Agent-scoped `regressions` list/create and detail. POST takes `baselineVersionId`, `candidateVersionId`, and distinct `testCaseIds`. The server resolves the versions, settings, definitions and test snapshots once. Both sides use the same evaluator. Links are saved incrementally. The five outcomes, independent and paired rates, excluded counts and missing denominators have deterministic tests. All regression views read saved evidence. |
| API envelopes and errors | `frontend/src/lib/api.js` matches the route/controller contracts. Resource responses wrap `data`. Agent, execution, test-case and regression lists also return `pagination` with page, limit, total and totalPages. Create/run operations return 201 even for a persisted operational failure. Validation, access, missing resources, conflicts, capacity and persistence failures use structured errors. A failed execution is distinct from a failed assertion. Tests cover invalid IDs, cross-agent access, pagination, 401 handling, disabled submissions and absent metrics. |

### Security and resource evidence

- **Tool execution.** The executor checks assignment, resolved definition, declared arguments, exact types and constraints before handler invocation. Registration accepts a bounded declarative schema. Built-in handlers are server functions, mock results are JSON, and custom definitions cannot supply executable code. The browser demonstration used a fictional inventory tool.
- **Outbound HTTP.** Static review and injected-network tests cover exact server-approved HTTPS GET templates, encoded query parameters, bounded path segments, public IPv4 resolution, dialing the validated literal address, TLS verification against the approved hostname, fixed headers, cancellation, size limits and rejection of redirects. IPv6 destinations are unsupported. Application authorization headers are never forwarded. No live outbound tool endpoint was exercised. Relevant files are `backend/src/tools/http-executor.js` and its test.
- **Provider and limits.** Model budget is reserved before dispatch and remains charged after errors. All three execution sources share the limiter. Defaults are two active executions, 60 model requests per rolling hour, five model rounds per execution, ten eligible tool attempts and a 45-second execution deadline. The runner records excess attempted calls as rejected. A regression admits at most three cases with a default 90-second batch deadline. Authenticated execution POSTs also share the 10-per-minute per-IP limiter. Automated tests verify an aborted client retains its slot until the pending provider promise settles. Remote billing or provider-side cancellation after transport settlement cannot be measured locally.
- **Persistence.** Live startup initialized the unique prompt-version and tool-name indexes before serving traffic. Isolated server tests exercise missing, invalid and unreachable production database URIs. Six collections store agents, versions, tools, executions, tests and regressions. Execution metrics, traces, assessment evidence and regression case snapshots are embedded. Public APIs expose no edits to executions or regression reports. Server errors preserve available evidence and partial links when persistence succeeds. An unavailable database can prevent the last update from being saved.
- **Secrets.** Real environment files are ignored. Both environment examples were inspected. Checks covered the three configured private values and common Google key, credentialed MongoDB URI and reviewer token patterns across nine locally reachable commits, 169 historical file blobs and 109 initial working-tree files. No matches were flagged. All four production build files were scanned for the three configured values with zero matches. Checks are scoped to local refs and known patterns. Remote-only history, hosting logs and secrets with unknown formats were outside this verification.

## Verification results

| Check | Result |
| --- | --- |
| Backend Vitest/Supertest | 251 passed in 15 files. Provider and persistence failures use controlled fixtures. |
| Frontend Vitest/React Testing Library | 13 passed in one file. Includes hosted-origin validation, auth, typed assertion values, mock registration, duplicate submissions and incomplete reports. |
| Production build and dependency trees | Vite production build passed. Both `npm ls --all` checks passed. Neither package provides a lint command. |
| Dependency advisories | The npm registry reported zero known advisories for both lockfiles, including development dependencies, at audit time. |
| Real browser, Gemini and MongoDB | Signed in, registered `inventory_lookup`, assigned it to an agent, created v1, ran the playground, opened the inspector, created a handler-invocation test, and ran it. Created v2 and verified the stored v1 text. Compared the pair, refreshed the report and opened both execution timelines and historical assessments. |
| Measured live result | Four successful persisted executions, eight measured model requests and four complete traces. Each trace contained the same call ID across the attempt, handler start and successful return of the fictional stock value. The individual test passed. Both regression sides passed with equal configuration and test snapshots. Outcome was `unchanged_passed`. |
| Browser and deployment boundary | Headless Chrome reported zero console errors or warnings. Checked desktop and mobile views had no page-level horizontal overflow. A local static server served SPA fallback for direct links. Render, Vercel, Atlas, third-party HTTP services and public TLS were outside the live run. |

## Deployment settings

| Service | Required for the reviewer workflow |
| --- | --- |
| Render | Root `backend`, Node 22, build `npm ci`, start `npm start`, health path `/api/health`. Set `NODE_ENV=production`, `FRONTEND_ORIGIN` to the exact Vercel HTTPS origin, and private `MONGODB_URI`, `GEMINI_API_KEY`, and `REVIEWER_ACCESS_TOKEN`. The token accepts 32–256 URL-safe characters. The server reads Render's `PORT`. `GEMINI_MODEL` can override the default. |
| Vercel | Root `frontend`, Vite preset, build `npm run build`, output `dist`. Set public `VITE_API_URL` to the Render HTTPS origin before building. The SPA rewrite is in `frontend/vercel.json`. |
| Atlas | Supply a reachable database and an account with permission to create collections and indexes and to read and write the workspace. |

Keep HTTP tools disabled for the demonstrated configuration. Regression execution supports built-ins and mocks. The frontend calls Render directly with a 180-second timeout on expensive POSTs. The server caps its configurable batch deadline at 120 seconds. Render documents a 100-minute HTTP response window. Cold starts, network interruption and persistence time remain operational considerations. [Render request limits](https://render.com/docs/render-vs-vercel-comparison) · [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)

## Manual verification

From the repository root, with Node 22.12 or later in the Node 22 series, run the following PowerShell commands.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix backend test
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
npm.cmd --prefix backend audit
npm.cmd --prefix frontend audit
git status --short --untracked-files=all
```

For a fresh end-to-end run, start a dedicated local MongoDB in terminal A. Use the installed `mongod` executable path if it differs on your machine. This creates a new temporary data directory for this run.

```powershell
$auditDbDir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ('agentlens-review-' + [guid]::NewGuid()))
$mongoBinary = Join-Path $env:USERPROFILE '.cache\mongodb-binaries\mongod-x64-win32-8.2.6.exe'
& $mongoBinary --bind_ip 127.0.0.1 --port 27419 --dbpath $auditDbDir.FullName
```

After that process reports it is listening, start the backend in terminal B. The explicit URI points this run at the disposable local database. The Gemini key and reviewer token come from the private backend environment.

```powershell
$env:NODE_ENV = 'production'
$env:MONGODB_URI = 'mongodb://127.0.0.1:27419/agentlens_review'
$env:FRONTEND_ORIGIN = 'http://127.0.0.1:5199'
$env:HTTP_TOOL_ENABLED = 'false'
$env:PORT = '3399'
npm.cmd --prefix backend start
```

In terminal C, check health, copy the local reviewer token to the clipboard, and start the frontend.

```powershell
Invoke-RestMethod 'http://127.0.0.1:3399/api/health'
node --env-file=backend/.env -p "process.env.REVIEWER_ACCESS_TOKEN" | Set-Clipboard
$env:VITE_API_URL = 'http://127.0.0.1:3399'
npm.cmd --prefix frontend run dev -- --host 127.0.0.1 --port 5199
```

Open `http://127.0.0.1:5199` and follow the [browser walkthrough](README.md#browser-walkthrough). Run one playground execution and one test against v1 before saving v2. Compare both versions on that case. Open each execution link, match the call IDs and inspect the saved assertion. Refresh the report and verify the execution count stays at four. The result of a fresh Gemini run is empirical and can differ. End the session and stop the three local processes when finished.
