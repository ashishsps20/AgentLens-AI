import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Box, ChevronRight, GitBranch, Pencil, Plus, Search } from 'lucide-react';
import { agents, allPages, tools, versions } from '@/lib/api';
import { useAction, useResource } from '@/lib/hooks';
import { Alert, Button, date, Empty, Header, LinkButton, Load, VersionSelect } from '@/components/common';

export function Agents() {
  const rows = useResource('agents', () => allPages(agents.list));
  const [query, setQuery] = useState('');
  return (
    <>
      <Header title="Agents" description="Configure your agents and the tools they can invoke.">
        <LinkButton to="/agents/new" primary>
          <Plus />
          Create agent
        </LinkButton>
      </Header>
      <label className="search">
        <Search size={16} />
        <input
          aria-label="Search agents"
          placeholder="Search agents…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <Load resource={rows}>
        {(items) => {
          const matches = items.filter((a) =>
            (a.name + ' ' + (a.description || '')).toLowerCase().includes(query.toLowerCase())
          );
          return matches.length ? (
            <div className="card-grid">
              {matches.map((agent) => (
                <Link className="entity-card" key={agent._id} to={'/agents/' + agent._id}>
                  <div className="row-between">
                    <span className="tile">
                      <Box />
                    </span>
                    <ChevronRight size={16} />
                  </div>
                  <h2>{agent.name}</h2>
                  <p>{agent.description || 'No description.'}</p>
                  <div className="chips">
                    {agent.allowedTools.length
                      ? agent.allowedTools.map((t) => <code key={t}>{t}</code>)
                      : 'No assigned tools'}
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <Empty>
              {query ? 'No matching agents.' : 'No agents yet. Create one to assign tools and save prompts.'}
            </Empty>
          );
        }}
      </Load>
    </>
  );
}
export function AgentEditor() {
  const { agentId } = useParams();
  const resource = useResource(agentId || 'new', () =>
    Promise.all([tools.list(), agentId ? agents.get(agentId) : null])
  );
  return (
    <Load resource={resource}>
      {([registry, agent]) => <AgentForm key={agentId} registry={registry} agent={agent} />}
    </Load>
  );
}
function AgentForm({ registry, agent }) {
  const [name, setName] = useState(agent?.name || '');
  const [description, describe] = useState(agent?.description || '');
  const [allowedTools, assign] = useState(agent?.allowedTools || []);
  const action = useAction(),
    navigate = useNavigate();
  return (
    <>
      <Header
        title={agent ? 'Edit agent' : 'Create agent'}
        description="Define the agent and its permitted tool set."
      />
      <form
        className="panel form"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = { name, description, allowedTools };
          action.submit(
            () => (agent ? agents.update(agent._id, fields) : agents.create(fields)),
            (saved) => navigate('/agents/' + saved._id)
          );
        }}
      >
        <label>
          Agent name
          <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Description
          <textarea maxLength={2000} value={description} onChange={(e) => describe(e.target.value)} />
        </label>
        <fieldset>
          <legend>Allowed tools</legend>
          {registry.map((t) => (
            <label className="check" key={t.name}>
              <input
                type="checkbox"
                checked={allowedTools.includes(t.name)}
                onChange={(e) =>
                  assign(
                    e.target.checked ? [...allowedTools, t.name] : allowedTools.filter((n) => n !== t.name)
                  )
                }
              />
              <code>{t.name}</code>
              <small>{t.type}</small>
            </label>
          ))}
          {!registry.length && <Empty>No registered tools.</Empty>}
        </fieldset>
        <Alert message={action.error} />
        <Button variant="primary" type="submit" disabled={action.busy}>
          Save agent
        </Button>
      </form>
    </>
  );
}
export function AgentDetail() {
  const { agentId } = useParams();
  const resource = useResource(agentId, () => Promise.all([agents.get(agentId), versions.list(agentId)]));
  return (
    <Load resource={resource}>
      {([agent, history]) => (
        <>
          <Header
            title={agent.name}
            description={agent.description || 'Agent configuration and prompt history.'}
          >
            <LinkButton to={'/agents/' + agentId + '/edit'}>
              <Pencil />
              Edit agent
            </LinkButton>
          </Header>
          <section className="panel">
            <h2>Configuration</h2>
            <p>Allowed tools</p>
            <div className="chips">
              {agent.allowedTools.length
                ? agent.allowedTools.map((t) => <code key={t}>{t}</code>)
                : 'No assigned tools'}
            </div>
            <div className="actions">
              {['playground', 'executions', 'test-cases', 'regressions'].map((section) => (
                <Link key={section} to={'/agents/' + agentId + '/' + section}>
                  {section.replace('-', ' ')} <ChevronRight size={12} />
                </Link>
              ))}
            </div>
          </section>
          <PromptHistory agentId={agentId} history={history} refresh={resource.refresh} />
        </>
      )}
    </Load>
  );
}
function PromptHistory({ agentId, history, refresh }) {
  const [source, choose] = useState('');
  const [prompt, write] = useState('');
  const [note, annotate] = useState('');
  const selected = history.find((v) => v._id === source);
  const action = useAction();
  function start(id) {
    choose(id);
    write(history.find((v) => v._id === id)?.systemPrompt || '');
  }
  return (
    <>
      <section className="panel">
        <h2>
          <GitBranch />
          Prompt versions
        </h2>
        {history.length ? (
          history.map((v) => (
            <details key={v._id}>
              <summary>
                v{v.version} · {v.changeNote || 'No change note'} <small>{date(v.createdAt)}</small>
              </summary>
              <pre>{v.systemPrompt}</pre>
              <Button onClick={() => start(v._id)}>Use as starting point</Button>
            </details>
          ))
        ) : (
          <Empty>No saved prompt versions.</Empty>
        )}
      </section>
      <form
        className="panel form wide"
        onSubmit={(e) => {
          e.preventDefault();
          action.submit(() => versions.create(agentId, { systemPrompt: prompt, changeNote: note }), refresh);
        }}
      >
        <h2>Create prompt version</h2>
        <p>Saved versions are immutable. Each save creates a new numbered version.</p>
        <VersionSelect
          required={false}
          label="Starting version (optional)"
          items={history}
          value={source}
          onChange={start}
        />
        <div className={selected ? 'two' : ''}>
          {selected && (
            <div>
              <strong>Original v{selected.version}</strong>
              <pre>{selected.systemPrompt}</pre>
            </div>
          )}
          <label>
            System prompt
            <textarea
              className="editor"
              rows={9}
              required
              maxLength={30000}
              value={prompt}
              onChange={(e) => write(e.target.value)}
            />
          </label>
        </div>
        <label>
          Change note
          <input maxLength={2000} value={note} onChange={(e) => annotate(e.target.value)} />
        </label>
        <Alert message={action.error} />
        <Button variant="primary" type="submit" disabled={action.busy || !prompt.trim()}>
          Save new version
        </Button>
      </form>
    </>
  );
}
