import { createContext, useContext, useState } from 'react';
import {
  Aperture,
  ArrowRight,
  Braces,
  Eye,
  EyeOff,
  Fingerprint,
  GitCompareArrows,
  KeyRound,
  Layers3,
  Radio,
  ScanLine,
  Terminal,
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { api, session } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { Alert, Button, LinkButton } from './common';

export const WorkspaceContext = createContext(null);
export const useWorkspace = () => useContext(WorkspaceContext);
export function Brand() {
  return (
    <span className="brand">
      <span className="brand-icon">
        <Aperture size={26} />
      </span>
      AgentLens <b>AI</b>
    </span>
  );
}
function TraceDiagram() {
  return (
    <div
      className="diagram"
      role="img"
      aria-label="Workflow diagram showing an agent runtime between a prompt version and execution evidence"
    >
      <div className="diagram-caption">
        <ScanLine size={15} /> Runtime schematic
      </div>
      <div className="planes" aria-hidden="true">
        <div className="plane lower" />
        <div className="plane middle" />
        <div className="plane upper">
          <Aperture size={72} strokeWidth={1.1} />
        </div>
      </div>
      <div className="diagram-label d-one">
        <i />
        Prompt version
      </div>
      <div className="diagram-label d-two">
        <i />
        Agent runtime
      </div>
      <div className="diagram-label d-three">
        <i />
        Execution trace
      </div>
    </div>
  );
}

export function Home() {
  return (
    <main className="access">
      <header className="access-bar">
        <Brand />
        <LinkButton to="/login">Sign in</LinkButton>
      </header>
      <div className="access-layout">
        <section className="home-copy">
          <h1>Build and test <span>AI agents.</span></h1>
          <p>Connect your APIs as tools, inspect what your agents call, and compare prompt versions with repeatable tests.</p>
          <LinkButton primary to="/signup">Create an account <ArrowRight size={16} /></LinkButton>
        </section>
        <TraceDiagram />
      </div>
    </main>
  );
}

export function Access({ enter, signup }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { state } = useLocation();
  const [visible, setVisible] = useState(false);
  const [health, setHealth] = useState('');
  const auth = useAction();
  const ping = useAction();
  return (
    <main className="access">
      <header className="access-bar">
        <Link to="/" className="brand-link" aria-label="AgentLens AI home"><Brand /></Link>
        <span className="workspace-label">
          <Layers3 size={15} /> Developer workspace
        </span>
      </header>
      <div className="access-layout">
        <section className="access-intro">
          <div className="eyebrow">
            <span className="line" /> Agent engineering
          </div>
          <h1>
            Execution
            <br />
            <span>workbench.</span>
          </h1>
          <p>Build agents, inspect tool calls, and compare prompt versions against repeatable tests.</p>
          <TraceDiagram />
          <div className="diagram-foot">
            <span>
              <Braces /> Configure
            </span>
            <span>
              <Radio /> Observe
            </span>
            <span>
              <GitCompareArrows /> Evaluate
            </span>
          </div>
        </section>
        <section className="access-form">
          <div className="access-symbol">
            <Fingerprint size={30} />
          </div>
          <div className="eyebrow">Workspace access</div>
          <h2>{signup ? 'Create account' : 'Sign in'}</h2>
          <p>{signup ? 'Create your AgentLens workspace.' : 'Open your AgentLens workspace.'}</p>
          <form onSubmit={event => {
            event.preventDefault();
            const fields = { email: email.trim(), password };
            auth.submit(() => signup ? session.signup({ ...fields, name }) : session.login(fields), enter);
          }}>
            {signup && <label>Name<input autoComplete="name" required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>}
            <label>Email<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label htmlFor="password">Password</label>
            <div className="token-input">
              <KeyRound size={17} />
              <input id="password" type={visible ? 'text' : 'password'} required minLength={signup ? 8 : 1} maxLength={128}
                autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)}
                placeholder={signup ? 'At least 8 characters' : 'Enter your password'} />
              <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            <Alert message={auth.error} />
            <Button type="submit" variant="primary" disabled={auth.busy}>
              {auth.busy ? 'Please wait?' : signup ? 'Sign up' : 'Sign in'} <ArrowRight size={16} />
            </Button>
          </form>
          <p className="access-note">{signup ? 'Already have an account?' : 'New to AgentLens?'}{' '}
            <Link to={signup ? '/login' : '/signup'} state={state}>{signup ? 'Sign in' : 'Create an account'}</Link>
          </p>
          <div className="health">
            <Terminal size={16} />
            <Button
              disabled={ping.busy}
              onClick={() =>
                ping.submit(async () => {
                  setHealth('');
                  const { data } = await api.get('/api/health');
                  return data.status === 'ok' ? 'API is healthy.' : 'Unexpected API response.';
                }, setHealth)
              }
            >
              Check API
            </Button>
            <span role="status">{ping.busy ? 'Checking…' : health}</span>
          </div>
          <Alert message={ping.error} />
        </section>
      </div>
      <footer className="access-footer">
        <span>AgentLens AI</span>
        <span>Agent engineering workspace</span>
      </footer>
    </main>
  );
}
