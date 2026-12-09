import { useState } from 'react';
import { Activity } from 'lucide-react';
import { Route, Routes } from 'react-router-dom';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

function SetupPage() {
  const [status, setStatus] = useState('Ready to check.');
  const [checking, setChecking] = useState(false);

  async function checkApi() {
    setChecking(true);
    setStatus('Checking API…');
    try {
      const { data } = await api.get('/api/health');
      setStatus(data?.status === 'ok' ? 'API is healthy.' : 'Unexpected API response.');
    } catch {
      setStatus('API is unreachable.');
    } finally {
      setChecking(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <h1 className="text-4xl font-semibold tracking-tight">AgentLens AI</h1>
      <p className="mt-3 text-muted-foreground">Check the connection to the AgentLens API.</p>
      <button
        className={cn(
          'mt-6 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-primary-foreground',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
        )}
        type="button"
        disabled={checking}
        onClick={checkApi}
      >
        <Activity size={16} aria-hidden="true" />
        Check API
      </button>
      <p className="mt-3 text-sm text-muted-foreground" role="status">{status}</p>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<SetupPage />} />
      <Route path="*" element={<main className="p-6">Page not found.</main>} />
    </Routes>
  );
}
