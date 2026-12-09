import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity,
  ArrowUpRight,
  Box,
  FlaskConical,
  GitCompareArrows,
  Play,
  Plus,
  Terminal,
  Wrench,
} from 'lucide-react';
import { workspace } from '@/lib/api';
import { useResource } from '@/lib/hooks';
import { Badge, date, Empty, Header, LinkButton, Load, metric } from '@/components/common';

function Recent({ records, section }) {
  if (!records.length) return <Empty>No saved {section} yet.</Empty>;
  return (
    <div className="recent">
      {records.map((r) => (
        <div key={r._id}>
          <span className="recent-icon">
            {section === 'executions' ? <Terminal size={17} /> : <GitCompareArrows size={17} />}
          </span>
          <div>
            {r.agentId ? (
              <Link to={'/agents/' + r.agentId._id + '/' + section + '/' + r._id}>
                {r.agentId.name} <ArrowUpRight size={12} />
              </Link>
            ) : (
              'Unknown agent'
            )}
            <small>
              {r.source && r.source + ' · '}
              {date(r.createdAt)}
            </small>
          </div>
          <Badge value={r.status} />
        </div>
      ))}
    </div>
  );
}
export default function Overview() {
  const resource = useResource('workspace-overview', workspace.overview);
  return (
    <>
      <Header
        title="Workspace overview"
        description="Agent activity, execution health, and evaluation results across your workspace."
      >
        <LinkButton primary to="/playground">
          <Play />
          Open playground
        </LinkButton>
      </Header>
      <Load resource={resource}>
        {(data) => {
          const evaluable = data.passedAssessments + data.failedAssessments;
          const rate = evaluable ? Math.round((1000 * data.passedAssessments) / evaluable) / 10 : null;
          return (
            <>
              <div className="stat-grid">
                {[
                  [Box, 'Configured agents', data.agents, 'Workspace total'],
                  [Wrench, 'Registered tools', data.tools, 'Built-in and custom'],
                  [
                    Activity,
                    'Executions',
                    data.executions,
                    data.succeeded + ' succeeded · ' + data.failed + ' failed',
                  ],
                  [
                    FlaskConical,
                    'Evaluation pass rate',
                    metric(rate, '%'),
                    evaluable + ' evaluable executions',
                  ],
                ].map(([Icon, label, value, detail]) => (
                  <section className="stat" key={label}>
                    <div>
                      <span>{label}</span>
                      <Icon size={17} />
                    </div>
                    <strong>{value}</strong>
                    <small>{detail}</small>
                  </section>
                ))}
              </div>
              <div className="dashboard-grid">
                <section className="panel">
                  <div className="row-between">
                    <h2>
                      <Activity />
                      Execution activity
                    </h2>
                    <small>Last 7 days · UTC</small>
                  </div>
                  {data.activity.some((d) => d.runs > 0) ? (
                    <div
                      className="chart"
                      role="img"
                      aria-label={data.activity.map((d) => d.day + ' ' + d.runs + ' runs').join(', ')}
                    >
                      <ResponsiveContainer width="100%" height={205}>
                        <AreaChart data={data.activity} margin={{ top: 15, right: 10, left: -24, bottom: 0 }}>
                          <CartesianGrid stroke="#30313b" vertical={false} />
                          <XAxis
                            dataKey="day"
                            tickFormatter={(v) => v.slice(5)}
                            stroke="#9998aa"
                            fontSize={11}
                          />
                          <YAxis allowDecimals={false} stroke="#9998aa" fontSize={11} />
                          <Tooltip contentStyle={{ background: '#20202b', borderColor: '#484556' }} />
                          <Area
                            type="linear"
                            dataKey="runs"
                            stroke="#a299ff"
                            fill="#8378df"
                            fillOpacity={0.2}
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <Empty>No executions during these seven days.</Empty>
                  )}
                </section>
                <section className="panel">
                  <h2>Quick actions</h2>
                  <div className="quick">
                    {[
                      [Box, 'Create agent', '/agents/new'],
                      [Wrench, 'Register tool', '/tools/new'],
                      [Play, 'Run agent', '/playground'],
                      [GitCompareArrows, 'Compare versions', '/regressions/new'],
                    ].map(([Icon, label, to]) => (
                      <Link key={to} to={to}>
                        <Icon size={16} />
                        {label}
                        <ArrowUpRight size={15} />
                      </Link>
                    ))}
                  </div>
                </section>
                <section className="panel">
                  <h2>Recent executions</h2>
                  <Recent records={data.recentExecutions} section="executions" />
                </section>
                <section className="panel">
                  <h2>Recent regressions</h2>
                  <Recent records={data.recentRegressions} section="regressions" />
                </section>
              </div>
              {!data.agents && (
                <LinkButton to="/agents/new">
                  <Plus />
                  Create your first agent
                </LinkButton>
              )}
            </>
          );
        }}
      </Load>
    </>
  );
}
