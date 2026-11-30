'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, Loader2, Sparkles, XCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface ATSResult {
  isEstimate: true;
  disclaimer: string;
  estimatedScore: number;
  keywordMatchPercentage: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  strengths: string[];
  weaknesses: string[];
  recommendations: string[];
  sectionAnalysis: Array<{
    section: string;
    score: number;
    status: 'strong' | 'needs_improvement' | 'missing';
    feedback: string;
  }>;
  parsingIssues: string[];
  readabilityScore: number;
  cached?: boolean;
}

export default function AtsChecker() {
  const [resumeText, setResumeText] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ATSResult | null>(null);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const form = new FormData();
      form.append('jobDescription', jobDescription);
      if (file) {
        form.append('resumeFile', file);
      } else {
        form.append('resumeText', resumeText);
      }
      const res = await apiFetch<{ analysis: ATSResult }>('/ats/analyze', {
        method: 'POST',
        body: form,
      });
      setResult(res.analysis);
    } catch (err: any) {
      setError(err?.message || 'ATS analysis failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">ATS Resume Checker &amp; Compatibility Analyzer</h2>
        <p className="mt-1 text-sm text-slate-600">
          Upload a resume (PDF, DOCX, TXT) or paste resume text alongside a target job description.
        </p>

        <form onSubmit={handleAnalyze} className="mt-6 grid gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-800">1. Resume File or Text</label>
            <div className="flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                <FileUp className="h-4 w-4" />
                {file ? file.name : 'Upload PDF / DOCX / TXT'}
                <input
                  type="file"
                  accept=".pdf,.docx,.txt"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </label>
              {file && (
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="text-xs text-rose-600 hover:underline"
                >
                  Clear file
                </button>
              )}
            </div>
            <textarea
              rows={10}
              value={resumeText}
              onChange={(e) => setResumeText(e.target.value)}
              placeholder="Or paste your full resume text here..."
              className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-800">2. Target Job Description</label>
            <textarea
              rows={12}
              required
              value={jobDescription}
              onChange={(e) => setJobDescription(e.target.value)}
              placeholder="Paste the job description, required skills, and responsibilities..."
              className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2 flex items-center justify-between gap-4">
            <p className="text-xs text-slate-500">
              Note: ATS scores are estimates, not guaranteed outcomes from any employer&apos;s ATS.
            </p>
            <button
              type="submit"
              disabled={loading || !jobDescription.trim() || (!file && !resumeText.trim())}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white shadow hover:bg-blue-500 disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Analyze ATS Compatibility
            </button>
          </div>
        </form>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>
        )}
      </div>

      {result && (
        <div className="space-y-6">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
            <div>
              <strong>Estimate Disclaimer:</strong> {result.disclaimer}
              {result.cached && <span className="ml-2 rounded bg-amber-200 px-1.5 py-0.5 font-medium">Cached</span>}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500">Estimated ATS Score</div>
              <div className="mt-1 text-3xl font-bold text-blue-600">{result.estimatedScore}/100</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500">Keyword Match</div>
              <div className="mt-1 text-3xl font-bold text-indigo-600">{result.keywordMatchPercentage}%</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500">Readability Score</div>
              <div className="mt-1 text-3xl font-bold text-emerald-600">{result.readabilityScore}/100</div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
              <h3 className="font-semibold text-slate-900">Matched Keywords ({result.matchedKeywords.length})</h3>
              <div className="flex flex-wrap gap-1.5">
                {result.matchedKeywords.map((kw) => (
                  <span key={kw} className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                    {kw}
                  </span>
                ))}
              </div>
              <h3 className="pt-2 font-semibold text-slate-900">Missing Keywords ({result.missingKeywords.length})</h3>
              <div className="flex flex-wrap gap-1.5">
                {result.missingKeywords.map((kw) => (
                  <span key={kw} className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700">
                    {kw}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
              <h3 className="font-semibold text-slate-900">Section-Wise Breakdown</h3>
              <div className="space-y-3">
                {result.sectionAnalysis.map((sec) => (
                  <div key={sec.section} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-800">{sec.section}</span>
                      <span className="text-xs font-bold text-slate-700">{sec.score}/100</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{sec.feedback}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="font-semibold text-slate-900 mb-3">Strengths</h3>
              <ul className="space-y-2 text-sm text-slate-700">
                {result.strengths.map((s, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="font-semibold text-slate-900 mb-3">Weaknesses &amp; Recommendations</h3>
              <ul className="space-y-2 text-sm text-slate-700">
                {result.weaknesses.map((w, i) => (
                  <li key={`w-${i}`} className="flex items-start gap-2">
                    <XCircle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </li>
                ))}
                {result.recommendations.map((r, i) => (
                  <li key={`r-${i}`} className="flex items-start gap-2">
                    <Sparkles className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
