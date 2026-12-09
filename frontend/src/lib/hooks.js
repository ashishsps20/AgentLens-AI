import { useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

export function useResource(key, load) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({});
  const fetcher = useRef(load);
  fetcher.current = load;
  const stamp = JSON.stringify([key, attempt]);
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => active && fetcher.current())
      .then(
        (data) => {
          if (active) setState({ stamp, data });
        },
        (reason) => {
          if (active) setState({ stamp, error: errorMessage(reason) });
        }
      );
    return () => {
      active = false;
    };
  }, [stamp]);
  return { ...(state.stamp === stamp ? state : { loading: true }), refresh: () => setAttempt((n) => n + 1) };
}

export function useAction() {
  const lock = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function submit(work, success) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await work();
      if (mounted.current) success?.(result);
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return { submit, busy, error };
}
