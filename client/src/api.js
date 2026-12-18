import { useEffect, useState } from 'react';

export async function api(path, options) {
  const res = await fetch('/api' + path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}

// Loads `path` and reloads when it changes -> { data, error, loading }
export function useApi(path, version = 0) {
  const [state, setState] = useState({ data: null, error: null, loading: path != null });
  useEffect(() => {
    if (path == null) { setState({ data: null, error: null, loading: false }); return; }
    let cancelled = false;
    setState({ data: null, error: null, loading: true });
    api(path)
      .then((data) => { if (!cancelled) setState({ data, error: null, loading: false }); })
      .catch((error) => { if (!cancelled) setState({ data: null, error, loading: false }); });
    return () => { cancelled = true; };
  }, [path, version]);
  return state;
}