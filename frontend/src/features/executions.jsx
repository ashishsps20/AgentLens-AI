import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Activity, Play } from 'lucide-react';
import { executions, versions } from '@/lib/api';
import { useAction, useResource } from '@/lib/hooks';
import { useWorkspace } from '@/components/session';
import {
  Alert,
  Badge,
  Button,
  date,
  Empty,
  Header,
  Json,
  LinkButton,
  Load,
  metric,
  Pagination,
  VersionSelect,
} from '@/components/common';
import { Assessment, Metrics, Trace } from '@/components/evidence';

export function Playground({ agent }) {
  const history = useResource(agent._id, () => versions.list(agent._id));
  return <Load resource={history}>{(items) => <PlayForm agent={agent} items={items} />}</Load>;
}
function PlayForm({ agent, items }) {
  const [promptVersionId, select] = useState(items[0]?._id || ''),
    [input, write] = useState('');
  const [record, result] = useState(null);
  const { maxInputChars } = useWorkspace();
  const action = useAction(),
    base = '/agents/' + agent._id;
  return (
    <>
      <Header
        title="Playground"
        description="Run Gemini with an immutable prompt and inspect the recorded evidence."
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          result(null);
          action.submit(() => executions.run(agent._id, { promptVersionId, input }), result);
        }}
        className="split"
      >
        <section className="panel form">
          <h2>Configuration</h2>
          <VersionSelect value={promptVersionId} items={items} onChange={select} disabled={action.busy} />
          {!items.length && <Link to={base}>Create a prompt version</Link>}
          <h3>Assigned tools</h3>
          <div className="chips">
            {agent.allowedTools.length
              ? agent.allowedTools.map((t) => <code key={t}>{t}</code>)
              : 'No assigned tools'}
          </div>
        </section>
        <section className="panel form">
          <label>
            User input
            <textarea
              rows={6}
              required
              maxLength={maxInputChars}
              disabled={action.busy}
              value={input}
              onChange={(e) => write(e.target.value)}
              placeholder="Enter the task for this agent…"
            />
          </label>
          <Alert message={action.error} />
          <Button variant="primary" type="submit" disabled={action.busy || !promptVersionId || !input.trim()}>
            <Play />
            {action.busy ? 'Running agent…' : 'Run agent'}
          </Button>
          {action.busy && <p role="status">Waiting for the server to return the saved execution.</p>}
        </section>
      </form>
      {record && (
        <>
          <div className="page-head">
            <h2>
              Run result <Badge value={record.status} />
            </h2>
            <div className="actions">
              <LinkButton to={base + '/executions/' + record._id}>Open execution</LinkButton>
              <LinkButton to={base + '/test-cases/new'} state={{ input: record.input }}>
                Create test from input
              </LinkButton>
            </div>
          </div>
          <Evidence record={record} />
        </>
      )}
    </>
  );
}
function Evidence({ record }) {
  return (
    <>
      <Alert message={record.error && record.error.code + ' · ' + record.error.message} />
      <div className="split">
        <div>
          <section className="panel">
            <h2>Final response</h2>
            {record.trace?.some(event => event.type === 'tool_fallback') && (
              <p>The trace includes a configured fallback. Its data is unverified.</p>
            )}
            <div className="response">{record.finalResponse || 'No final response recorded.'}</div>
          </section>
          <Metrics value={record.metrics} />
        </div>
        <Trace record={record} />
      </div>
      {record.assessment && (
        <section className="panel">
          <Assessment value={record.assessment} snapshot={record.testSnapshot} />
        </section>
      )}
    </>
  );
}
export function ExecutionList({ agent }) {
  const [params, set] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  const resource = useResource([agent._id, page], () => executions.list(agent._id, page));
  return (
    <>
      <Header title="Execution history" description={'Saved runs for ' + agent.name + '.'}>
        <LinkButton primary to={'/agents/' + agent._id + '/playground'}>
          <Play />
          Open playground
        </LinkButton>
      </Header>
      <Load resource={resource}>
        {({ data, pagination }) => (
          <>
            {data.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {[
                        'Execution',
                        'Prompt version',
                        'Source',
                        'Status',
                        'Started',
                        'Latency',
                        'Tokens',
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((row) => (
                      <tr key={row._id}>
                        <td>
                          <Link className="mono" to={'/agents/' + agent._id + '/executions/' + row._id}>
                            {row._id}
                          </Link>
                        </td>
                        <td>
                          <code>{row.promptVersionId}</code>
                        </td>
                        <td>{row.source}</td>
                        <td>
                          <Badge value={row.status} />
                        </td>
                        <td>{date(row.createdAt)}</td>
                        <td>{metric(row.metrics?.latencyMs, ' ms')}</td>
                        <td>
                          {metric(row.metrics?.totalTokens)}{' '}
                          <small>{row.metrics?.tokenUsage || 'unavailable'}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>No saved executions for this agent.</Empty>
            )}
            <Pagination pagination={pagination} change={(n) => set({ page: n })} />
          </>
        )}
      </Load>
    </>
  );
}
export function ExecutionDetail() {
  const { agentId, executionId } = useParams();
  const resource = useResource([agentId, executionId], () => executions.get(agentId, executionId));
  return (
    <Load resource={resource}>
      {(record) => (
        <>
          <Header title="Execution inspector" description={record._id}>
            <LinkButton to={'/agents/' + agentId + '/executions'}>
              <Activity />
              History
            </LinkButton>
          </Header>
          <section className="panel">
            <div className="row-between">
              <h2>Original input</h2>
              <Badge value={record.status} />
            </div>
            <p className="response">{record.input}</p>
            <div className="meta">
              Source {record.source} · {date(record.createdAt)} · Prompt{' '}
              <Link to={'/agents/' + agentId}>{record.promptVersionId}</Link>
            </div>
            <Json title="Configuration snapshot" value={record.configSnapshot} />
          </section>
          <Evidence record={record} />
        </>
      )}
    </Load>
  );
}
