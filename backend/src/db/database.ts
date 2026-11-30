import Database from 'better-sqlite3';
import { Pool } from 'pg';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config/env';
import {
  BulkBatch,
  JobStatus,
  ParsedCandidate,
  ProcessingJob,
  ResumeChunk,
  ResumeData,
  User,
  UserRole,
} from '../types';

export interface ApiUsageLogInput {
  organizationId?: string | null;
  provider?: string;
  model: string;
  operation: string;
  tokensUsed: number;
  statusCode: number;
  latencyMs: number;
  errorMessage?: string | null;
}

export interface SearchChunkRow {
  chunk: ResumeChunk;
  candidateName: string;
  candidateEmail?: string;
  candidateLocation?: string;
  totalExperienceYears: number;
  skills: string[];
  similarity: number;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export class DatabaseService {
  private sqlite: Database.Database | null = null;
  private pgPool: Pool | null = null;
  public readonly mode: 'postgres' | 'sqlite';

  constructor(options?: { sqlitePath?: string; databaseUrl?: string }) {
    const dbUrl = options?.databaseUrl ?? config.databaseUrl;
    if (dbUrl) {
      this.mode = 'postgres';
      this.pgPool = new Pool({ connectionString: dbUrl });
    } else {
      this.mode = 'sqlite';
      const sqlitePath = options?.sqlitePath ?? config.sqlitePath;
      const dir = path.dirname(sqlitePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this.sqlite = new Database(sqlitePath);
      this.sqlite.pragma('journal_mode = TRUNCATE');
      this.sqlite.pragma('foreign_keys = ON');
    }
  }

  async init(): Promise<void> {
    if (this.mode === 'postgres' && this.pgPool) {
      const migrationPath = path.resolve(process.cwd(), 'migrations/001_init.sql');
      if (fs.existsSync(migrationPath)) {
        const sql = fs.readFileSync(migrationPath, 'utf-8');
        await this.pgPool.query(sql);
      }
      return;
    }

    if (this.sqlite) {
      this.sqlite.exec(`
        CREATE TABLE IF NOT EXISTS organizations (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'recruiter',
          organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS resumes (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          title TEXT NOT NULL DEFAULT 'Untitled Resume',
          template TEXT NOT NULL DEFAULT 'modern',
          data TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS bulk_batches (
          id TEXT PRIMARY KEY,
          organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          total_files INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'queued',
          started_at TEXT NOT NULL,
          completed_at TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS candidates (
          id TEXT PRIMARY KEY,
          resume_id TEXT NOT NULL,
          batch_id TEXT REFERENCES bulk_batches(id) ON DELETE SET NULL,
          organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          full_name TEXT NOT NULL,
          email TEXT,
          phone TEXT,
          location TEXT,
          summary TEXT,
          skills TEXT NOT NULL DEFAULT '[]',
          education TEXT NOT NULL DEFAULT '[]',
          experience TEXT NOT NULL DEFAULT '[]',
          total_experience_years REAL NOT NULL DEFAULT 0,
          projects TEXT NOT NULL DEFAULT '[]',
          certifications TEXT NOT NULL DEFAULT '[]',
          achievements TEXT NOT NULL DEFAULT '[]',
          raw_text TEXT NOT NULL,
          file_hash TEXT NOT NULL,
          file_name TEXT NOT NULL,
          file_type TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_org_hash ON candidates(organization_id, file_hash);

        CREATE TABLE IF NOT EXISTS processing_jobs (
          id TEXT PRIMARY KEY,
          batch_id TEXT NOT NULL REFERENCES bulk_batches(id) ON DELETE CASCADE,
          organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          file_name TEXT NOT NULL,
          file_path TEXT NOT NULL,
          file_hash TEXT NOT NULL,
          file_size INTEGER NOT NULL DEFAULT 0,
          mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
          status TEXT NOT NULL DEFAULT 'queued',
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          next_run_at TEXT NOT NULL,
          locked_by TEXT,
          locked_at TEXT,
          error_message TEXT,
          candidate_id TEXT REFERENCES candidates(id) ON DELETE SET NULL,
          processing_time_ms INTEGER,
          tokens_used INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_jobs_status_next_run ON processing_jobs(status, next_run_at);
        CREATE INDEX IF NOT EXISTS idx_jobs_batch_id ON processing_jobs(batch_id);

        CREATE TABLE IF NOT EXISTS resume_chunks (
          id TEXT PRIMARY KEY,
          candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
          resume_id TEXT NOT NULL,
          organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          section TEXT NOT NULL,
          page_number INTEGER NOT NULL DEFAULT 1,
          chunk_index INTEGER NOT NULL DEFAULT 0,
          content TEXT NOT NULL,
          embedding TEXT NOT NULL,
          token_estimate INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_org_candidate ON resume_chunks(organization_id, candidate_id);

        CREATE TABLE IF NOT EXISTS analysis_cache (
          cache_key TEXT PRIMARY KEY,
          organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          analysis_type TEXT NOT NULL,
          result TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS api_usage_logs (
          id TEXT PRIMARY KEY,
          organization_id TEXT,
          provider TEXT NOT NULL DEFAULT 'gemini',
          model TEXT NOT NULL,
          operation TEXT NOT NULL,
          tokens_used INTEGER NOT NULL DEFAULT 0,
          status_code INTEGER NOT NULL DEFAULT 200,
          latency_ms INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          created_at TEXT NOT NULL
        );
      `);
    }
  }

  async close(): Promise<void> {
    if (this.pgPool) await this.pgPool.end();
    if (this.sqlite) this.sqlite.close();
  }

  // --- Organizations & Users ---
  async ensureDefaultOrg(name = 'Default Workspace'): Promise<string> {
    if (this.mode === 'postgres' && this.pgPool) {
      const existing = await this.pgPool.query('SELECT id FROM organizations LIMIT 1');
      if (existing.rows.length) return existing.rows[0].id;
      const id = uuidv4();
      await this.pgPool.query('INSERT INTO organizations (id, name) VALUES ($1, $2)', [id, name]);
      return id;
    }
    const existing = this.sqlite!.prepare('SELECT id FROM organizations LIMIT 1').get() as { id: string } | undefined;
    if (existing) return existing.id;
    const id = uuidv4();
    this.sqlite!
      .prepare('INSERT INTO organizations (id, name, created_at) VALUES (?, ?, ?)')
      .run(id, name, new Date().toISOString());
    return id;
  }

  async createUser(input: {
    email: string;
    passwordHash: string;
    name: string;
    role: UserRole;
    organizationId: string;
  }): Promise<User> {
    const id = uuidv4();
    const now = new Date().toISOString();
    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        'INSERT INTO users (id, email, password_hash, name, role, organization_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [id, input.email.toLowerCase(), input.passwordHash, input.name, input.role, input.organizationId, now]
      );
    } else {
      this.sqlite!
        .prepare(
          'INSERT INTO users (id, email, password_hash, name, role, organization_id, created_at) VALUES (?,?,?,?,?,?,?)'
        )
        .run(id, input.email.toLowerCase(), input.passwordHash, input.name, input.role, input.organizationId, now);
    }
    return {
      id,
      email: input.email.toLowerCase(),
      name: input.name,
      role: input.role,
      organizationId: input.organizationId,
      createdAt: now,
    };
  }

  async findUserByEmail(email: string): Promise<(User & { passwordHash: string }) | null> {
    const normalized = email.toLowerCase();
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM users WHERE email = $1', [normalized]);
      if (!res.rows.length) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        email: r.email,
        passwordHash: r.password_hash,
        name: r.name,
        role: r.role,
        organizationId: r.organization_id,
        createdAt: r.created_at,
      };
    }
    const r = this.sqlite!.prepare('SELECT * FROM users WHERE email = ?').get(normalized) as any;
    if (!r) return null;
    return {
      id: r.id,
      email: r.email,
      passwordHash: r.password_hash,
      name: r.name,
      role: r.role,
      organizationId: r.organization_id,
      createdAt: r.created_at,
    };
  }

  async findUserById(id: string): Promise<User | null> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT id, email, name, role, organization_id, created_at FROM users WHERE id = $1', [id]);
      if (!res.rows.length) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        email: r.email,
        name: r.name,
        role: r.role,
        organizationId: r.organization_id,
        createdAt: r.created_at,
      };
    }
    const r = this.sqlite!.prepare('SELECT id, email, name, role, organization_id, created_at FROM users WHERE id = ?').get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      email: r.email,
      name: r.name,
      role: r.role,
      organizationId: r.organization_id,
      createdAt: r.created_at,
    };
  }

  // --- Resumes (AI Resume Builder) ---
  async saveResume(userId: string, organizationId: string, data: ResumeData): Promise<ResumeData> {
    const id = data.id || uuidv4();
    const now = new Date().toISOString();
    const title = data.title || `${data.fullName || 'Untitled'} Resume`;
    const template = data.template || 'modern';
    const payload = { ...data, id, userId, organizationId, title, template, updatedAt: now };

    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO resumes (id, user_id, organization_id, title, template, data, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
         ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, template = EXCLUDED.template, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [id, userId, organizationId, title, template, JSON.stringify(payload), now]
      );
    } else {
      this.sqlite!
        .prepare(
          `INSERT INTO resumes (id, user_id, organization_id, title, template, data, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, template = excluded.template, data = excluded.data, updated_at = excluded.updated_at`
        )
        .run(id, userId, organizationId, title, template, JSON.stringify(payload), now, now);
    }
    return payload;
  }

  async listResumes(userId: string, organizationId: string): Promise<ResumeData[]> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(
        'SELECT data FROM resumes WHERE organization_id = $1 AND user_id = $2 ORDER BY updated_at DESC',
        [organizationId, userId]
      );
      return res.rows.map((r) => r.data);
    }
    const rows = this.sqlite!
      .prepare('SELECT data FROM resumes WHERE organization_id = ? AND user_id = ? ORDER BY updated_at DESC')
      .all(organizationId, userId) as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data));
  }

  async getResume(id: string, organizationId: string): Promise<ResumeData | null> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT data FROM resumes WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      return res.rows.length ? res.rows[0].data : null;
    }
    const row = this.sqlite!
      .prepare('SELECT data FROM resumes WHERE id = ? AND organization_id = ?')
      .get(id, organizationId) as { data: string } | undefined;
    return row ? JSON.parse(row.data) : null;
  }

  // --- Bulk Batches & Persistent Processing Queue ---
  async createBatch(input: {
    id?: string;
    organizationId: string;
    createdBy: string;
    name: string;
    totalFiles: number;
  }): Promise<BulkBatch> {
    const id = input.id || uuidv4();
    const now = new Date().toISOString();
    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        'INSERT INTO bulk_batches (id, organization_id, created_by, name, total_files, status, started_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)',
        [id, input.organizationId, input.createdBy, input.name, input.totalFiles, 'queued', now]
      );
    } else {
      this.sqlite!
        .prepare(
          'INSERT INTO bulk_batches (id, organization_id, created_by, name, total_files, status, started_at, updated_at) VALUES (?,?,?,?,?,?,?,?)'
        )
        .run(id, input.organizationId, input.createdBy, input.name, input.totalFiles, 'queued', now, now);
    }
    return {
      id,
      organizationId: input.organizationId,
      createdBy: input.createdBy,
      name: input.name,
      totalFiles: input.totalFiles,
      completedCount: 0,
      queuedCount: input.totalFiles,
      processingCount: 0,
      failedCount: 0,
      retryingCount: 0,
      duplicateCount: 0,
      status: 'queued',
      startedAt: now,
      updatedAt: now,
    };
  }

  async createJobs(jobs: Array<Omit<ProcessingJob, 'createdAt' | 'updatedAt'>>): Promise<void> {
    const now = new Date().toISOString();
    if (this.mode === 'postgres' && this.pgPool) {
      const client = await this.pgPool.connect();
      try {
        await client.query('BEGIN');
        for (const j of jobs) {
          await client.query(
            `INSERT INTO processing_jobs
             (id, batch_id, organization_id, file_name, file_path, file_hash, file_size, mime_type, status, attempts, max_attempts, next_run_at, error_message, candidate_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15)`,
            [
              j.id,
              j.batchId,
              j.organizationId,
              j.fileName,
              j.filePath,
              j.fileHash,
              j.fileSize,
              j.mimeType,
              j.status,
              j.attempts,
              j.maxAttempts,
              j.nextRunAt,
              j.errorMessage || null,
              j.candidateId || null,
              now,
            ]
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      return;
    }

    const stmt = this.sqlite!.prepare(
      `INSERT INTO processing_jobs
       (id, batch_id, organization_id, file_name, file_path, file_hash, file_size, mime_type, status, attempts, max_attempts, next_run_at, error_message, candidate_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    const tx = this.sqlite!.transaction((items: typeof jobs) => {
      for (const j of items) {
        stmt.run(
          j.id,
          j.batchId,
          j.organizationId,
          j.fileName,
          j.filePath,
          j.fileHash,
          j.fileSize,
          j.mimeType,
          j.status,
          j.attempts,
          j.maxAttempts,
          j.nextRunAt,
          j.errorMessage || null,
          j.candidateId || null,
          now,
          now
        );
      }
    });
    tx(jobs);
  }

  async findCandidateByHash(organizationId: string, fileHash: string): Promise<ParsedCandidate | null> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM candidates WHERE organization_id = $1 AND file_hash = $2', [
        organizationId,
        fileHash,
      ]);
      return res.rows.length ? this.mapCandidateRow(res.rows[0]) : null;
    }
    const row = this.sqlite!
      .prepare('SELECT * FROM candidates WHERE organization_id = ? AND file_hash = ?')
      .get(organizationId, fileHash) as any;
    return row ? this.mapCandidateRow(row) : null;
  }

  /**
   * Recover stale 'processing' jobs left behind after a worker crash or server restart.
   */
  async recoverStaleProcessingJobs(staleAfterMs = 120_000): Promise<number> {
    const cutoff = new Date(Date.now() - staleAfterMs).toISOString();
    const now = new Date().toISOString();
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(
        `UPDATE processing_jobs
         SET status = 'retrying', locked_by = NULL, locked_at = NULL, next_run_at = $1, updated_at = $1
         WHERE status = 'processing' AND (locked_at IS NULL OR locked_at < $2)`,
        [now, cutoff]
      );
      return res.rowCount || 0;
    }
    const res = this.sqlite!.prepare(
      `UPDATE processing_jobs
       SET status = 'retrying', locked_by = NULL, locked_at = NULL, next_run_at = ?, updated_at = ?
       WHERE status = 'processing' AND (locked_at IS NULL OR locked_at < ?)`
    ).run(now, now, cutoff);
    return res.changes;
  }

  /**
   * Atomically claim up to `limit` due jobs from the persistent queue.
   */
  async claimDueJobs(limit: number, workerId: string): Promise<ProcessingJob[]> {
    if (limit <= 0) return [];
    const now = new Date().toISOString();

    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(
        `WITH next_jobs AS (
           SELECT id FROM processing_jobs
           WHERE status IN ('queued', 'retrying') AND next_run_at <= $1
           ORDER BY created_at ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED
         )
         UPDATE processing_jobs j
         SET status = 'processing', locked_by = $3, locked_at = $1, updated_at = $1
         FROM next_jobs
         WHERE j.id = next_jobs.id
         RETURNING j.*`,
        [now, limit, workerId]
      );
      return res.rows.map((r) => this.mapJobRow(r));
    }

    const tx = this.sqlite!.transaction(() => {
      const rows = this.sqlite!.prepare(
        `SELECT * FROM processing_jobs
         WHERE status IN ('queued', 'retrying') AND next_run_at <= ?
         ORDER BY created_at ASC
         LIMIT ?`
      ).all(now, limit) as any[];

      if (!rows.length) return [];

      const updateStmt = this.sqlite!.prepare(
        `UPDATE processing_jobs
         SET status = 'processing', locked_by = ?, locked_at = ?, updated_at = ?
         WHERE id = ? AND status IN ('queued', 'retrying')`
      );
      const claimed: ProcessingJob[] = [];
      for (const r of rows) {
        const info = updateStmt.run(workerId, now, now, r.id);
        if (info.changes > 0) {
          claimed.push(this.mapJobRow({ ...r, status: 'processing', locked_by: workerId, locked_at: now }));
        }
      }
      return claimed;
    });
    return tx();
  }

  async updateJob(
    jobId: string,
    patch: Partial<{
      status: JobStatus;
      attempts: number;
      nextRunAt: string;
      lockedBy: string | null;
      lockedAt: string | null;
      errorMessage: string | null;
      candidateId: string | null;
      processingTimeMs: number | null;
      tokensUsed: number;
    }>
  ): Promise<void> {
    const now = new Date().toISOString();
    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `UPDATE processing_jobs SET
           status = COALESCE($2, status),
           attempts = COALESCE($3, attempts),
           next_run_at = COALESCE($4, next_run_at),
           locked_by = $5,
           locked_at = $6,
           error_message = $7,
           candidate_id = COALESCE($8, candidate_id),
           processing_time_ms = COALESCE($9, processing_time_ms),
           tokens_used = COALESCE($10, tokens_used),
           updated_at = $11
         WHERE id = $1`,
        [
          jobId,
          patch.status ?? null,
          patch.attempts ?? null,
          patch.nextRunAt ?? null,
          patch.lockedBy !== undefined ? patch.lockedBy : null,
          patch.lockedAt !== undefined ? patch.lockedAt : null,
          patch.errorMessage !== undefined ? patch.errorMessage : null,
          patch.candidateId ?? null,
          patch.processingTimeMs ?? null,
          patch.tokensUsed ?? null,
          now,
        ]
      );
      return;
    }

    const existing = this.sqlite!.prepare('SELECT * FROM processing_jobs WHERE id = ?').get(jobId) as any;
    if (!existing) return;
    this.sqlite!
      .prepare(
        `UPDATE processing_jobs SET
           status = ?, attempts = ?, next_run_at = ?, locked_by = ?, locked_at = ?,
           error_message = ?, candidate_id = ?, processing_time_ms = ?, tokens_used = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? existing.status,
        patch.attempts ?? existing.attempts,
        patch.nextRunAt ?? existing.next_run_at,
        patch.lockedBy !== undefined ? patch.lockedBy : existing.locked_by,
        patch.lockedAt !== undefined ? patch.lockedAt : existing.locked_at,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.error_message,
        patch.candidateId !== undefined ? patch.candidateId : existing.candidate_id,
        patch.processingTimeMs !== undefined ? patch.processingTimeMs : existing.processing_time_ms,
        patch.tokensUsed !== undefined ? patch.tokensUsed : existing.tokens_used,
        now,
        jobId
      );
  }

  async refreshBatchStatus(batchId: string): Promise<BulkBatch | null> {
    const batch = await this.getBatch(batchId);
    if (!batch) return null;

    let nextStatus: BulkBatch['status'] = 'queued';
    if (batch.processingCount > 0 || batch.retryingCount > 0) {
      nextStatus = 'processing';
    } else if (batch.queuedCount > 0) {
      nextStatus = batch.completedCount > 0 || batch.failedCount > 0 || batch.duplicateCount > 0 ? 'processing' : 'queued';
    } else {
      nextStatus = batch.failedCount > 0 ? 'completed_with_errors' : 'completed';
    }

    const now = new Date().toISOString();
    const completedAt = nextStatus === 'completed' || nextStatus === 'completed_with_errors' ? now : null;
    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query('UPDATE bulk_batches SET status = $2, completed_at = $3, updated_at = $4 WHERE id = $1', [
        batchId,
        nextStatus,
        completedAt,
        now,
      ]);
    } else {
      this.sqlite!
        .prepare('UPDATE bulk_batches SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?')
        .run(nextStatus, completedAt, now, batchId);
    }
    return { ...batch, status: nextStatus, completedAt: completedAt ?? undefined, updatedAt: now };
  }

  async getBatch(batchId: string): Promise<BulkBatch | null> {
    if (this.mode === 'postgres' && this.pgPool) {
      const bRes = await this.pgPool.query('SELECT * FROM bulk_batches WHERE id = $1', [batchId]);
      if (!bRes.rows.length) return null;
      const countsRes = await this.pgPool.query(
        'SELECT status, COUNT(*)::int AS cnt FROM processing_jobs WHERE batch_id = $1 GROUP BY status',
        [batchId]
      );
      return this.buildBatchWithCounts(bRes.rows[0], countsRes.rows);
    }

    const b = this.sqlite!.prepare('SELECT * FROM bulk_batches WHERE id = ?').get(batchId) as any;
    if (!b) return null;
    const counts = this.sqlite!
      .prepare('SELECT status, COUNT(*) AS cnt FROM processing_jobs WHERE batch_id = ? GROUP BY status')
      .all(batchId) as Array<{ status: string; cnt: number }>;
    return this.buildBatchWithCounts(b, counts);
  }

  async listBatches(organizationId: string): Promise<BulkBatch[]> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT id FROM bulk_batches WHERE organization_id = $1 ORDER BY started_at DESC LIMIT 50', [
        organizationId,
      ]);
      const batches = await Promise.all(res.rows.map((r) => this.getBatch(r.id)));
      return batches.filter((b): b is BulkBatch => b !== null);
    }
    const rows = this.sqlite!
      .prepare('SELECT id FROM bulk_batches WHERE organization_id = ? ORDER BY started_at DESC LIMIT 50')
      .all(organizationId) as Array<{ id: string }>;
    const batches = await Promise.all(rows.map((r) => this.getBatch(r.id)));
    return batches.filter((b): b is BulkBatch => b !== null);
  }

  async listJobsForBatch(batchId: string, limit = 200): Promise<ProcessingJob[]> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query(
        'SELECT * FROM processing_jobs WHERE batch_id = $1 ORDER BY created_at ASC LIMIT $2',
        [batchId, limit]
      );
      return res.rows.map((r) => this.mapJobRow(r));
    }
    const rows = this.sqlite!
      .prepare('SELECT * FROM processing_jobs WHERE batch_id = ? ORDER BY created_at ASC LIMIT ?')
      .all(batchId, limit) as any[];
    return rows.map((r) => this.mapJobRow(r));
  }

  // --- Candidates & RAG Chunks ---
  async upsertCandidate(candidate: ParsedCandidate): Promise<ParsedCandidate> {
    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO candidates
         (id, resume_id, batch_id, organization_id, full_name, email, phone, location, summary, skills, education, experience, total_experience_years, projects, certifications, achievements, raw_text, file_hash, file_name, file_type, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         ON CONFLICT (organization_id, file_hash) DO NOTHING`,
        [
          candidate.id,
          candidate.resumeId,
          candidate.batchId || null,
          candidate.organizationId,
          candidate.fullName,
          candidate.email || null,
          candidate.phone || null,
          candidate.location || null,
          candidate.summary || null,
          JSON.stringify(candidate.skills),
          JSON.stringify(candidate.education),
          JSON.stringify(candidate.experience),
          candidate.totalExperienceYears,
          JSON.stringify(candidate.projects),
          JSON.stringify(candidate.certifications),
          JSON.stringify(candidate.achievements),
          candidate.rawText,
          candidate.fileHash,
          candidate.fileName,
          candidate.fileType,
          candidate.createdAt,
        ]
      );
      return candidate;
    }

    this.sqlite!
      .prepare(
        `INSERT OR IGNORE INTO candidates
         (id, resume_id, batch_id, organization_id, full_name, email, phone, location, summary, skills, education, experience, total_experience_years, projects, certifications, achievements, raw_text, file_hash, file_name, file_type, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        candidate.id,
        candidate.resumeId,
        candidate.batchId || null,
        candidate.organizationId,
        candidate.fullName,
        candidate.email || null,
        candidate.phone || null,
        candidate.location || null,
        candidate.summary || null,
        JSON.stringify(candidate.skills),
        JSON.stringify(candidate.education),
        JSON.stringify(candidate.experience),
        candidate.totalExperienceYears,
        JSON.stringify(candidate.projects),
        JSON.stringify(candidate.certifications),
        JSON.stringify(candidate.achievements),
        candidate.rawText,
        candidate.fileHash,
        candidate.fileName,
        candidate.fileType,
        candidate.createdAt
      );
    return candidate;
  }

  async listCandidates(organizationId: string, filters?: { minExp?: number; skill?: string; search?: string }): Promise<ParsedCandidate[]> {
    let rows: ParsedCandidate[] = [];
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM candidates WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 500', [
        organizationId,
      ]);
      rows = res.rows.map((r) => this.mapCandidateRow(r));
    } else {
      const raw = this.sqlite!
        .prepare('SELECT * FROM candidates WHERE organization_id = ? ORDER BY created_at DESC LIMIT 500')
        .all(organizationId) as any[];
      rows = raw.map((r) => this.mapCandidateRow(r));
    }

    if (filters?.minExp !== undefined && filters.minExp > 0) {
      rows = rows.filter((c) => c.totalExperienceYears >= filters.minExp!);
    }
    if (filters?.skill) {
      const q = filters.skill.toLowerCase();
      rows = rows.filter((c) => c.skills.some((s) => s.toLowerCase().includes(q)));
    }
    if (filters?.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter(
        (c) =>
          c.fullName.toLowerCase().includes(q) ||
          (c.summary || '').toLowerCase().includes(q) ||
          c.skills.some((s) => s.toLowerCase().includes(q))
      );
    }
    return rows;
  }

  async getCandidate(id: string, organizationId: string): Promise<ParsedCandidate | null> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM candidates WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      return res.rows.length ? this.mapCandidateRow(res.rows[0]) : null;
    }
    const row = this.sqlite!.prepare('SELECT * FROM candidates WHERE id = ? AND organization_id = ?').get(id, organizationId) as any;
    return row ? this.mapCandidateRow(row) : null;
  }

  async insertResumeChunks(chunks: ResumeChunk[]): Promise<void> {
    if (!chunks.length) return;
    if (this.mode === 'postgres' && this.pgPool) {
      for (const c of chunks) {
        const vectorLiteral = `[${c.embedding.join(',')}]`;
        await this.pgPool.query(
          `INSERT INTO resume_chunks
           (id, candidate_id, resume_id, organization_id, section, page_number, chunk_index, content, embedding, token_estimate, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::vector,$10,$11)`,
          [
            c.id,
            c.candidateId,
            c.resumeId,
            c.organizationId,
            c.section,
            c.pageNumber,
            c.chunkIndex,
            c.content,
            vectorLiteral,
            c.tokenEstimate,
            c.createdAt,
          ]
        );
      }
      return;
    }

    const stmt = this.sqlite!.prepare(
      `INSERT INTO resume_chunks
       (id, candidate_id, resume_id, organization_id, section, page_number, chunk_index, content, embedding, token_estimate, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    );
    const tx = this.sqlite!.transaction((items: ResumeChunk[]) => {
      for (const c of items) {
        stmt.run(
          c.id,
          c.candidateId,
          c.resumeId,
          c.organizationId,
          c.section,
          c.pageNumber,
          c.chunkIndex,
          c.content,
          JSON.stringify(c.embedding),
          c.tokenEstimate,
          c.createdAt
        );
      }
    });
    tx(chunks);
  }

  async semanticSearchChunks(
    organizationId: string,
    queryEmbedding: number[],
    options?: { topK?: number; section?: string; minExperienceYears?: number; candidateId?: string }
  ): Promise<SearchChunkRow[]> {
    const topK = options?.topK ?? 12;

    if (this.mode === 'postgres' && this.pgPool) {
      const vectorLiteral = `[${queryEmbedding.join(',')}]`;
      const conditions = ['rc.organization_id = $2'];
      const params: any[] = [vectorLiteral, organizationId];
      let idx = 3;
      if (options?.section) {
        conditions.push(`rc.section = $${idx++}`);
        params.push(options.section);
      }
      if (options?.candidateId) {
        conditions.push(`rc.candidate_id = $${idx++}`);
        params.push(options.candidateId);
      }
      if (options?.minExperienceYears !== undefined && options.minExperienceYears > 0) {
        conditions.push(`c.total_experience_years >= $${idx++}`);
        params.push(options.minExperienceYears);
      }
      params.push(topK);

      const res = await this.pgPool.query(
        `SELECT rc.*, c.full_name, c.email, c.location, c.total_experience_years, c.skills,
                1 - (rc.embedding <=> $1::vector) AS similarity
         FROM resume_chunks rc
         JOIN candidates c ON c.id = rc.candidate_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY rc.embedding <=> $1::vector ASC
         LIMIT $${idx}`,
        params
      );
      return res.rows.map((r) => ({
        chunk: {
          id: r.id,
          candidateId: r.candidate_id,
          resumeId: r.resume_id,
          organizationId: r.organization_id,
          section: r.section,
          pageNumber: r.page_number,
          chunkIndex: r.chunk_index,
          content: r.content,
          embedding: [],
          tokenEstimate: r.token_estimate,
          createdAt: r.created_at,
        },
        candidateName: r.full_name,
        candidateEmail: r.email,
        candidateLocation: r.location,
        totalExperienceYears: Number(r.total_experience_years || 0),
        skills: Array.isArray(r.skills) ? r.skills : JSON.parse(r.skills || '[]'),
        similarity: Number(r.similarity || 0),
      }));
    }

    // SQLite vector similarity search
    const conditions = ['rc.organization_id = ?'];
    const params: any[] = [organizationId];
    if (options?.section) {
      conditions.push('rc.section = ?');
      params.push(options.section);
    }
    if (options?.candidateId) {
      conditions.push('rc.candidate_id = ?');
      params.push(options.candidateId);
    }
    if (options?.minExperienceYears !== undefined && options.minExperienceYears > 0) {
      conditions.push('c.total_experience_years >= ?');
      params.push(options.minExperienceYears);
    }

    const rows = this.sqlite!.prepare(
      `SELECT rc.*, c.full_name, c.email, c.location, c.total_experience_years, c.skills
       FROM resume_chunks rc
       JOIN candidates c ON c.id = rc.candidate_id
       WHERE ${conditions.join(' AND ')}`
    ).all(...params) as any[];

    const scored: SearchChunkRow[] = rows.map((r) => {
      const emb = JSON.parse(r.embedding) as number[];
      const sim = cosineSimilarity(queryEmbedding, emb);
      return {
        chunk: {
          id: r.id,
          candidateId: r.candidate_id,
          resumeId: r.resume_id,
          organizationId: r.organization_id,
          section: r.section,
          pageNumber: r.page_number,
          chunkIndex: r.chunk_index,
          content: r.content,
          embedding: emb,
          tokenEstimate: r.token_estimate,
          createdAt: r.created_at,
        },
        candidateName: r.full_name,
        candidateEmail: r.email,
        candidateLocation: r.location,
        totalExperienceYears: Number(r.total_experience_years || 0),
        skills: JSON.parse(r.skills || '[]'),
        similarity: sim,
      };
    });

    scored.sort((a, b) => b.similarity - a.similarity);
    return scored.slice(0, topK);
  }

  // --- Analysis Cache ---
  async getCachedAnalysis<T>(cacheKey: string): Promise<T | null> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT result FROM analysis_cache WHERE cache_key = $1', [cacheKey]);
      return res.rows.length ? res.rows[0].result : null;
    }
    const row = this.sqlite!.prepare('SELECT result FROM analysis_cache WHERE cache_key = ?').get(cacheKey) as
      | { result: string }
      | undefined;
    return row ? JSON.parse(row.result) : null;
  }

  async setCachedAnalysis(cacheKey: string, organizationId: string, analysisType: string, result: unknown): Promise<void> {
    const now = new Date().toISOString();
    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO analysis_cache (cache_key, organization_id, analysis_type, result, created_at)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (cache_key) DO UPDATE SET result = EXCLUDED.result, created_at = EXCLUDED.created_at`,
        [cacheKey, organizationId, analysisType, JSON.stringify(result), now]
      );
      return;
    }
    this.sqlite!
      .prepare(
        `INSERT INTO analysis_cache (cache_key, organization_id, analysis_type, result, created_at)
         VALUES (?,?,?,?,?)
         ON CONFLICT(cache_key) DO UPDATE SET result = excluded.result, created_at = excluded.created_at`
      )
      .run(cacheKey, organizationId, analysisType, JSON.stringify(result), now);
  }

  // --- API Usage Logs ---
  async logApiUsage(entry: ApiUsageLogInput): Promise<void> {
    const id = uuidv4();
    const now = new Date().toISOString();
    if (this.mode === 'postgres' && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO api_usage_logs (id, organization_id, provider, model, operation, tokens_used, status_code, latency_ms, error_message, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          entry.organizationId || null,
          entry.provider || 'gemini',
          entry.model,
          entry.operation,
          entry.tokensUsed,
          entry.statusCode,
          entry.latencyMs,
          entry.errorMessage || null,
          now,
        ]
      );
      return;
    }
    this.sqlite!
      .prepare(
        `INSERT INTO api_usage_logs (id, organization_id, provider, model, operation, tokens_used, status_code, latency_ms, error_message, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        entry.organizationId || null,
        entry.provider || 'gemini',
        entry.model,
        entry.operation,
        entry.tokensUsed,
        entry.statusCode,
        entry.latencyMs,
        entry.errorMessage || null,
        now
      );
  }

  async getRecentApiLogs(limit = 50): Promise<any[]> {
    if (this.mode === 'postgres' && this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM api_usage_logs ORDER BY created_at DESC LIMIT $1', [limit]);
      return res.rows;
    }
    return this.sqlite!.prepare('SELECT * FROM api_usage_logs ORDER BY created_at DESC LIMIT ?').all(limit) as any[];
  }

  private buildBatchWithCounts(b: any, countRows: Array<{ status: string; cnt: number }>): BulkBatch {
    const map: Record<string, number> = {};
    for (const r of countRows) {
      map[r.status] = Number(r.cnt || 0);
    }
    return {
      id: b.id,
      organizationId: b.organization_id,
      createdBy: b.created_by,
      name: b.name,
      totalFiles: Number(b.total_files),
      completedCount: map.completed || 0,
      queuedCount: map.queued || 0,
      processingCount: map.processing || 0,
      failedCount: map.failed || 0,
      retryingCount: map.retrying || 0,
      duplicateCount: map.duplicate || 0,
      status: b.status,
      startedAt: b.started_at,
      completedAt: b.completed_at || undefined,
      updatedAt: b.updated_at,
    };
  }

  private mapJobRow(r: any): ProcessingJob {
    return {
      id: r.id,
      batchId: r.batch_id,
      organizationId: r.organization_id,
      fileName: r.file_name,
      filePath: r.file_path,
      fileHash: r.file_hash,
      fileSize: Number(r.file_size || 0),
      mimeType: r.mime_type,
      status: r.status,
      attempts: Number(r.attempts || 0),
      maxAttempts: Number(r.max_attempts || 5),
      nextRunAt: r.next_run_at,
      lockedBy: r.locked_by,
      lockedAt: r.locked_at,
      errorMessage: r.error_message,
      candidateId: r.candidate_id,
      processingTimeMs: r.processing_time_ms !== null ? Number(r.processing_time_ms) : null,
      tokensUsed: Number(r.tokens_used || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  private mapCandidateRow(r: any): ParsedCandidate {
    const parseJson = <T>(v: any, fallback: T): T => {
      if (v === null || v === undefined) return fallback;
      if (typeof v === 'string') {
        try {
          return JSON.parse(v) as T;
        } catch {
          return fallback;
        }
      }
      return v as T;
    };
    return {
      id: r.id,
      resumeId: r.resume_id,
      batchId: r.batch_id || undefined,
      organizationId: r.organization_id,
      fullName: r.full_name,
      email: r.email || undefined,
      phone: r.phone || undefined,
      location: r.location || undefined,
      summary: r.summary || undefined,
      skills: parseJson(r.skills, []),
      education: parseJson(r.education, []),
      experience: parseJson(r.experience, []),
      totalExperienceYears: Number(r.total_experience_years || 0),
      projects: parseJson(r.projects, []),
      certifications: parseJson(r.certifications, []),
      achievements: parseJson(r.achievements, []),
      rawText: r.raw_text,
      fileHash: r.file_hash,
      fileName: r.file_name,
      fileType: r.file_type,
      createdAt: r.created_at,
    };
  }
}

export const db = new DatabaseService();
