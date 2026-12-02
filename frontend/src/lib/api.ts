function resolveApiBase(): string {
  const envUrl = (process.env.NEXT_PUBLIC_API_URL || '').trim().replace(/\/$/, '');
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost') {
    if (!envUrl || envUrl.includes('localhost')) {
      return 'https://ai-resume-builder-rxn2.onrender.com/api';
    }
    return envUrl.endsWith('/api') ? envUrl : `${envUrl}/api`;
  }
  return envUrl ? (envUrl.endsWith('/api') ? envUrl : `${envUrl}/api`) : 'http://localhost:4000/api';
}

export const API_BASE = resolveApiBase();

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('tf_token');
}

export function setToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem('tf_token', token);
  else localStorage.removeItem('tf_token');
}

export async function apiFetch<T = any>(path: string, init: RequestInit = {}, retryAuth = true): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (res.status === 401 && retryAuth && path !== '/auth/demo' && path !== '/auth/login') {
    setToken(null);
    try {
      const demoRes = await fetch(`${API_BASE}/auth/demo`, { method: 'POST' });
      if (demoRes.ok) {
        const demoData = await demoRes.json();
        if (demoData?.token) {
          setToken(demoData.token);
          return apiFetch<T>(path, init, false);
        }
      }
    } catch {
      // fall through to normal error handling
    }
  }

  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      errMsg = data.error || errMsg;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }

  return res.json() as Promise<T>;
}

export async function downloadBlob(path: string, body: unknown, filename: string): Promise<void> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
