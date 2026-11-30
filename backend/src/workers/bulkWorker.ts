import EventEmitter from 'events';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config/env';
import { db } from '../db/database';
import {
  buildResumeChunksWithEmbeddings,
  computeFileHash,
  extractTextFromFile,
  parseResumeWithAI,
} from '../services/documentParser';
import { geminiService, QuotaExhaustedError, RateLimitError } from '../services/geminiService';
import { quotaManager } from '../services/quotaManager';
import { BulkBatch, ParsedCandidate, ProcessingJob } from '../types';

export interface EnqueueFileInput {
  fileName: string;
  filePath: string;
  fileSize: number;
  mimeType: string;
}

class BulkProcessingWorker extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private isTickRunning = false;
  private isStopped = false;
  private activeCount = 0;
  private readonly workerId = `worker-${process.pid}-${uuidv4().slice(0, 8)}`;

  public async start(): Promise<void> {
    this.isStopped = false;
    if (this.timer) return;
    // Recover any jobs left in 'processing' state before a server restart
    const recovered = await db.recoverStaleProcessingJobs(0);
    if (recovered > 0) {
      console.log(`[BulkWorker] Recovered ${recovered} interrupted jobs back to queue`);
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, config.bulk.workerPollIntervalMs);
    // Run an immediate tick
    void this.tick();
  }

  public stop(): void {
    this.isStopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async enqueueBatch(
    organizationId: string,
    userId: string,
    batchName: string,
    files: EnqueueFileInput[]
  ): Promise<{ batch: BulkBatch; jobs: ProcessingJob[] }> {
    const batchId = uuidv4();
    const batch = await db.createBatch({
      id: batchId,
      organizationId,
      createdBy: userId,
      name: batchName,
      totalFiles: files.length,
    });

    const seenInBatch = new Set<string>();
    const now = new Date().toISOString();
    const jobsToInsert: Array<Omit<ProcessingJob, 'createdAt' | 'updatedAt'>> = [];

    for (const f of files) {
      let fileHash = '';
      try {
        const buf = fs.readFileSync(f.filePath);
        fileHash = computeFileHash(buf);
      } catch {
        fileHash = `unreadable-${uuidv4()}`;
      }

      const existingCandidate = await db.findCandidateByHash(organizationId, fileHash);
      const isDuplicate = Boolean(existingCandidate) || seenInBatch.has(fileHash);
      seenInBatch.add(fileHash);

      jobsToInsert.push({
        id: uuidv4(),
        batchId,
        organizationId,
        fileName: f.fileName,
        filePath: f.filePath,
        fileHash,
        fileSize: f.fileSize,
        mimeType: f.mimeType,
        status: isDuplicate ? 'duplicate' : 'queued',
        attempts: 0,
        maxAttempts: config.bulk.maxJobRetries,
        nextRunAt: now,
        lockedBy: null,
        lockedAt: null,
        errorMessage: isDuplicate ? 'Duplicate resume detected (matching SHA-256 content hash)' : null,
        candidateId: existingCandidate?.id || null,
        processingTimeMs: null,
        tokensUsed: 0,
      });
    }

    await db.createJobs(jobsToInsert);
    const updatedBatch = (await db.refreshBatchStatus(batchId)) || batch;
    this.emit('batch_update', updatedBatch);

    // Trigger immediate worker tick without blocking the HTTP response
    setImmediate(() => {
      void this.tick();
    });

    const createdJobs = await db.listJobsForBatch(batchId, files.length);
    return { batch: updatedBatch, jobs: createdJobs };
  }

  /**
   * Process one batch-level tick respecting concurrency and Gemini quota window.
   */
  public async tick(): Promise<void> {
    if (this.isTickRunning || this.isStopped) return;
    this.isTickRunning = true;

    try {
      const availableConcurrency = config.bulk.workerConcurrency - this.activeCount;
      if (availableConcurrency <= 0) return;

      let dispatchBudget = Math.min(availableConcurrency, config.bulk.batchSize);

      if (geminiService.isLiveConfigured()) {
        const check = quotaManager.canDispatch(1500, 'generation');
        if (!check.allowed) {
          return; // Leave remaining jobs queued until the quota window resets
        }
        const snap = quotaManager.getSnapshot();
        dispatchBudget = Math.min(dispatchBudget, Math.max(0, snap.rpmRemaining));
        if (dispatchBudget <= 0) return;
      }

      const jobs = await db.claimDueJobs(dispatchBudget, this.workerId);
      if (!jobs.length) return;

      const affectedBatches = new Set<string>(jobs.map((j) => j.batchId));
      for (const batchId of affectedBatches) {
        const b = await db.refreshBatchStatus(batchId);
        if (b) this.emit('batch_update', b);
      }

      await Promise.all(
        jobs.map(async (job) => {
          this.activeCount += 1;
          try {
            await this.processJob(job);
          } finally {
            this.activeCount -= 1;
          }
        })
      );
    } catch (err) {
      console.error('[BulkWorker] Tick error:', err);
    } finally {
      this.isTickRunning = false;
    }
  }

  private async processJob(job: ProcessingJob): Promise<void> {
    const start = Date.now();
    try {
      // Re-check duplicate right before AI call in case another parallel job finished first
      const existing = await db.findCandidateByHash(job.organizationId, job.fileHash);
      if (existing) {
        await db.updateJob(job.id, {
          status: 'duplicate',
          candidateId: existing.id,
          lockedBy: null,
          lockedAt: null,
          errorMessage: 'Duplicate resume detected',
          processingTimeMs: Date.now() - start,
        });
        const b = await db.refreshBatchStatus(job.batchId);
        if (b) this.emit('batch_update', b);
        return;
      }

      // 1. Traditional document parsing first
      const extracted = await extractTextFromFile(job.filePath, job.mimeType, job.fileName);

      // 2. Structured AI extraction (combined prompt, validated against Zod schema)
      const { parsed, tokensUsed } = await parseResumeWithAI(extracted, job.organizationId);

      // 3. Persist candidate record
      const candidateId = uuidv4();
      const resumeId = uuidv4();
      const candidate: ParsedCandidate = {
        id: candidateId,
        resumeId,
        batchId: job.batchId,
        organizationId: job.organizationId,
        fullName: parsed.fullName || 'Unknown Candidate',
        email: parsed.email || undefined,
        phone: parsed.phone || undefined,
        location: parsed.location || undefined,
        summary: parsed.summary || undefined,
        skills: parsed.skills || [],
        education: (parsed.education || []).map((e) => ({
          institution: e.institution,
          degree: e.degree,
          fieldOfStudy: e.fieldOfStudy || undefined,
          graduationYear: e.graduationYear || undefined,
          gpa: e.gpa || undefined,
        })),
        experience: (parsed.experience || []).map((e) => ({
          company: e.company,
          role: e.role,
          location: e.location || undefined,
          startDate: e.startDate || undefined,
          endDate: e.endDate || undefined,
          current: e.current,
          bullets: e.bullets || [],
        })),
        totalExperienceYears: parsed.totalExperienceYears || 0,
        projects: (parsed.projects || []).map((p) => ({
          name: p.name,
          description: p.description,
          technologies: p.technologies || [],
          link: p.link || undefined,
        })),
        certifications: parsed.certifications || [],
        achievements: parsed.achievements || [],
        rawText: extracted.rawText,
        fileHash: job.fileHash,
        fileName: job.fileName,
        fileType: extracted.fileType,
        createdAt: new Date().toISOString(),
      };

      await db.upsertCandidate(candidate);

      // 4. Document-level chunking + RAG embeddings
      const chunks = await buildResumeChunksWithEmbeddings(candidate, extracted);
      await db.insertResumeChunks(chunks);

      // 5. Mark job completed
      await db.updateJob(job.id, {
        status: 'completed',
        attempts: job.attempts + 1,
        candidateId: candidate.id,
        lockedBy: null,
        lockedAt: null,
        errorMessage: null,
        processingTimeMs: Date.now() - start,
        tokensUsed,
      });
    } catch (err: any) {
      const nextAttempts = job.attempts + 1;
      const isRateOrQuota = err instanceof RateLimitError || err instanceof QuotaExhaustedError;

      if (isRateOrQuota && nextAttempts < job.maxAttempts) {
        const delayMs =
          err instanceof RateLimitError
            ? err.retryAfterMs
            : Math.max(err.retryAfterMs, quotaManager.computeBackoffMs(nextAttempts));
        await db.updateJob(job.id, {
          status: 'retrying',
          attempts: nextAttempts,
          nextRunAt: new Date(Date.now() + delayMs).toISOString(),
          lockedBy: null,
          lockedAt: null,
          errorMessage: err.message,
        });
      } else if (!isRateOrQuota && nextAttempts < job.maxAttempts && !this.isPermanentParseError(err)) {
        const delayMs = quotaManager.computeBackoffMs(nextAttempts);
        await db.updateJob(job.id, {
          status: 'retrying',
          attempts: nextAttempts,
          nextRunAt: new Date(Date.now() + delayMs).toISOString(),
          lockedBy: null,
          lockedAt: null,
          errorMessage: err.message,
        });
      } else {
        await db.updateJob(job.id, {
          status: 'failed',
          attempts: nextAttempts,
          lockedBy: null,
          lockedAt: null,
          errorMessage: err?.message || 'Processing failed',
          processingTimeMs: Date.now() - start,
        });
      }
    } finally {
      const b = await db.refreshBatchStatus(job.batchId);
      if (b) this.emit('batch_update', b);
    }
  }

  private isPermanentParseError(err: any): boolean {
    const msg = String(err?.message || '').toLowerCase();
    return (
      msg.includes('corrupted') ||
      msg.includes('unsupported file format') ||
      msg.includes('0 bytes') ||
      msg.includes('could not extract meaningful text') ||
      msg.includes('file not found')
    );
  }
}

export const bulkWorker = new BulkProcessingWorker();
