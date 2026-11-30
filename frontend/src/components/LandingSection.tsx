'use client';

import React from 'react';
import {
  CheckCircle2,
  Cpu,
  FileText,
  Layers,
  Search,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';

interface LandingSectionProps {
  onNavigate: (tab: 'builder' | 'ats' | 'bulk' | 'rag') => void;
}

const SAMPLE_TESTIMONIALS = [
  {
    id: 'sample-1',
    roleLabel: 'Sample Testimonial — Technical Recruiter',
    headline: 'Bulk screening without quota bottlenecks',
    quote:
      'Uploading 150 resumes in one batch while the background queue automatically paces Gemini API requests saved hours of manual re-uploading.',
    benefit: 'Efficient bulk resume processing',
  },
  {
    id: 'sample-2',
    roleLabel: 'Sample Testimonial — Career Coach',
    headline: 'Clear ATS feedback without guesswork',
    quote:
      'The section-by-section ATS estimate and missing keyword breakdown helped candidates tailor their resumes accurately without fabricating experience.',
    benefit: 'Improved ATS compatibility',
  },
  {
    id: 'sample-3',
    roleLabel: 'Sample Testimonial — Engineering Hiring Manager',
    headline: 'Instant semantic search across candidate pools',
    quote:
      'Instead of rereading 200 PDFs, RAG search surfaces the exact work experience and project chunks matching our architecture requirements.',
    benefit: 'Reduced manual screening effort',
  },
  {
    id: 'sample-4',
    roleLabel: 'Sample Testimonial — Software Engineer',
    headline: 'From draft to clean PDF & DOCX in minutes',
    quote:
      'Live preview, grammar polishing, and one-click PDF/DOCX export made building an ATS-friendly resume straightforward and fast.',
    benefit: 'Faster resume creation',
  },
];

export default function LandingSection({ onNavigate }: LandingSectionProps) {
  return (
    <div className="space-y-14 pb-12">
      {/* Hero */}
      <section className="rounded-3xl bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 px-8 py-14 text-white shadow-xl">
        <div className="mx-auto max-w-4xl text-center">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5 text-xs font-medium text-blue-200 backdrop-blur">
            <Sparkles className="h-3.5 w-3.5" />
            Quota-Optimized Gemini Engine • Persistent Bulk Queue • pgvector RAG
          </div>
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            AI Resume Builder, ATS Checker &amp; High-Volume Bulk Parser
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-slate-200 sm:text-lg">
            Build ATS-friendly resumes, analyze job alignment, upload 50–500+ resumes in a single batch without hitting
            API quota walls, and search candidate talent pools with Retrieval-Augmented Generation.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <button
              onClick={() => onNavigate('builder')}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-5 py-3 text-sm font-semibold text-white shadow hover:bg-blue-400 transition"
            >
              <FileText className="h-4 w-4" />
              Launch Resume Builder
            </button>
            <button
              onClick={() => onNavigate('bulk')}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-slate-900 shadow hover:bg-slate-100 transition"
            >
              <UploadCloud className="h-4 w-4" />
              Bulk Upload Resumes
            </button>
            <button
              onClick={() => onNavigate('ats')}
              className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20 transition"
            >
              <CheckCircle2 className="h-4 w-4" />
              Check ATS Score
            </button>
            <button
              onClick={() => onNavigate('rag')}
              className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20 transition"
            >
              <Search className="h-4 w-4" />
              RAG Candidate Search
            </button>
          </div>
        </div>
      </section>

      {/* Core Architecture Highlights */}
      <section className="grid gap-6 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-3 inline-flex rounded-xl bg-blue-50 p-2.5 text-blue-600">
            <Cpu className="h-5 w-5" />
          </div>
          <h3 className="text-lg font-semibold text-slate-900">Quota-Aware Batch Queue</h3>
          <p className="mt-2 text-sm text-slate-600">
            Accepts 50, 100, or 500+ resumes at once. Respects RPM, RPD, and TPM limits, queues remaining jobs
            persistently, and resumes automatically across quota windows with exponential backoff + jitter.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-3 inline-flex rounded-xl bg-indigo-50 p-2.5 text-indigo-600">
            <Layers className="h-5 w-5" />
          </div>
          <h3 className="text-lg font-semibold text-slate-900">Two-Level Chunking + RAG</h3>
          <p className="mt-2 text-sm text-slate-600">
            Batch-level scheduling paces API capacity, while document-level chunking splits resumes by section and page
            for pgvector embeddings and fast semantic retrieval.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-3 inline-flex rounded-xl bg-emerald-50 p-2.5 text-emerald-600">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h3 className="text-lg font-semibold text-slate-900">Truthful AI &amp; Export Ready</h3>
          <p className="mt-2 text-sm text-slate-600">
            Never fabricates candidate experience. Validates AI extractions with strict schemas, caches repeated
            analyses, and exports clean ATS-ready PDF &amp; DOCX files.
          </p>
        </div>
      </section>

      {/* Sample Testimonials */}
      <section className="space-y-6">
        <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
              Sample Testimonials (Illustrative Workflows)
            </span>
            <h2 className="mt-2 text-2xl font-bold text-slate-900">Designed for Candidates &amp; Hiring Teams</h2>
            <p className="text-sm text-slate-600">
              Illustrative sample scenarios demonstrating platform value until live customer feedback is collected.
            </p>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {SAMPLE_TESTIMONIALS.map((item) => (
            <div
              key={item.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                    {item.roleLabel}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                    {item.benefit}
                  </span>
                </div>
                <h3 className="mt-3 text-lg font-semibold text-slate-900">{item.headline}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">&ldquo;{item.quote}&rdquo;</p>
              </div>
              <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-400">
                Sample workflow illustration • Not an external endorsement
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
