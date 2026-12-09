import axios from 'axios';

const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
export function resolveApiOrigin(configured, hostname) {
  const local = localHosts.has(hostname);
  if (!configured) return local ? 'http://' + hostname + ':3000' : null;
  try {
    const url = new URL(configured);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    if (localHosts.has(url.hostname) && !local) return null;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && local && localHosts.has(url.hostname))) {
      return url.origin;
    }
  } catch { /* The request interceptor displays a configuration error. */ }
  return null;
}

const apiOrigin = resolveApiOrigin(import.meta.env.VITE_API_URL, window.location.hostname);
export const api = axios.create({
  baseURL: apiOrigin,
  timeout: 20000,
  withCredentials: true,
});
let refreshRequest;
let sessionGeneration = 0;
let refreshVersion = 0;
api.interceptors.request.use((request) => {
  if (!apiOrigin || new URL(request.url, apiOrigin).origin !== apiOrigin) {
    throw new Error('Configure VITE_API_URL with the HTTPS backend origin before connecting this workspace.');
  }
  request.sessionGeneration ??= sessionGeneration;
  request.refreshVersion = refreshVersion;
  return request;
});
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const request = error.config;
    if (error.response?.data?.error?.code !== 'AUTH_REQUIRED' || !request ||
        request.skipRefresh || request.retried || request.sessionGeneration !== sessionGeneration) throw error;
    request.retried = true;
    try {
      if (request.refreshVersion === refreshVersion) {
        refreshRequest ??= api.post('/api/auth/refresh', null, { skipRefresh: true })
          .then(() => { refreshVersion++; })
          .finally(() => { refreshRequest = null; });
        await refreshRequest;
      }
    } catch (failure) {
      if (failure.response?.status === 401 && request.sessionGeneration === sessionGeneration) {
        sessionGeneration++;
        window.dispatchEvent(new Event('agentlens-session-ended'));
      }
      throw failure;
    }
    if (request.sessionGeneration !== sessionGeneration) throw error;
    // AUTH_REQUIRED comes from middleware before any protected operation can run.
    return api.request(request);
  }
);

const root = '/api/agents';
const path = (agent, resource) => root + '/' + encodeURIComponent(agent) + '/' + resource;
const body = (promise) => promise.then((response) => response.data.data);
const page = (url, number = 1, limit = 12) =>
  api.get(url, { params: { page: number, limit } }).then((response) => response.data);
const save = (url, fields) => body(api.post(url, fields));
const running = new Set();
async function run(url, fields) {
  if (running.has(url))
    throw new Error('A request is already running. Check its history before starting another.');
  running.add(url);
  try {
    return await body(api.post(url, fields, { timeout: 180000 }));
  } finally {
    running.delete(url);
  }
}

export const workspace = {
  access: () => body(api.get('/api/workspace')),
  overview: () => body(api.get('/api/workspace', { params: { view: 'overview' } })),
};
async function changeSession(action, fields) {
  sessionGeneration++;
  await refreshRequest?.catch(() => {});
  const response = await api.post('/api/auth/' + action, fields, { skipRefresh: true });
  return response.data?.data;
}
export const session = {
  me: () => body(api.get('/api/auth/me')),
  login: fields => changeSession('login', fields),
  signup: fields => changeSession('signup', fields),
  logout: () => changeSession('logout'),
};
export const agents = {
  list: (number, limit) => page(root, number, limit),
  get: (id) => body(api.get(root + '/' + id)),
  create: (fields) => save(root, fields),
  update: (id, fields) => body(api.patch(root + '/' + id, fields)),
};
export const versions = {
  list: (id) => body(api.get(path(id, 'versions'))),
  create: (id, fields) => save(path(id, 'versions'), fields),
};
export const tools = {
  list: () => body(api.get('/api/tools')),
  create: (fields) => save('/api/tools', fields),
};
export const executions = {
  list: (id, number) => page(path(id, 'executions'), number),
  get: (id, key) => body(api.get(path(id, 'executions/' + key))),
  run: (id, fields) => run(path(id, 'executions'), fields),
};
export const cases = {
  list: (id, number, limit) => page(path(id, 'test-cases'), number, limit),
  get: (id, key) => body(api.get(path(id, 'test-cases/' + key))),
  create: (id, fields) => save(path(id, 'test-cases'), fields),
  update: (id, key, fields) => body(api.patch(path(id, 'test-cases/' + key), fields)),
  run: (id, key, promptVersionId) => run(path(id, 'test-cases/' + key + '/run'), { promptVersionId }),
};
export const regressions = {
  list: (id, number) => page(path(id, 'regressions'), number),
  get: (id, key) => body(api.get(path(id, 'regressions/' + key))),
  create: (id, fields) => run(path(id, 'regressions'), fields),
};
// Picker options must include older pages as well.
export async function allPages(fetchPage) {
  const items = [];
  for (let number = 1; ; number++) {
    const { data, pagination } = await fetchPage(number, 100);
    items.push(...data);
    if (number >= pagination.totalPages) return items;
  }
}

export function errorMessage(error) {
  const problem = error.response?.data?.error;
  if (problem) {
    const extra = Array.isArray(problem.details)
      ? problem.details
          .map((issue) => [issue.path?.join('.'), issue.message].filter(Boolean).join(' — '))
          .join('\n')
      : '';
    const savedId = problem.details?.regressionId || problem.details?.executionId;
    return [problem.message, problem.code, extra, savedId && 'Allocated record ID: ' + savedId]
      .filter(Boolean)
      .join('\n');
  }
  const recovery =
    error.config?.method === 'post' && error.config?.timeout === 180000
      ? ' Check saved history before starting another run.'
      : '';
  if (error.code === 'ECONNABORTED') return 'Request timed out.' + recovery;
  if (error.isAxiosError)
    return 'Could not reach the API. Check your connection and backend origin.' + recovery;
  return error.message || 'The request could not be completed.';
}
