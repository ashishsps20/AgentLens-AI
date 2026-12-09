import {
  Activity,
  Braces,
  Check,
  CircleAlert,
  CornerDownLeft,
  GitPullRequest,
  Play,
  Send,
  ShieldX,
} from 'lucide-react';
import { Alert, Badge, date, Empty, Json, metric, pretty } from './common';

const events = {
  model_request: ['Model request', Send],
  model_response: ['Model response', CornerDownLeft],
  tool_call: ['Tool attempted', GitPullRequest],
  tool_rejected: ['Tool rejected', ShieldX],
  tool_started: ['Handler invoked', Play],
  tool_result: ['Tool succeeded', Check],
  tool_error: ['Tool error', CircleAlert],
  tool_fallback: ['Configured fallback selected', CornerDownLeft],
  error: ['Execution error', CircleAlert],
};
export function Trace({ record }) {
  const summary = record.traceSummary;
  return (
    <section className="panel">
      <h2>
        <Activity />
        Execution trace
      </h2>
      {!summary ? (
        <p>Trace completeness unavailable.</p>
      ) : (
        !summary.complete && (
          <Alert
            message={
              'Incomplete trace · ' +
              summary.omittedEvents +
              ' omitted events · ' +
              summary.omittedPayloads +
              ' omitted payloads.'
            }
          />
        )
      )}
      <div className="timeline">
        {record.trace?.map((event, i) => {
          const [label, Icon] = events[event.type] || [event.type, Braces];
          const duration = event.type === 'model_response' ? event.data?.metrics?.latencyMs : event.data?.latencyMs;
          const http = event.data?.toolType === 'http';
          const timeout = event.data?.error?.code === 'TOOL_TIMEOUT';
          let eventLabel = label;
          if (http && event.type === 'tool_result') eventLabel = 'HTTP response received';
          if (http && event.type === 'tool_error') eventLabel = timeout ? 'HTTP request timed out' : 'HTTP tool failed';
          return (
            <details key={i}>
              <summary>
                <span className={'event-icon ' + event.type}>
                  <Icon size={15} />
                </span>
                <span>
                  <strong>{eventLabel}</strong> <code>{event.toolName}</code>
                  {Number.isFinite(duration) && (
                    <small>{timeout ? 'Waited ' : ''}{metric(Math.round(duration), ' ms')}</small>
                  )}
                  {Number.isFinite(event.data?.resultBytes) && (
                    <small>{metric(event.data.resultBytes, ' bytes of JSON')}</small>
                  )}
                  <small>{date(event.at)}</small>
                  {event.toolCallId && <small className="mono">Call {event.toolCallId}</small>}
                </span>
              </summary>
              <pre>{pretty(event.data) ?? 'No payload recorded.'}</pre>
            </details>
          );
        })}
      </div>
      {!record.trace?.length && <Empty>No trace events recorded.</Empty>}
    </section>
  );
}
export function Metrics({ value = {} }) {
  return (
    <section className="panel">
      <h2>Execution metrics</h2>
      <dl className="facts">
        {[
          ['Latency', metric(value.latencyMs, ' ms')],
          ['Model requests', metric(value.modelRequests)],
          ['Attempted tools', metric(value.attemptedToolCalls)],
          ['Handlers invoked', metric(value.executedTools)],
          ['Successful tools', metric(value.successfulTools)],
          ['Rejected tools', metric(value.rejectedTools)],
          ['Input tokens', metric(value.inputTokens)],
          ['Output tokens', metric(value.outputTokens)],
          ['Total tokens', metric(value.totalTokens)],
          ['Token coverage', value.tokenUsage || 'unavailable'],
        ].map(([label, val]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{val}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
export function Assessment({ value, snapshot }) {
  if (!value) return <Empty>No saved assessment.</Empty>;
  return (
    <div className="assessment">
      <div className="row-between">
        <h3>Assessment</h3>
        <Badge value={value.status} />
      </div>
      {value.summary && (
        <p>
          {value.summary.passed} passed · {value.summary.failed} failed · {value.summary.unevaluated}{' '}
          unevaluated
        </p>
      )}
      {value.details?.map((item, i) => {
        const assertion = snapshot?.assertions?.[item.assertionIndex];
        return (
          <details key={i}>
            <summary>
              <Badge value={item.state} />{' '}
              {item.assertionIndex != null ? '#' + (item.assertionIndex + 1) : 'Operational error'}{' '}
              {assertion?.type || item.type} <code>{assertion?.toolName || item.toolName}</code>
            </summary>
            <p>{item.message}</p>
            {item.toolCallId && <code>Call {item.toolCallId}</code>}
            <div className="two">
              <div>
                <small>Expected</small>
                <pre>{item.expectedOmitted ? 'Omitted' : (pretty(item.expected) ?? 'Unavailable')}</pre>
              </div>
              <div>
                <small>Observed</small>
                <pre>
                  {item.observedOmitted
                    ? 'Omitted'
                    : item.observedMissing
                      ? 'Missing'
                      : (pretty(item.observed) ?? 'Unavailable')}
                </pre>
              </div>
            </div>
          </details>
        );
      })}
      {snapshot && <Json title="Saved test snapshot" value={snapshot} />}
    </div>
  );
}
