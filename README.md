# AgentLens AI

AgentLens AI is a web workspace for building, testing, and debugging Gemini-powered tool-calling agents. It helps developers answer questions that a chat transcript alone leaves open. Which tool did the model request? Did the backend run it? Did a prompt revision change that behavior?

Developers can configure their own agents and tool definitions, run an immutable prompt version, and inspect the saved evidence. Reviewers can reproduce the workflow from the browser and follow a comparison back to both original executions. [API reference](docs/API.md)

## Workspace

| Area | What you can do |
| --- | --- |
| Overview | See account-scoped execution activity, outcome counts, evaluation pass rates, and recent runs. |
| Agents and prompts | Create and update agents, assign registered tools, and save immutable versions of the system prompt. |
| Tools | Inspect the built-in catalog and register private mock or approved HTTPS tools. |
| Playground | Run a selected prompt with your input. Inspect the final model response, tool activity, and timing. |
| Executions | Reopen saved traces, configuration snapshots, metrics, tool errors, and assessments. |
| Test cases | Define tool-behavior assertions and run them against a selected prompt version. |
| Regressions | Compare two prompt versions on the same test cases and open the saved executions for each side. |
| Account | Sign up, sign in, and log out. Each account has its own agents, custom tools, and run history. |

## Screenshots

Captured from the running application with a fictional local account. The inventory tool in the screenshots returns configured mock data.

![Agent configuration and immutable prompt versions in AgentLens](docs/images/agent-configuration.png)

![Tool registry showing fictional built-in tools and a custom inventory mock](docs/images/tool-registry.png)

## Demo video


https://github.com/user-attachments/assets/4cea699e-04bb-48ef-9fbf-fd6ceae7525a


## System design

```mermaid
flowchart LR
    Browser["React workspace"] -->|"HTTPS and session cookies"| API["Express REST API"]
    API --> DB[("MongoDB")]
    API --> Runner["Bounded execution runner"]
    Runner -->|"Prompt and eligible tool declarations"| Gemini["Gemini API"]
    Gemini -->|"Tool requests or final text"| Runner
    Runner --> Dispatch["Tool validation and dispatch"]
    Dispatch --> Local["Built-in fixtures and mock JSON"]
    Dispatch --> HTTP["Approved HTTPS endpoints"]
    Dispatch -->|"Result, error or labeled fallback"| Runner
    Runner -->|"Trace, timing and output"| DB
    Runner -->|"Trace for test runs"| Eval["Deterministic evaluator"]
    Eval -->|"Assessments and paired comparisons"| DB
```

| Layer | Technologies |
| --- | --- |
| Frontend | JavaScript, React, Vite, React Router, Axios, Tailwind CSS, shadcn-style components, Lucide, and Recharts |
| Backend | Node.js 22, Express, Zod, Helmet, CORS, express-rate-limit, and jsonwebtoken |
| Data | MongoDB with Mongoose, with Atlas as the hosted database |
| AI | Google Gemini via the Google Gen AI SDK and native function calling |
| Verification | Vitest, Supertest, React Testing Library, and service smoke checks |

### Database and relationships

```mermaid
erDiagram
    USER ||--o{ AUTH_SESSION : signs_in
    USER ||--o{ AGENT : owns
    USER ||--o{ TOOL_DEFINITION : registers
    AGENT ||--o{ PROMPT_VERSION : versions
    AGENT ||--o{ EXECUTION : runs
    AGENT ||--o{ TEST_CASE : tests
    AGENT ||--o{ REGRESSION_RUN : compares
    PROMPT_VERSION ||--o{ EXECUTION : configures
    TEST_CASE o|--o{ EXECUTION : supplies_input
    REGRESSION_RUN ||--|{ REGRESSION_CASE : embeds
    REGRESSION_CASE o|--o| EXECUTION : baseline
    REGRESSION_CASE o|--o| EXECUTION : candidate
```

- **User and AuthSession** store account details, salted password hashes, and expiring sessions. Normalized email is unique. A TTL index expires session records, and authentication also checks the expiration directly.
- **Agent and PromptVersion** hold the account’s agent configuration and immutable prompts. A compound index keeps version numbers unique per agent. Agents refer to allowed custom or built-in tools by name.
- **ToolDefinition** holds immutable, account-owned mock or HTTP definitions. The combination of owner and tool name is unique. Built-in names are reserved and loaded from the application catalog.
- **Execution** references its owner, agent, prompt version and, when applicable, test case. It stores the input, final response, configuration snapshot, trace, metrics, and saved test snapshot and assessment.
- **TestCase and RegressionRun** store reusable assertions and historical comparisons. Each regression embeds case snapshots, both execution IDs when available, and both assessments and metrics. A case’s two execution links can be absent in an incomplete report.

### Gemini and the execution engine

1. The API resolves the agent, prompt version, and eligible tool definitions within the signed-in account.
2. The runner sends the system instruction, input, and function declarations to Gemini. Gemini’s SDK automatic function execution is disabled.
3. AgentLens validates returned function names and arguments and dispatches eligible calls. It sends the results or structured errors back to Gemini with the provider call IDs when present.
4. The runner saves the final text or terminal error, with trace events and metrics for the steps it observed. Each local tool invocation has a `toolCallId` that ties its request, handler activity, and outcome together.

AgentLens runs agents defined in its own workspace. Its integration surface is the Gemini API and the registered tool interface.

### Dynamic tools and external data

| Type | Where results come from |
| --- | --- |
| Built-in | Local fictional fixtures, including the doctor search and appointment availability tools |
| Mock | Fixed JSON supplied by the owner. No upstream service is called |
| HTTP | Live JSON from a server-approved HTTPS GET endpoint |
| HTTP fallback | Optional configured JSON. Gemini receives it labeled as simulated alongside the failure of the live call |

The HTTP timeout and byte cap apply before a response is handed to Gemini. Approved targets are resolved to validated public IPv4 addresses, and connections retain hostname verification. The executor restricts requests to the approved endpoint template and rejects redirects. A fallback must also fit the configured limit and the 16 KiB definition cap.

### Execution logging and monitoring

Playground runs, individual tests, and comparisons all produce saved execution records. The timeline distinguishes tool requests, handler starts, rejections, results, errors, and selected fallbacks. It shows Gemini response latency, tool elapsed time, JSON payload size, and token usage when available. A timeout displays the time AgentLens waited. Bounded traces flag omissions, and metrics distinguish partial and unavailable token usage. The overview aggregates stored runs and seven days of UTC activity for the signed-in account.

### Deterministic tool claims and prompt regression

The evaluator checks five observable claims. A tool was attempted, a handler ran, an argument matched a typed value, a tool was never attempted, or a handler never ran. Arguments for the same tool must match the same invocation. If the test also requires handler invocation, the evidence must share the same `toolCallId`. Absence claims require complete trace evidence. A passing assessment establishes only the configured tool behavior. The final answer’s factual accuracy remains outside those assertions.

A regression runs the baseline and candidate sequentially for each selected case. Both versions use the same captured inputs, assertions, and tool configuration. Each version can make separate live HTTP requests, so upstream state or fallback use may differ. The report shows improvements, regressions, unchanged results, and inconclusive cases. Paired pass rates require an evaluable result on both sides.

### Security and resource management

- Passwords are salted and hashed with scrypt. HttpOnly cookies carry 15-minute access JWTs and rotating refresh JWTs with a seven-day absolute session lifetime. Logout revokes the stored session.
- API queries scope resources by account ownership. State-changing requests require the configured origin. Production cookies use HTTPS.
- The backend validates inputs and applies rate limits, concurrency caps, and a rolling model request budget. Outbound HTTP, tool arguments, results, traces, and execution time have separate bounds.
- API keys, signing secrets, and the MongoDB URI belong in the backend environment. The frontend needs only the API origin.

| Default limit | Value |
| --- | --- |
| API and execution POST rate | 60 API requests per minute per IP, including up to 10 execution POSTs per minute per IP |
| Model requests | 5 rounds per run, 60 model requests per hour per process |
| Execution | 2 active runs per process, 45 seconds per run, up to 10 tool calls eligible for dispatch |
| HTTP tool | 5 seconds including DNS and reading, 64 KiB response limit |
| Regression | 3 cases, 1 active batch per process, 90-second batch deadline |

## Repository organization

```text
frontend/
  src/components/        Shared UI, session, and execution evidence
  src/features/          Workspace views and reviewer workflows
  src/lib/               API client and shared helpers
backend/
  src/routes/            REST entry points
  src/controllers/       API response handling
  src/middleware/        Session, input, and request safeguards
  src/services/          Workspace logic and Gemini integration
  src/execution/         Execution loop, metrics, tracing, and limits
  src/evaluation/        Assertion and regression logic
  src/tools/             Tool definitions and execution strategies
  src/models/            MongoDB schemas and indexes
  scripts/               Local service and execution checks
docs/
  API.md                 REST contracts and examples
  images/                Screenshots of the running app
```

## Local setup

Use Node.js 22.12 or newer within the Node 22 release line. From the repository root, install both lockfiles and create local environment files.

```powershell
npm --prefix backend ci
npm --prefix frontend ci
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env
```

| Variable | Configuration |
| --- | --- |
| Backend `MONGODB_URI` | A local or Atlas MongoDB database. A disposable database is useful for the walkthrough. |
| Backend `GEMINI_API_KEY` | Required for real Gemini execution. |
| Backend `GEMINI_MODEL` | Defaults to `gemini-3.5-flash-lite`. |
| Backend `FRONTEND_ORIGIN` | Exact UI origin. Locally this defaults to `http://localhost:5173`. |
| Backend `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Distinct random values of at least 32 characters. Required in production. Omitted development keys are generated on startup. |
| Backend `AUTH_COOKIE_SAME_SITE` | Defaults to `lax`. Use `none` for an HTTPS cross-site deployment where the browser accepts partitioned cookies. |
| Backend `HTTP_TOOL_ALLOWED_ENDPOINTS` | Optional comma-separated list of exact HTTPS endpoint templates for live tools. |
| Frontend `VITE_API_URL` | API origin. Use `http://localhost:3000` locally. |

Start each application in its own terminal.

```powershell
npm --prefix backend run dev
npm --prefix frontend run dev
```

Open `http://localhost:5173` and create an account. Use the same hostname for both local apps so the browser can send the session cookies. `GET http://localhost:3000/api/health` checks that the API responds.

### Test and verification scripts

```powershell
npm --prefix backend test
npm --prefix frontend test
npm --prefix frontend run build
```

| Optional script | What it checks |
| --- | --- |
| `npm --prefix backend run check:services` | MongoDB connectivity and a Gemini request |
| `npm --prefix backend run check:tools` | Local tool execution and validation |
| `npm --prefix backend run check:gemini-tools` | A Gemini function-calling round trip |
| `npm --prefix backend run check:execution` | Live Gemini execution through the API in a temporary database |

The standard test suites use controlled fixtures and mocks. Live Gemini checks use the configured provider quota. The full execution smoke script needs permission to create and remove its own disposable database.

## Deployment configuration

| Service | Settings |
| --- | --- |
| Vercel | Use `frontend` as the root, Vite as the framework, and `dist` as the build output. Set `VITE_API_URL` to the HTTPS backend origin. The included rewrite handles workspace deep links. |
| Render | Use `backend` as the root, `npm ci` to build, `npm start` to run, and `/api/health` for health checks. Set `NODE_ENV=production`, `FRONTEND_ORIGIN` to the exact HTTPS frontend origin, and the private database, Gemini, and JWT variables. |
| MongoDB Atlas | Allow the backend connection and use a database account with permission to initialize collections and indexes. Supply the connection string as `MONGODB_URI`. |

For separate frontend and API sites, configure `AUTH_COOKIE_SAME_SITE=none` and verify signup, logout, and protected page reloads in the deployment browser. The frontend calls the API directly for synchronous runs and comparisons.

## Reviewer showcase

1. Create an account and register a mock tool named `inventory_lookup` with no parameters and response `{"stock":12}`.
2. Create an agent, assign the tool, and save a prompt directing Gemini to call it before answering an inventory question.
3. Run the agent in Playground. Open the saved execution and match the tool request, handler start, and result by `toolCallId`.
4. Save a case asserting that the tool handler ran, then run it against the first prompt version.
5. Save a second prompt version and compare both versions using that test case. Inspect the paired assessment and both execution links.
6. Create a second account and open a copied execution link from the first account. The API should return a scoped `404`.

The walkthrough uses a real Gemini model and a simulated inventory response. The actual comparison outcome depends on the two model runs.

## Constraints and areas for enhancement

- Long runs and comparisons are synchronous. Rate and model budgets are process-local. A restart resets those counters and can leave a partially saved run.
- Live HTTP results can change between prompt versions. Capturing and replaying tool results would make prompt comparisons more repeatable.
- AgentLens supports configured Gemini agents and allowlisted HTTPS GET tools. Broader provider support and distributed execution queues are potential extensions.
- Trace caps and response caps limit stored evidence. Semantic or factual answer quality would require evaluation beyond the current tool claims.

## AI involvement

OpenAI Codex assisted with implementation, tests, and documentation. Gemini provides the runtime model responses and native tool requests. The application’s validators, tool dispatcher, deterministic evaluator, and comparison logic run as ordinary backend code.
