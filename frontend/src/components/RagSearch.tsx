'use client';

import React, { useState } from 'react';
import { Loader2, Search, Sparkles, UserCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface RagCandidateMatch {
  candidateId: string;
  fullName: string;
  email?: string;
  location?: string;
  totalExperienceYears: number;
  skills: string[];
  relevanceScore: number;
  matchedChunks: Array<{
    chunkId: string;
    section: string;
    pageNumber: number;
    content: string;
    similarity: number;
  }>;
}

interface RagResponse {
  query: string;
  totalChunksSearched: number;
  candidates: RagCandidateMatch[];
  aiSummary?: string;
  cached: boolean;
}

export default function RagSearch() {
  const [query, setQuery] = useState('');
  const [section, setSection] = useState('');
  const [minExp, setMinExp] = useState('0');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RagResponse | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<RagResponse>('/rag/search', {
        method: 'POST',
        body: JSON.stringify({
          query,
          section: section || undefined,
          minExperienceYears: Number(minExp) || 0,
          includeAiSummary: true,
        }),
      });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || 'RAG search failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">RAG Semantic Candidate Search &amp; JD Matching</h2>
          <p className="text-xs text-slate-500">
            Retrieves only relevant resume chunks via vector similarity instead of resending entire resume collections to Gemini.
          </p>
        </div>

        <form onSubmit={handleSearch} className="grid gap-3 sm:grid-cols-4">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Senior TypeScript engineer with PostgreSQL pgvector and AWS..."
            className="sm:col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={section}
            onChange={(e) => setSection(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="">All Sections</option>
            <option value="work_experience">Work Experience</option>
            <option value="technical_skills">Technical Skills</option>
            <option value="projects">Projects</option>
            <option value="education">Education</option>
            <option value="certifications">Certifications</option>
          </select>
          <div className="flex gap-2">
            <input
              type="number"
              min={0}
              value={minExp}
              onChange={(e) => setMinExp(e.target.value)}
              placeholder="Min Yrs"
              className="w-20 rounded-xl border border-slate-300 px-2.5 py-2 text-sm"
              title="Minimum years of experience"
            />
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Search
            </button>
          </div>
        </form>

        {error && <div className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
      </div>

      {result && (
        <div className="space-y-4">
          {result.aiSummary && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-5 text-sm text-indigo-950">
              <div className="mb-1 flex items-center gap-2 font-semibold text-indigo-800">
                <Sparkles className="h-4 w-4" />
                AI Grounded Summary (from {result.totalChunksSearched} retrieved chunks)
                {result.cached && <span className="rounded bg-indigo-200 px-1.5 py-0.5 text-[11px]">Cached</span>}
              </div>
              <p className="whitespace-pre-line text-xs leading-relaxed">{result.aiSummary}</p>
            </div>
          )}

          {result.candidates.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No matching candidates found. Upload resumes in the Bulk Processing tab first.
            </div>
          ) : (
            <div className="grid gap-4">
              {result.candidates.map((c) => (
                <div key={c.candidateId} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <UserCheck className="h-5 w-5 text-blue-600" />
                      <div>
                        <h3 className="font-bold text-slate-900">{c.fullName}</h3>
                        <p className="text-xs text-slate-500">
                          {[c.email, c.location, `${c.totalExperienceYears} yrs exp`].filter(Boolean).join(' • ')}
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                      Relevance: {Math.round(c.relevanceScore * 100)}%
                    </span>
                  </div>

                  {c.skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {c.skills.slice(0, 12).map((s) => (
                        <span key={s} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                          {s}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2">
                    {c.matchedChunks.slice(0, 3).map((mc) => (
                      <div key={mc.chunkId} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
                        <div className="mb-1 flex justify-between font-semibold text-slate-600">
                          <span>
                            Section: {mc.section} (Page {mc.pageNumber})
                          </span>
                          <span>Similarity: {(mc.similarity * 100).toFixed(1)}%</span>
                        </div>
                        <p className="text-slate-700 line-clamp-3">{mc.content}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
