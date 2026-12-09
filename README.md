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

| Service | Settings |
| --- | --- |
| Render | Use the `backend` root directory, `npm ci` as the build command, `npm start` as the start command, and `/api/health` as the health check path. Set `FRONTEND_ORIGIN` to the Vercel origin and add `MONGODB_URI` and `GEMINI_API_KEY` as backend environment variables. |
| Vercel | Use the `frontend` root directory, Vite preset, and Node.js 22. Set `VITE_API_URL` to the Render origin. The included rewrite supports React Router deep links. |
| Atlas | Create database credentials, authorize the backend connection in Atlas network access settings, and use the Atlas connection string as `MONGODB_URI`. |
