'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Gauge,
  Loader2,
  RefreshCw,
  UploadCloud,
} from 'lucide-react';
import { API_BASE, apiFetch, getToken } from '@/lib/api';

interface BulkBatch {
  id: string;
  name: string;
  totalFiles: number;
  completedCount: number;
  queuedCount: number;
  processingCount: number;
  failedCount: number;
  retryingCount: number;
  duplicateCount: number;
  status: string;
  startedAt: string;
  completedAt?: string;
}

interface ProcessingJob {
  id: string;
  fileName: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  errorMessage?: string | null;
  processingTimeMs?: number | null;
  tokensUsed?: number;
}

interface QuotaSnapshot {
  model: string;
  embeddingModel: string;
  rpmLimit: number;
  rpmUsed: number;
  rpmRemaining: number;
  rpdLimit: number;
  rpdUsed: number;
  tpmLimit: number;
  tpmUsed: number;
  embeddingRpmLimit: number;
  embeddingRpmUsed: number;
  isRateLimited: boolean;
  windowResetAt: string;
}

export default function BulkDashboard() {
  const [files, setFiles] = useState<File[]>([]);
  const [batchName, setBatchName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [batches, setBatches] = useState<BulkBatch[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);
  const [rpmInput, setRpmInput] = useState<string>('20');

  const fetchDashboardData = useCallback(async () => {
    try {
      const [bRes, qRes] = await Promise.all([
        apiFetch<{ batches: BulkBatch[] }>('/bulk/batches'),
        apiFetch<{ quota: QuotaSnapshot }>('/quota'),
      ]);
      setBatches(bRes.batches);
      setQuota(qRes.quota);
      setRpmInput(String(qRes.quota.rpmLimit));
      if (!selectedBatchId && bRes.batches.length > 0) {
        setSelectedBatchId(bRes.batches[0].id);
      }
    } catch {
      // ignore transient errors
    }
  }, [selectedBatchId]);

  const fetchBatchJobs = useCallback(async (batchId: string) => {
    try {
      const res = await apiFetch<{ batch: BulkBatch; jobs: ProcessingJob[] }>(`/bulk/batches/${batchId}`);
      setBatches((prev) => prev.map((b) => (b.id === batchId ? res.batch : b)));
      setJobs(res.jobs);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchDashboardData();
  }, [fetchDashboardData]);

  useEffect(() => {
    if (selectedBatchId) {
      void fetchBatchJobs(selectedBatchId);
    }
  }, [selectedBatchId, fetchBatchJobs]);

  // Live SSE updates + polling fallback
  useEffect(() => {
    const token = getToken();
    if (!token) return;

    const es = new EventSource(`${API_BASE}/bulk/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('batch_update', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.quota) setQuota(data.quota);
        if (data.batch) {
          setBatches((prev) => {
            const exists = prev.some((b) => b.id === data.batch.id);
            return exists ? prev.map((b) => (b.id === data.batch.id ? data.batch : b)) : [data.batch, ...prev];
          });
          if (data.batch.id === selectedBatchId) {
            void fetchBatchJobs(data.batch.id);
          }
        }
      } catch {
        // ignore
      }
    });
    es.addEventListener('quota_update', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (data.quota) setQuota(data.quota);
      } catch {
        // ignore
      }
    });

    const poll = setInterval(() => {
      void fetchDashboardData();
      if (selectedBatchId) void fetchBatchJobs(selectedBatchId);
    }, 3500);

    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [selectedBatchId, fetchDashboardData, fetchBatchJobs]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!files.length) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('batchName', batchName || `Bulk Batch (${files.length} resumes)`);
      for (const f of files) {
        form.append('resumes', f);
      }
      const res = await apiFetch<{ batch: BulkBatch }>('/bulk/upload', {
        method: 'POST',
        body: form,
      });
      setBatches((prev) => [res.batch, ...prev]);
      setSelectedBatchId(res.batch.id);
      setFiles([]);
      setBatchName('');
      void fetchBatchJobs(res.batch.id);
    } catch (err: any) {
      setError(err?.message || 'Bulk upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleUpdateQuota = async () => {
    const val = parseInt(rpmInput, 10);
    if (!Number.isFinite(val) || val < 1) return;
    try {
      const res = await apiFetch<{ quota: QuotaSnapshot }>('/quota', {
        method: 'PATCH',
        body: JSON.stringify({ rpmLimit: val }),
      });
      setQuota(res.quota);
    } catch (err: any) {
      setError(err?.message || 'Failed to update quota');
    }
  };

  const activeBatch = batches.find((b) => b.id === selectedBatchId) || batches[0];
  const finishedCount = activeBatch
    ? activeBatch.completedCount + activeBatch.failedCount + activeBatch.duplicateCount
    : 0;
  const completionPct =
    activeBatch && activeBatch.totalFiles > 0 ? Math.round((finishedCount / activeBatch.totalFiles) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Top Row: Upload + Quota Monitor */}
      <div className="grid gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleUpload}
          className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Bulk Resume Upload (50–500+ Files)</h2>
              <p className="text-xs text-slate-500">
                All files are accepted immediately into the persistent queue regardless of current Gemini API quota.
              </p>
            </div>
            <UploadCloud className="h-6 w-6 text-blue-600" />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="Batch name (e.g., Senior Backend Q4)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-blue-300 bg-blue-50/50 px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50">
              <UploadCloud className="h-4 w-4" />
              {files.length > 0 ? `${files.length} files selected` : 'Select PDF / DOCX / TXT files'}
              <input
                type="file"
                multiple
                accept=".pdf,.docx,.txt"
                className="hidden"
                onChange={(e) => setFiles(Array.from(e.target.files || []))}
              />
            </label>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-500">
              Supports duplicate detection (SHA-256), corrupted file isolation, and automatic quota-window resumption.
            </span>
            <button
              type="submit"
              disabled={uploading || files.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white shadow hover:bg-blue-500 disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
              Submit Batch ({files.length})
            </button>
          </div>

          {error && <div className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
        </form>

        {/* Quota Monitor */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Gauge className="h-4 w-4 text-indigo-600" />
              Gemini API Quota Monitor
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                quota?.isRateLimited ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              {quota?.isRateLimited ? '429 Backoff' : 'Healthy'}
            </span>
          </div>

          {quota && (
            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Model</span>
                <span className="font-mono font-semibold text-slate-900">{quota.model}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>RPM Window</span>
                <span className="font-semibold text-slate-900">
                  {quota.rpmUsed} / {quota.rpmLimit} ({quota.rpmRemaining} left)
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all"
                  style={{ width: `${Math.min(100, (quota.rpmUsed / Math.max(1, quota.rpmLimit)) * 100)}%` }}
                />
              </div>
              <div className="flex justify-between text-slate-600">
                <span>RPD (Daily)</span>
                <span className="font-semibold text-slate-900">
                  {quota.rpdUsed} / {quota.rpdLimit}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>TPM (Tokens/Min)</span>
                <span className="font-semibold text-slate-900">
                  {quota.tpmUsed.toLocaleString()} / {quota.tpmLimit.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Embedding RPM</span>
                <span className="font-semibold text-slate-900">
                  {quota.embeddingRpmUsed} / {quota.embeddingRpmLimit}
                </span>
              </div>
              <div className="pt-2 flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  value={rpmInput}
                  onChange={(e) => setRpmInput(e.target.value)}
                  className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={handleUpdateQuota}
                  className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  Set RPM Limit
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live Batch Metrics */}
      {activeBatch && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">{activeBatch.name}</h3>
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                  {activeBatch.status}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Started: {new Date(activeBatch.startedAt).toLocaleString()}
                {activeBatch.completedAt ? ` • Completed: ${new Date(activeBatch.completedAt).toLocaleString()}` : ''}
              </p>
            </div>

            {batches.length > 1 && (
              <select
                value={activeBatch.id}
                onChange={(e) => setSelectedBatchId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium"
              >
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.totalFiles} files)
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Progress Bar */}
          <div>
            <div className="mb-1 flex justify-between text-xs font-semibold text-slate-700">
              <span>Batch Completion</span>
              <span>{completionPct}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-blue-600 transition-all duration-300" style={{ width: `${completionPct}%` }} />
            </div>
          </div>

          {/* 7 Status Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            <StatCard label="Total Uploaded" value={activeBatch.totalFiles} icon={<Activity className="h-4 w-4 text-slate-600" />} />
            <StatCard label="Completed" value={activeBatch.completedCount} icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />} />
            <StatCard label="Processing" value={activeBatch.processingCount} icon={<Loader2 className="h-4 w-4 text-blue-600" />} />
            <StatCard label="Queued" value={activeBatch.queuedCount} icon={<Clock className="h-4 w-4 text-amber-600" />} />
            <StatCard label="Retrying" value={activeBatch.retryingCount} icon={<RefreshCw className="h-4 w-4 text-indigo-600" />} />
            <StatCard label="Duplicate" value={activeBatch.duplicateCount} icon={<Copy className="h-4 w-4 text-slate-500" />} />
            <StatCard label="Failed" value={activeBatch.failedCount} icon={<AlertCircle className="h-4 w-4 text-rose-600" />} />
          </div>

          {/* Job List */}
          <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-semibold">File Name</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Attempts</th>
                  <th className="px-3 py-2 font-semibold">Time</th>
                  <th className="px-3 py-2 font-semibold">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="px-3 py-2 font-medium text-slate-800">{j.fileName}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          j.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700'
                            : j.status === 'failed'
                            ? 'bg-rose-50 text-rose-700'
                            : j.status === 'processing'
                            ? 'bg-blue-50 text-blue-700'
                            : j.status === 'duplicate'
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {j.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {j.attempts}/{j.maxAttempts}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {j.processingTimeMs ? `${j.processingTimeMs} ms` : '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-500 truncate max-w-xs">{j.errorMessage || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-500">{label}</span>
        {icon}
      </div>
      <div className="mt-1 text-xl font-bold text-slate-900">{value}</div>
    </div>
  );
}
