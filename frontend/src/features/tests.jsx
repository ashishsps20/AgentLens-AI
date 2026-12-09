import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { agents, cases, versions } from '@/lib/api';
import { useAction, useResource } from '@/lib/hooks';
import { useWorkspace } from '@/components/session';
import {
  Alert,
  Button,
  Dialog,
  Empty,
  Header,
  LinkButton,
  Load,
  Pagination,
  VersionSelect,
} from '@/components/common';

const types = {
  tool_attempted: 'Tool attempted',
  tool_executed: 'Handler invoked',
  tool_argument_equals: 'Argument equals',
  tool_not_attempted: 'Tool never attempted',
  tool_not_executed: 'Handler never invoked',
};
function draft(assertion = {}) {
  return {
    id: crypto.randomUUID(),
    type: assertion.type || 'tool_attempted',
    toolName: assertion.toolName || '',
    argumentPath: assertion.argumentPath || '',
    expected: JSON.stringify(assertion.expectedValue) ?? '',
  };
}
export function serializeAssertions(rows) {
  return rows.map(({ type, toolName, argumentPath, expected }, i) => {
    if (type !== 'tool_argument_equals') return { type, toolName };
    let expectedValue;
    try {
      expectedValue = JSON.parse(expected);
    } catch {
      throw new Error(
        'Assertion ' + (i + 1) + ' needs a valid JSON expected value. Wrap text values in double quotes.'
      );
    }
    return { type, toolName, argumentPath, expectedValue };
  });
}
export function TestEditor() {
  const { agentId, testId } = useParams(),
    { state } = useLocation();
  const resource = useResource([agentId, testId], () =>
    Promise.all([agents.get(agentId), testId ? cases.get(agentId, testId) : null])
  );
  return (
    <Load resource={resource}>
      {([agent, test]) => (
        <CaseForm key={testId || agentId} agent={agent} test={test} initialInput={state?.input} />
      )}
    </Load>
  );
}
function CaseForm({ agent, test, initialInput }) {
  const [name, setName] = useState(test?.name || ''),
    [input, write] = useState(test?.input || initialInput || '');
  const [rows, setRows] = useState(() => (test ? test.assertions.map(draft) : [draft()]));
  const { maxInputChars } = useWorkspace();
  const action = useAction(),
    navigate = useNavigate();
  function update(id, field, value) {
    setRows(rows.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  }
  function save() {
    const fields = { name, input, assertions: serializeAssertions(rows) };
    return test ? cases.update(agent._id, test._id, fields) : cases.create(agent._id, fields);
  }
  return (
    <>
      <Header title={test ? 'Edit test case' : 'Create test case'} description={agent.name} />
      <form
        className="panel form wide"
        onSubmit={(e) => {
          e.preventDefault();
          action.submit(save, () => navigate('/agents/' + agent._id + '/test-cases'));
        }}
      >
        <label>
          Case name
          <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Test input
          <textarea
            rows={4}
            required
            maxLength={maxInputChars}
            value={input}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        <fieldset>
          <legend>Behavioral assertions</legend>
          <p>
            Related argument checks for one tool must match the same invocation. A handler-invoked assertion
            also requires that call to reach its handler.
          </p>
          {rows.map((row, i) => (
            <div className="parameter" key={row.id}>
              <div className="row-between">
                <h3>Assertion {i + 1}</h3>
                <Button
                  aria-label={'Remove assertion ' + (i + 1)}
                  disabled={rows.length === 1}
                  onClick={() => setRows(rows.filter((r) => r.id !== row.id))}
                >
                  <Trash2 />
                </Button>
              </div>
              <div className="two">
                <label>
                  Behavior
                  <select value={row.type} onChange={(e) => update(row.id, 'type', e.target.value)}>
                    {Object.entries(types).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Tool name
                  {row.type.startsWith('tool_not_') ? (
                    <input
                      required
                      value={row.toolName}
                      onChange={(e) => update(row.id, 'toolName', e.target.value)}
                      placeholder="Any tool identifier"
                    />
                  ) : (
                    <select
                      required
                      value={row.toolName}
                      onChange={(e) => update(row.id, 'toolName', e.target.value)}
                    >
                      <option value="">Choose assigned tool</option>
                      {agent.allowedTools.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  )}
                </label>
              </div>
              {row.type === 'tool_argument_equals' && (
                <div className="two">
                  <label>
                    Argument path
                    <input
                      required
                      value={row.argumentPath}
                      onChange={(e) => update(row.id, 'argumentPath', e.target.value)}
                    />
                  </label>
                  <label>
                    Expected value (JSON)
                    <input
                      required
                      className="mono"
                      value={row.expected}
                      onChange={(e) => update(row.id, 'expected', e.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>
          ))}
          <Button disabled={rows.length >= 20} onClick={() => setRows([...rows, draft()])}>
            <Plus />
            Add assertion
          </Button>
        </fieldset>
        <Alert message={action.error} />
        <Button type="submit" variant="primary" disabled={action.busy}>
          Save test case
        </Button>
      </form>
    </>
  );
}
export function TestCases({ agent }) {
  const [params, setPage] = useSearchParams(),
    page = Number(params.get('page')) || 1;
  const resource = useResource([agent._id, page], () =>
    Promise.all([cases.list(agent._id, page), versions.list(agent._id)])
  );
  const [selected, choose] = useState(null);
  const base = '/agents/' + agent._id;
  return (
    <>
      <Header title="Test cases" description="Evaluate recorded tool behavior against explicit assertions.">
        <LinkButton primary to={base + '/test-cases/new'}>
          <Plus />
          Create test case
        </LinkButton>
      </Header>
      <Load resource={resource}>
        {([{ data, pagination }, history]) => (
          <>
            {data.length ? (
              data.map((t) => (
                <section className="panel" key={t._id}>
                  <div className="row-between">
                    <h2>{t.name}</h2>
                    <small>{t.assertions.length} assertions</small>
                  </div>
                  <p className="response">{t.input}</p>
                  <div className="actions">
                    <LinkButton to={base + '/test-cases/' + t._id + '/edit'}>
                      <Pencil />
                      Edit
                    </LinkButton>
                    <Button onClick={() => choose(t)}>
                      <Play />
                      Run test
                    </Button>
                  </div>
                </section>
              ))
            ) : (
              <Empty>No saved test cases for this agent.</Empty>
            )}
            <Pagination pagination={pagination} change={(n) => setPage({ page: n })} />
            {selected && (
              <RunCase agent={agent} test={selected} history={history} close={() => choose(null)} />
            )}
          </>
        )}
      </Load>
    </>
  );
}
function RunCase({ agent, test, history, close }) {
  const [version, select] = useState(history[0]?._id || ''),
    action = useAction(),
    navigate = useNavigate();
  return (
    <Dialog
      title={'Run ' + test.name}
      close={() => {
        if (!action.busy) close();
      }}
    >
      <div className="form">
        <VersionSelect value={version} items={history} onChange={select} disabled={action.busy} />
        {!history.length && <Link to={'/agents/' + agent._id}>Create a prompt version</Link>}
        <p>Runs one Gemini execution and evaluates its saved tool trace.</p>
        <Alert message={action.error} />
        <Button
          variant="primary"
          disabled={!version || action.busy}
          onClick={() =>
            action.submit(
              () => cases.run(agent._id, test._id, version),
              (data) => navigate('/agents/' + agent._id + '/executions/' + data.executionId)
            )
          }
        >
          {action.busy ? 'Running test…' : 'Run saved test'}
        </Button>
      </div>
    </Dialog>
  );
}
