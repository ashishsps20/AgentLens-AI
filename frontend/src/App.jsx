import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { session, workspace } from '@/lib/api';
import { useResource } from '@/lib/hooks';
import { Access, Home, WorkspaceContext } from '@/components/session';
import { Scope, Shell } from '@/components/shell';
import { Header, LinkButton, Load } from '@/components/common';
import { AgentDetail, AgentEditor, Agents } from '@/features/agents';
import { CreateTool, Tools } from '@/features/tools';
import { ExecutionDetail, ExecutionList, Playground } from '@/features/executions';
import { TestCases, TestEditor } from '@/features/tests';
import { NewRegression, RegressionDetail, Regressions } from '@/features/regressions';

const Overview = lazy(() => import('@/features/overview'));
const scoped = [
  ['playground', 'Playground', Playground],
  ['executions', 'Execution history', ExecutionList],
  ['test-cases', 'Test cases', TestCases],
  ['regressions', 'Regressions', Regressions],
  ['regressions/new', 'Create comparison', NewRegression],
];
function Pages({ user, signOut }) {
  const { pathname } = useLocation();
  return (
    <Shell user={user} signOut={signOut}>
      <Suspense fallback={<p role="status">Loading overview…</p>}>
        <Routes key={pathname}>
          <Route path="/overview" element={<Overview />} />
          <Route path="/agents" element={<Agents />} />
          <Route path="/agents/new" element={<AgentEditor />} />
          <Route path="/agents/:agentId" element={<AgentDetail />} />
          <Route path="/agents/:agentId/edit" element={<AgentEditor />} />
          <Route path="/tools" element={<Tools />} />
          <Route path="/tools/new" element={<CreateTool />} />
          {scoped.flatMap(([section, title, Page]) =>
            ['/', '/agents/:agentId/'].map((prefix) => (
              <Route
                key={prefix + section}
                path={prefix + section}
                element={
                  <Scope section={section} title={title}>
                    {(agent) => <Page agent={agent} />}
                  </Scope>
                }
              />
            ))
          )}
          <Route path="/agents/:agentId/executions/:executionId" element={<ExecutionDetail />} />
          <Route path="/agents/:agentId/test-cases/new" element={<TestEditor />} />
          <Route path="/agents/:agentId/test-cases/:testId/edit" element={<TestEditor />} />
          <Route path="/agents/:agentId/regressions/:regressionId" element={<RegressionDetail />} />
          <Route
            path="*"
            element={
              <>
                <Header title="Page not found" />
                <LinkButton to="/overview">Return to overview</LinkButton>
              </>
            }
          />
        </Routes>
      </Suspense>
    </Shell>
  );
}
function ActiveSession({ user, signOut }) {
  const resource = useResource('workspace-settings', workspace.access);
  return (
    <Load resource={resource}>
      {settings => (
        <WorkspaceContext.Provider value={settings}>
          <Pages user={user} signOut={signOut} />
        </WorkspaceContext.Provider>
      )}
    </Load>
  );
}

function Workspace() {
  const [user, setUser] = useState(null);
  const [signedOut, setSignedOut] = useState(false);
  const bootstrap = useResource('account', async () => {
    try {
      return await session.me();
    } catch (error) {
      if (error.response?.status === 401) return null;
      throw error;
    }
  });
  const location = useLocation();
  const navigate = useNavigate();
  const authPage = ['/login', '/signup'].includes(location.pathname);

  useEffect(() => {
    const end = () => { setUser(null); setSignedOut(true); };
    window.addEventListener('agentlens-session-ended', end);
    return () => window.removeEventListener('agentlens-session-ended', end);
  }, []);

  const account = user || (!signedOut && bootstrap.data);
  if (account) {
    if (authPage) {
      const destination = location.state?.from;
      const safePath = destination?.startsWith('/') && !destination.startsWith('//') ? destination : '/overview';
      return <Navigate to={safePath} replace />;
    }
    return <ActiveSession key={account.id} user={account} signOut={async () => {
      await session.logout();
      setUser(null);
      setSignedOut(true);
      navigate('/login', { replace: true });
    }} />;
  }

  if (!signedOut && (bootstrap.loading || bootstrap.error) && !authPage) {
    return <main className="panel"><Header title="Workspace access" /><Load resource={bootstrap} />
      <LinkButton to="/login">Go to sign in</LinkButton></main>;
  }
  if (!authPage) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Access key={location.pathname} signup={location.pathname === '/signup'} enter={setUser} />;
}

export default function App() {
  const { pathname } = useLocation();
  return pathname === '/' ? <Home /> : <Workspace />;
}
