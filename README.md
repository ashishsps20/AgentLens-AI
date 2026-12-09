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

## Verification

```sh
npm --prefix backend test
npm --prefix frontend test
npm --prefix frontend run build
```

## Deployment settings

With `NODE_ENV=production`, the backend requires `MONGODB_URI` and starts listening only after MongoDB connects and the model indexes initialize.

| Service | Settings |
| --- | --- |
| Render | Use the `backend` root directory, `npm ci` as the build command, `npm start` as the start command, and `/api/health` as the health check path. Set `FRONTEND_ORIGIN` to the Vercel origin and add `MONGODB_URI` and `GEMINI_API_KEY` as backend environment variables. |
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
