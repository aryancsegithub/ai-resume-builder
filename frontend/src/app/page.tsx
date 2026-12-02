'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Home,
  LogOut,
  Search,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import AtsChecker from '@/components/AtsChecker';
import BulkDashboard from '@/components/BulkDashboard';
import LandingSection from '@/components/LandingSection';
import RagSearch from '@/components/RagSearch';
import ResumeBuilder from '@/components/ResumeBuilder';
import { apiFetch, getToken, setToken } from '@/lib/api';

type Tab = 'home' | 'builder' | 'ats' | 'bulk' | 'rag';

interface UserInfo {
  id: string;
  email: string;
  name: string;
  role: string;
}

export default function Page() {
  const [tab, setTab] = useState<Tab>('home');
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [connecting, setConnecting] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const initAuth = async () => {
      setConnecting(true);
      setAuthError(null);
      try {
        const existing = getToken();
        if (existing) {
          const me = await apiFetch<{ user: UserInfo }>('/auth/me');
          setUser(me.user);
          setAuthReady(true);
          setConnecting(false);
          return;
        }
      } catch {
        setToken(null);
      }

      // Auto-initialize demo workspace session (retries to handle Render free-tier cold starts)
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const demo = await apiFetch<{ user: UserInfo; token: string }>('/auth/demo', { method: 'POST' });
          setToken(demo.token);
          setUser(demo.user);
          setAuthError(null);
          break;
        } catch (err: any) {
          setAuthError(err?.message || 'Waking up backend...');
          if (attempt < 4) await new Promise((r) => setTimeout(r, 4000));
        }
      }
      setConnecting(false);
      setAuthReady(true);
    };
    void initAuth();
  }, []);

  const handleDemoReconnect = async () => {
    setConnecting(true);
    setAuthError(null);
    try {
      const demo = await apiFetch<{ user: UserInfo; token: string }>('/auth/demo', { method: 'POST' });
      setToken(demo.token);
      setUser(demo.user);
    } catch (err: any) {
      setAuthError(err?.message || 'Connection failed');
    } finally {
      setConnecting(false);
    }
  };

  const navItems: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Overview', icon: <Home className="h-4 w-4" /> },
    { id: 'builder', label: 'AI Resume Builder', icon: <FileText className="h-4 w-4" /> },
    { id: 'ats', label: 'ATS Checker', icon: <CheckCircle2 className="h-4 w-4" /> },
    { id: 'bulk', label: 'Bulk Upload & Queue', icon: <UploadCloud className="h-4 w-4" /> },
    { id: 'rag', label: 'RAG Search', icon: <Search className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5 cursor-pointer" onClick={() => setTab('home')}>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-900">TalentForge AI</div>
              <div className="text-[11px] text-slate-500">Resume Builder • ATS • Bulk RAG</div>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                  tab === item.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 text-xs">
            {authReady && user ? (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
                <span className="font-semibold text-slate-800">{user.name}</span>
                <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-blue-700">
                  {user.role}
                </span>
                <button
                  onClick={() => {
                    setToken(null);
                    setUser(null);
                  }}
                  title="Sign out"
                  className="text-slate-400 hover:text-slate-700"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={handleDemoReconnect}
                disabled={connecting}
                className="rounded-xl bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {connecting ? 'Connecting...' : 'Connect Workspace'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {authError && !user && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
            Backend status: {authError} (Render free tier may take ~30s to wake up on first visit.)
          </div>
        )}
        {tab === 'home' && <LandingSection onNavigate={(t) => setTab(t)} />}
        {tab === 'builder' && <ResumeBuilder key={`builder-${user?.id || 'anon'}`} />}
        {tab === 'ats' && <AtsChecker key={`ats-${user?.id || 'anon'}`} />}
        {tab === 'bulk' && <BulkDashboard key={`bulk-${user?.id || 'anon'}`} />}
        {tab === 'rag' && <RagSearch key={`rag-${user?.id || 'anon'}`} />}
      </main>
    </div>
  );
}
