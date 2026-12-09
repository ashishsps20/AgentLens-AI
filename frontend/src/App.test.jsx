import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import { api, resolveApiOrigin } from '@/lib/api';
import { serializeAssertions } from '@/features/tests';
import { Report } from '@/features/regressions';
import { Metrics, Trace } from '@/components/evidence';

const settings = { maxCases: 2, httpEnabled: true, httpTimeoutMs: 5000, toolMaxResultBytes: 65536, maxInputChars: 4000 };
it('shows model timing, HTTP wait time, and the size of the configured fallback', () => {
  render(<Trace record={{ traceSummary: { complete: true }, trace: [
    { type: 'model_response', data: { metrics: { latencyMs: 310.2 } } },
    { type: 'tool_error', toolName: 'inventory', toolCallId: 'call-id',
      data: { toolType: 'http', error: { code: 'TOOL_TIMEOUT' }, latencyMs: 5000 } },
    { type: 'tool_fallback', toolName: 'inventory', toolCallId: 'call-id', data: { resultBytes: 15 } },
  ] }} />);
  expect(screen.getByText('310 ms')).toBeTruthy();
  expect(screen.getByText('Waited 5,000 ms')).toBeTruthy();
  expect(screen.getByText('HTTP request timed out')).toBeTruthy();
  expect(screen.getByText('Configured fallback selected')).toBeTruthy();
  expect(screen.getByText('15 bytes of JSON')).toBeTruthy();
});
it('requires an explicit secure API origin for hosted builds and preserves local development', () => {
  const host = 'workspace.example.com';
  expect(resolveApiOrigin(undefined, host)).toBeNull();
  expect(resolveApiOrigin('http://api.example.com', host)).toBeNull();
  expect(resolveApiOrigin('http://localhost:3000', host)).toBeNull();
  expect(resolveApiOrigin('https://api.example.com/', host)).toBe('https://api.example.com');
  expect(resolveApiOrigin(undefined, 'localhost')).toBe('http://localhost:3000');
});
const agent = { _id: 'agent1', name: 'Inventory agent', allowedTools: ['inventory'] };
const history = [
  { _id: 'prompt2', version: 2 },
  { _id: 'prompt1', version: 1 },
];
let adapter, handle, signedIn;
const account = { id: "account1", name: "Workspace owner", email: "owner@example.test" };
const denied = req => ({ config: req, response: { status: 401, data: { error: { code: "AUTH_REQUIRED" } } } });
beforeEach(() => {
  adapter = api.defaults.adapter;
  signedIn = false;
  handle = vi.fn(async (req) => {
    let data;
    if (req.url === '/api/health') data = { status: 'ok' };
    else if (req.url === '/api/auth/me') {
      if (!signedIn) throw denied(req);
      data = { data: account };
    } else if (req.url === '/api/auth/refresh') {
      if (!signedIn) throw denied(req);
    } else if (['/api/auth/login','/api/auth/signup'].includes(req.url)) {
      signedIn = true;
      data = { data: account };
    } else if (req.url === '/api/auth/logout') signedIn = false;
    else if (req.url === '/api/workspace') data = { data: settings };
    else if (req.url === '/api/agents') data = { data: [agent], pagination: { totalPages: 1 } };
    else if (req.url.endsWith('/versions')) data = { data: history };
    else if (req.url === '/api/tools') data = { data: [] };
    else throw new Error('Unexpected test request ' + req.url);
    return { data, status: 200, headers: {}, config: req, statusText: 'OK' };
  });
  api.defaults.adapter = (req) => handle(req);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  api.defaults.adapter = adapter;
  vi.restoreAllMocks();
});
function open(path, authenticated = false) {
  signedIn = authenticated;
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}
it('renders the public home and its account links without checking the API', async () => {
  open('/');
  await act(async () => {});
  expect(screen.getByRole('heading', { name: 'Build and test AI agents.' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
  expect(screen.getByRole('link', { name: 'Create an account' }).getAttribute('href')).toBe('/signup');
  expect(handle).not.toHaveBeenCalled();
});
it('reports a healthy API after a public connection check', async () => {
  open('/login');
  fireEvent.click(await screen.findByRole('button', { name: 'Check API' }));
  expect(await screen.findByText('API is healthy.')).toBeTruthy();
  expect(handle.mock.calls[0][0].headers.Authorization).toBeUndefined();
});
it('signs in with cookies, retains the requested route and logs out from the profile', async () => {
  open('/tools');
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: account.email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fictional password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('heading', { name: 'Tool registry' });
  await screen.findByText('No tools registered.');
  expect(handle.mock.calls.every(([req]) => req.withCredentials && !req.headers.Authorization)).toBe(true);
  fireEvent.click(screen.getByLabelText('Profile'));
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  expect(signedIn).toBe(false);
});
it('opens signup, submits the account fields and opens the workspace', async () => {
  open('/tools');
  fireEvent.click(await screen.findByRole('link', { name: 'Create an account' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: account.name } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: account.email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fictional password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
  await screen.findByRole('heading', { name: 'Tool registry' });
  expect(handle.mock.calls.some(([req]) => req.url === '/api/auth/signup')).toBe(true);
});
it('shares one refresh across concurrent expired requests', async () => {
  signedIn = true;
  handle.mockImplementationOnce(async req => { throw denied(req); })
    .mockImplementationOnce(async req => { throw denied(req); });
  await Promise.all([api.get('/api/tools'), api.get('/api/tools')]);
  expect(handle.mock.calls.filter(([req]) => req.url === '/api/auth/refresh')).toHaveLength(1);
});
it('blocks malformed mock JSON and submits the declared parameter type and simulated value', async () => {
  open('/tools/new', true);
  fireEvent.change(await screen.findByLabelText('Tool name'), { target: { value: 'inventory' } });
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Lookup' } });
  fireEvent.click(screen.getByText('Add parameter'));
  fireEvent.change(screen.getByLabelText('Parameter name'), { target: { value: 'quantity' } });
  fireEvent.change(screen.getByLabelText('Parameter type'), { target: { value: 'integer' } });
  fireEvent.change(screen.getByLabelText('minimum'), { target: { value: '0' } });
  fireEvent.click(screen.getByLabelText('Required'));
  fireEvent.change(screen.getByLabelText('Simulated JSON response'), { target: { value: 'invalid' } });
  fireEvent.click(screen.getByRole('button', { name: 'Register tool' }));
  await screen.findByText(/must contain valid JSON/);
  expect(handle.mock.calls.some(([r]) => r.method === 'post' && r.url === '/api/tools')).toBe(false);
  fireEvent.change(screen.getByLabelText('Simulated JSON response'), { target: { value: 'false' } });
  fireEvent.click(screen.getByRole('button', { name: 'Register tool' }));
  await screen.findByRole('heading', { name: 'Tool registry' });
  const req = handle.mock.calls.find(([r]) => r.method === 'post')[0];
  expect(JSON.parse(req.data)).toMatchObject({
    type: 'mock',
    mockResponse: false,
    parameterSchema: { properties: { quantity: { type: 'integer', minimum: 0 } }, required: ['quantity'] },
  });
});
it.each([500, false, null, '500', { nested: false }])('retains JSON assertion value %j', (value) => {
  expect(
    serializeAssertions([
      {
        type: 'tool_argument_equals',
        toolName: 'inventory',
        argumentPath: 'amount',
        expected: JSON.stringify(value),
      },
    ])[0].expectedValue
  ).toEqual(value);
});
it('selects a real agent and version, locks pending execution and shows quota failure without resubmitting', async () => {
  open('/playground', true);
  const version = await screen.findByLabelText('Prompt version');
  expect(screen.getByLabelText('Agent').value).toBe(agent._id);
  fireEvent.change(version, { target: { value: 'prompt1' } });
  fireEvent.change(screen.getByLabelText('User input'), { target: { value: 'Check stock' } });
  let reject;
  handle.mockImplementationOnce(
    (req) =>
      new Promise((_resolve, fail) => {
        reject = () =>
          fail({
            config: req,
            response: {
              status: 429,
              data: { error: { code: 'GEMINI_RATE_LIMIT', message: 'Quota exceeded.' } },
            },
          });
      })
  );
  const button = screen.getByRole('button', { name: 'Run agent' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(button.disabled).toBe(true);
  await screen.findByText(/Waiting for the server/);
  await waitFor(() => expect(reject).toBeTypeOf('function'));
  await act(async () => reject());
  expect((await screen.findByRole('alert')).textContent).toContain('GEMINI_RATE_LIMIT');
  const posts = handle.mock.calls.filter(([r]) => r.method === 'post');
  expect(posts.length).toBe(1);
  expect(JSON.parse(posts[0][0].data)).toEqual({ promptVersionId: 'prompt1', input: 'Check stock' });
});
it('renders absent tokens and measured zero latency distinctly', () => {
  render(<Metrics value={{ latencyMs: 0, tokenUsage: 'partial' }} />);
  expect(screen.getByText('0 ms')).toBeTruthy();
  expect(screen.getByText('Total tokens').nextSibling.textContent).toBe('Unavailable');
  expect(screen.getByText('partial')).toBeTruthy();
});
it('renders an incomplete pair with its persisted baseline link and excluded denominator', () => {
  const side = { passRate: null, evaluable: 0, excluded: 1 };
  const run = {
    _id: 'report',
    agentId: 'agent1',
    status: 'failed',
    error: { code: 'REGRESSION_TIMEOUT', message: 'Deadline expired.' },
    cases: [
      {
        testCaseId: 'case',
        testSnapshot: { name: 'Inventory' },
        baselineExecutionId: 'saved',
        baselineAssessment: { status: 'error' },
        outcome: 'inconclusive',
      },
    ],
    summary: {
      selected: 1,
      completedComparisons: 0,
      improved: 0,
      regressed: 0,
      unchanged_passed: 0,
      unchanged_failed: 0,
      inconclusive: 1,
      paired: { evaluable: 0, excluded: 1 },
      candidate: side,
      baseline: side,
      metrics: {},
    },
  };
  render(
    <MemoryRouter>
      <Report run={run} />
    </MemoryRouter>
  );
  expect(screen.getByText(/0 evaluable pairs · 1 excluded pairs/)).toBeTruthy();
  const row = screen.getByText('Inventory').closest('tr');
  expect(within(row).getByText('inconclusive')).toBeTruthy();
  expect(within(row).getByText('Execution unavailable')).toBeTruthy();
  expect(within(row).getByRole('link').getAttribute('href')).toBe('/agents/agent1/executions/saved');
});
