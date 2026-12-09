import { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  Blocks,
  BookOpen,
  Box,
  ChevronRight,
  FlaskConical,
  GitCompareArrows,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Terminal,
  CircleUserRound,
  Wrench,
  X,
} from 'lucide-react';
import { agents, allPages } from '@/lib/api';
import { useAction, useResource } from '@/lib/hooks';
import { Brand } from './session';
import { Alert, Button, Dialog, Empty, LinkButton, Load } from './common';

const navigation = [
  [
    'Workspace',
    [
      ['Overview', '/overview', LayoutDashboard],
      ['Agents', '/agents', Box],
      ['Tools', '/tools', Wrench],
    ],
  ],
  [
    'Development',
    [
      ['Playground', '/playground', Terminal],
      ['Executions', '/executions', Activity],
    ],
  ],
  [
    'Evaluation',
    [
      ['Test cases', '/test-cases', FlaskConical],
      ['Regressions', '/regressions', GitCompareArrows],
    ],
  ],
];
export const steps = [
  'Register a mock tool with a simulated JSON response.',
  'Create an agent and assign the tool.',
  'Save the first system prompt version.',
  'Run the agent in the playground.',
  'Inspect its saved trace and correlated tool calls.',
  'Create a test case with behavioral assertions.',
  'Run the test against a saved prompt version.',
  'Create a revised version from the original prompt.',
  'Compare both prompt versions using the same cases.',
];
export function Shell({ children, user, signOut }) {
  const logout = useAction();
  const [collapsed, collapse] = useState(false);
  const [mobile, openMobile] = useState(false);
  const [guide, openGuide] = useState(false);
  const { pathname } = useLocation();
  const segments = pathname.split('/').filter(Boolean);
  const scoped = segments[0] === 'agents' && segments[1] && segments[1] !== 'new';
  const section = (scoped ? segments[2] : segments[0]) || (scoped ? 'agents' : '');
  const page =
    navigation.flatMap(([, items]) => items).find(([, url]) => url === '/' + section)?.[0] || 'Workspace';
  const href = (url) =>
    scoped && ['/playground', '/executions', '/test-cases', '/regressions'].includes(url)
      ? '/agents/' + segments[1] + url
      : url;
  return (
    <div className={'app-shell' + (collapsed ? ' compact' : '') + (mobile ? ' mobile-open' : '')}>
      {mobile && (
        <button className="backdrop" aria-label="Close navigation" onClick={() => openMobile(false)} />
      )}
      <aside className="sidebar">
        <Link
          to="/overview"
          className="brand-link"
          aria-label="AgentLens AI overview"
          onClick={() => openMobile(false)}
        >
          <Brand />
        </Link>
        <div className="side-workspace">
          <span className="work-icon">
            <Blocks />
          </span>
          <div>
            <strong>Agent workspace</strong>
            <small>Personal workspace</small>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {navigation.map(([name, items]) => (
            <div className="nav-group" key={name}>
              <p>{name}</p>
              {items.map(([label, url, Icon]) => (
                <NavLink
                  key={url}
                  to={href(url)}
                  end
                  title={label}
                  onClick={() => openMobile(false)}
                  className={'nav-item ' + (page === label ? 'selected' : '')}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-bottom">
          <Button
            title="Workflow guide"
            onClick={() => {
              openGuide(true);
              openMobile(false);
            }}
          >
            <BookOpen />
            <span>Workflow guide</span>
          </Button>
        </div>
      </aside>
      <div className="app-body">
        <header className="topbar">
          <Button className="desktop-toggle" aria-label="Toggle sidebar" onClick={() => collapse(!collapsed)}>
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
          <Button
            className="mobile-toggle"
            aria-label="Toggle navigation"
            onClick={() => openMobile(!mobile)}
          >
            {mobile ? <X /> : <Menu />}
          </Button>
          <Link to="/overview">Workspace</Link>
          <ChevronRight size={14} />
          <strong>{page}</strong>
          <details className="profile">
            <summary aria-label="Profile"><CircleUserRound size={20} /></summary>
            <div className="profile-menu">
              <strong>{user.name}</strong>
              <small>{user.email}</small>
              <Alert message={logout.error} />
              <Button disabled={logout.busy} onClick={() => logout.submit(signOut)}>
                <LogOut /> {logout.busy ? 'Signing out?' : 'Log out'}
              </Button>
            </div>
          </details>
        </header>
        <main id="content">{children}</main>
      </div>
      {guide && (
        <Dialog title="Workspace workflow" close={() => openGuide(false)}>
          <ol className="guide">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <LinkButton to="/tools/new" onClick={() => openGuide(false)}>
            Register a tool <ChevronRight />
          </LinkButton>
        </Dialog>
      )}
    </div>
  );
}
export function Scope({ section, title, children }) {
  const { agentId } = useParams();
  const navigate = useNavigate();
  const list = useResource('agent-picker', () => allPages(agents.list));
  return (
    <Load resource={list}>
      {(items) => {
        const agent = items.find((item) => item._id === agentId) || (!agentId ? items[0] : undefined);
        return (
          <>
            <div className="context-bar">
              <Box size={16} />
              <label>
                Agent context{' '}
                <select
                  aria-label="Agent"
                  value={agent?._id || ''}
                  onChange={(e) => navigate('/agents/' + e.target.value + '/' + section)}
                >
                  {!agent && <option value="">Select an agent</option>}
                  {items.map((item) => (
                    <option key={item._id} value={item._id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {agent ? (
              <div key={agent._id}>{children(agent)}</div>
            ) : (
              <>
                <h1>{title}</h1>
                <Empty>
                  {agentId ? 'Agent not found in this workspace.' : 'Create an agent to get started.'}
                </Empty>
                <LinkButton to="/agents/new">Create agent</LinkButton>
              </>
            )}
          </>
        );
      }}
    </Load>
  );
}
