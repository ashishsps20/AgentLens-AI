import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { GitCompareArrows, Plus } from 'lucide-react';
import { allPages, cases, regressions, versions } from '@/lib/api';
import { useAction, useResource } from '@/lib/hooks';
import { useWorkspace } from '@/components/session';
import {
  Alert,
  Badge,
  Button,
  date,
  Dialog,
  Empty,
  Header,
  Json,
  LinkButton,
  Load,
  metric,
  Pagination,
  VersionSelect,
} from '@/components/common';
import { Assessment } from '@/components/evidence';

const outcomes = ['improved', 'regressed', 'unchanged_passed', 'unchanged_failed', 'inconclusive'];
export function Regressions({ agent }) {
  const [params, set] = useSearchParams(),
    page = Number(params.get('page')) || 1;
  const resource = useResource([agent._id, page], () => regressions.list(agent._id, page));
  return (
    <>
      <Header title="Regressions" description="Compare two prompt versions against the same saved cases.">
        <LinkButton primary to={'/agents/' + agent._id + '/regressions/new'}>
          <Plus />
          Create comparison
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
                      <th>Comparison</th>
                      <th>Status</th>
                      <th>Completed pairs</th>
                      <th>Paired difference</th>
                      <th>Started</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((r) => (
                      <tr key={r._id}>
                        <td>
                          <Link to={'/agents/' + agent._id + '/regressions/' + r._id}>{r._id}</Link>
                        </td>
                        <td>
                          <Badge value={r.status} />
                        </td>
                        <td>
                          {r.summary.completedComparisons} / {r.summary.selected}
                        </td>
                        <td>{metric(r.summary.paired.passRateDifference, ' pp')}</td>
                        <td>{date(r.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>No comparisons recorded for this agent.</Empty>
            )}
            <Pagination pagination={pagination} change={(n) => set({ page: n })} />
          </>
        )}
      </Load>
    </>
  );
}
export function NewRegression({ agent }) {
  const resource = useResource(agent._id, () =>
    Promise.all([versions.list(agent._id), allPages((p, l) => cases.list(agent._id, p, l))])
  );
  return (
    <Load resource={resource}>
      {([history, tests]) => <CompareForm agent={agent} history={history} tests={tests} />}
    </Load>
  );
}
function CompareForm({ agent, history, tests }) {
  const { maxCases } = useWorkspace();
  const [baseline, setBaseline] = useState(history[1]?._id || ''),
    [candidate, setCandidate] = useState(history[0]?._id || '');
  const [ids, select] = useState([]),
    [confirm, ask] = useState(false);
  const action = useAction(),
    navigate = useNavigate();
  return (
    <>
      <Header title="Create comparison" description={'Compare immutable prompts for ' + agent.name + '.'} />
      <div className="panel form wide">
        <div className="two">
          <VersionSelect
            label="Baseline version"
            value={baseline}
            onChange={setBaseline}
            exclude={candidate}
            items={history}
          />
          <VersionSelect
            label="Candidate version"
            value={candidate}
            onChange={setCandidate}
            exclude={baseline}
            items={history}
          />
        </div>
        {history.length < 2 && <Link to={'/agents/' + agent._id}>Create two prompt versions</Link>}
        <fieldset>
          <legend>Test cases</legend>
          <p>
            Select up to {maxCases} cases. Each case runs once per version using the same configuration.
            Approved HTTP tools make separate live calls for each version. Upstream data, timing, and fallback use can differ.
          </p>
          {tests.map((t) => (
            <label className="check" key={t._id}>
              <input
                type="checkbox"
                checked={ids.includes(t._id)}
                disabled={!ids.includes(t._id) && ids.length >= maxCases}
                onChange={(e) =>
                  select(e.target.checked ? [...ids, t._id] : ids.filter((id) => id !== t._id))
                }
              />
              {t.name}
            </label>
          ))}
          {!tests.length && <Link to={'/agents/' + agent._id + '/test-cases/new'}>Create a test case</Link>}
        </fieldset>
        <p>
          {ids.length} selected · {ids.length * 2} agent executions
        </p>
        <Button
          variant="primary"
          disabled={!ids.length || !baseline || !candidate || baseline === candidate}
          onClick={() => ask(true)}
        >
          <GitCompareArrows />
          Review comparison
        </Button>
      </div>
      {confirm && (
        <Dialog
          title="Start comparison?"
          close={() => {
            if (!action.busy) ask(false);
          }}
        >
          <p>
            This starts {ids.length * 2} sequential agent executions. Keep this tab open until the server
            returns the report.
          </p>
          <Alert message={action.error} />
          <Button
            variant="primary"
            disabled={action.busy}
            onClick={() =>
              action.submit(
                () =>
                  regressions.create(agent._id, {
                    baselineVersionId: baseline,
                    candidateVersionId: candidate,
                    testCaseIds: ids,
                  }),
                (run) => navigate('/agents/' + agent._id + '/regressions/' + run._id)
              )
            }
          >
            {action.busy ? 'Running comparison…' : 'Start comparison'}
          </Button>
        </Dialog>
      )}
    </>
  );
}
function Side({ side, entry, base }) {
  const id = entry[side + 'ExecutionId'];
  return (
    <td>
      {id ? (
        <>
          <Link to={base + '/executions/' + id}>Inspect execution</Link>
          <Assessment value={entry[side + 'Assessment']} />
        </>
      ) : (
        <span>Execution unavailable</span>
      )}
    </td>
  );
}
export function Report({ run }) {
  const { summary: s } = run,
    base = '/agents/' + run.agentId;
  return (
    <>
      <Header title="Regression report" description={run._id}>
        <Badge value={run.status} />
        <LinkButton to={base + '/regressions'}>History</LinkButton>
      </Header>
      <Alert message={run.error && run.error.code + ' · ' + run.error.message} />
      <section className="panel">
        <h2>Paired comparison</h2>
        <p>
          {s.completedComparisons} of {s.selected} comparisons finished · {s.paired.evaluable} evaluable pairs
          · {s.paired.excluded} excluded pairs
        </p>
        <dl className="facts">
          <div>
            <dt>Baseline pass rate</dt>
            <dd>{metric(s.paired.baselinePassRate, '%')}</dd>
          </div>
          <div>
            <dt>Candidate pass rate</dt>
            <dd>{metric(s.paired.candidatePassRate, '%')}</dd>
          </div>
          <div>
            <dt>Candidate minus baseline</dt>
            <dd>{metric(s.paired.passRateDifference, ' pp')}</dd>
          </div>
        </dl>
        <div className="chips">
          {outcomes.map((key) => (
            <span key={key}>
              <Badge value={key} /> {s[key]}
            </span>
          ))}
        </div>
      </section>
      <div className="two">
        {['baseline', 'candidate'].map((side) => (
          <section className="panel" key={side}>
            <h2 className="capitalize">{side} version</h2>
            <code>{run[side + 'VersionId']}</code>
            <p>
              {metric(s[side].passRate, '%')} independent pass rate · {s[side].evaluable} evaluable ·{' '}
              {s[side].excluded} excluded
            </p>
            <Json title="Measured execution metrics" value={s.metrics[side]} />
          </section>
        ))}
      </div>
      <section className="panel">
        <h2>Test comparisons</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Saved test case</th>
                <th>Baseline</th>
                <th>Candidate</th>
              </tr>
            </thead>
            <tbody>
              {run.cases.map((entry) => (
                <tr key={entry.testCaseId}>
                  <td>
                    <h3>{entry.testSnapshot?.name || entry.testCaseId}</h3>
                    <Badge value={entry.outcome} />
                    <Json title="Saved assertions and input" value={entry.testSnapshot} />
                  </td>
                  <Side side="baseline" entry={entry} base={base} />
                  <Side side="candidate" entry={entry} base={base} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Json title="Shared configuration snapshot" value={run.configSnapshot} />
      </section>
    </>
  );
}
export function RegressionDetail() {
  const { agentId, regressionId } = useParams();
  const resource = useResource([agentId, regressionId], () => regressions.get(agentId, regressionId));
  return <Load resource={resource}>{(run) => <Report run={run} />}</Load>;
}
