import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { config } from '../src/config/env';
import { db } from '../src/db/database';
import { atsService } from '../src/services/atsService';
import { generateResumeDocxBuffer, generateResumePdfBuffer } from '../src/services/exportService';
import { geminiService, localDeterministicEmbedding } from '../src/services/geminiService';
import { quotaManager } from '../src/services/quotaManager';
import { ragService } from '../src/services/ragService';
import { bulkWorker } from '../src/workers/bulkWorker';

let tmpDir: string;
let orgId: string;
let userId: string;

function createTempResumeFile(name: string, content: string | Buffer): string {
  const filePath = path.join(tmpDir, name);
  fs.writeFileSync(filePath, content);
  return filePath;
}

describe('AI Resume Platform — Full 13-Point Integration Suite', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-resume-test-'));
    await db.init();
    orgId = await db.ensureDefaultOrg('Test Org');
    const user = await db.createUser({
      email: `tester-${Date.now()}@example.com`,
      passwordHash: 'hash',
      name: 'Test Runner',
      role: 'admin',
      organizationId: orgId,
    });
    userId = user.id;
  });

  after(async () => {
    bulkWorker.stop();
    geminiService.setCustomClient(null);
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1-5. Accepts 50 resumes with simulated quota=20/window, dispatches only 20, leaves 30 queued, and continues in next window', async () => {
    let dispatchedCalls = 0;
    quotaManager.reset();
    quotaManager.updateLimits({
      rpmLimit: 20,
      rpdLimit: 1000,
      tpmLimit: 1_000_000,
      windowMs: 600, // 600ms window so we can test automatic continuation across windows quickly
    });

    geminiService.setCustomClient({
      async generateContent(prompt: string) {
        dispatchedCalls += 1;
        const nameMatch = prompt.match(/Candidate Name:\s*(.+)/);
        const fullName = nameMatch ? nameMatch[1].trim() : `Candidate ${dispatchedCalls}`;
        return {
          text: JSON.stringify({
            fullName,
            email: `cand${dispatchedCalls}@example.com`,
            skills: ['TypeScript', 'PostgreSQL', 'Node.js'],
            totalExperienceYears: 4,
            summary: 'Experienced backend engineer.',
            education: [],
            experience: [],
            projects: [],
            certifications: [],
            achievements: [],
          }),
          tokensUsed: 300,
        };
      },
      async embedContent(text: string) {
        return { embedding: localDeterministicEmbedding(text), tokensUsed: 50 };
      },
    });

    config.bulk.batchSize = 20;
    config.bulk.workerConcurrency = 5;

    const files = Array.from({ length: 50 }, (_, i) => {
      const content = `Candidate Name: Engineer ${i + 1}\nEmail: eng${i + 1}@example.com\nSummary: Senior TypeScript & PostgreSQL engineer with 4 years of experience.\nSkills: TypeScript, PostgreSQL, Node.js, React`;
      return {
        fileName: `resume_${i + 1}.txt`,
        filePath: createTempResumeFile(`resume_50_${i + 1}.txt`, content),
        fileSize: Buffer.byteLength(content),
        mimeType: 'text/plain',
      };
    });

    const { batch } = await bulkWorker.enqueueBatch(orgId, userId, 'Quota-20 Batch of 50', files);
    assert.equal(batch.totalFiles, 50, 'All 50 uploads must be accepted');

    // Run ticks within the first 600ms window
    for (let i = 0; i < 6; i++) {
      await bulkWorker.tick();
    }

    const midBatch = await db.getBatch(batch.id);
    assert.ok(midBatch);
    assert.equal(dispatchedCalls, 20, 'Only 20 requests should be dispatched in the first quota window');
    assert.equal(midBatch.completedCount, 20, '20 jobs should be completed in window 1');
    assert.equal(midBatch.queuedCount, 30, '30 jobs must remain queued for subsequent windows');

    // Wait for window 2 and window 3 to open and drain remaining 30 jobs automatically
    await new Promise((r) => setTimeout(r, 700));
    for (let i = 0; i < 6; i++) {
      await bulkWorker.tick();
    }
    await new Promise((r) => setTimeout(r, 700));
    for (let i = 0; i < 6; i++) {
      await bulkWorker.tick();
    }

    const finalBatch = await db.getBatch(batch.id);
    assert.ok(finalBatch);
    assert.equal(finalBatch.completedCount, 50, 'All 50 resumes should complete across subsequent quota windows');
    assert.equal(finalBatch.queuedCount, 0);
  });

  it('6. Accepts and processes 100 and 500 resume batches', async () => {
    geminiService.setCustomClient(null); // Use fast deterministic parser for high-volume batch test
    config.bulk.batchSize = 100;
    config.bulk.workerConcurrency = 25;

    const makeFiles = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => {
        const content = `Candidate ${prefix} ${i + 1}\nEmail: ${prefix}${i + 1}@example.com\nSkills: Python, FastAPI, Docker, pgvector`;
        return {
          fileName: `${prefix}_${i + 1}.txt`,
          filePath: createTempResumeFile(`${prefix}_${i + 1}.txt`, content),
          fileSize: Buffer.byteLength(content),
          mimeType: 'text/plain',
        };
      });

    const b100 = await bulkWorker.enqueueBatch(orgId, userId, 'Batch 100', makeFiles(100, 'b100'));
    assert.equal(b100.batch.totalFiles, 100);
    while (((await db.getBatch(b100.batch.id))?.queuedCount || 0) > 0) {
      await bulkWorker.tick();
    }
    const done100 = await db.getBatch(b100.batch.id);
    assert.equal(done100?.completedCount, 100);

    const b500 = await bulkWorker.enqueueBatch(orgId, userId, 'Batch 500', makeFiles(500, 'b500'));
    assert.equal(b500.batch.totalFiles, 500);
    while (((await db.getBatch(b500.batch.id))?.queuedCount || 0) > 0) {
      await bulkWorker.tick();
    }
    const done500 = await db.getBatch(b500.batch.id);
    assert.equal(done500?.completedCount, 500);
  });

  it('7. Handles HTTP 429 responses with exponential backoff and retries successfully', async () => {
    quotaManager.reset();
    quotaManager.updateLimits({ rpmLimit: 50, windowMs: 60_000 });
    config.bulk.baseRetryDelayMs = 50;

    let attempts = 0;
    geminiService.setCustomClient({
      async generateContent() {
        attempts += 1;
        if (attempts === 1) {
          const err: any = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          err.retryAfterMs = 50;
          throw err;
        }
        return {
          text: JSON.stringify({
            fullName: 'Retry Success Candidate',
            skills: ['Go', 'Kubernetes'],
            totalExperienceYears: 5,
            education: [],
            experience: [],
            projects: [],
            certifications: [],
            achievements: [],
          }),
          tokensUsed: 200,
        };
      },
      async embedContent(text: string) {
        return { embedding: localDeterministicEmbedding(text), tokensUsed: 40 };
      },
    });

    const content = 'Retry Candidate\nEmail: retry@example.com\nSkills: Go, Kubernetes\nExperience: 5 years';
    const { batch } = await bulkWorker.enqueueBatch(orgId, userId, '429 Retry Batch', [
      {
        fileName: 'retry.txt',
        filePath: createTempResumeFile('retry_429.txt', content),
        fileSize: Buffer.byteLength(content),
        mimeType: 'text/plain',
      },
    ]);

    await bulkWorker.tick(); // Hits 429 -> moves to retrying
    const retryingState = await db.getBatch(batch.id);
    assert.equal(retryingState?.retryingCount, 1);

    await new Promise((r) => setTimeout(r, 120));
    await bulkWorker.tick(); // Retries and succeeds
    const completedState = await db.getBatch(batch.id);
    assert.equal(completedState?.completedCount, 1);
  });

  it('8-9. Detects duplicate resume uploads and isolates corrupted files', async () => {
    geminiService.setCustomClient(null);
    const dupContent = 'Unique Candidate For Dup Test\nEmail: dup@example.com\nSkills: React, TypeScript';
    const f1 = createTempResumeFile('dup1.txt', dupContent);
    const f2 = createTempResumeFile('dup2.txt', dupContent);
    const badPdf = createTempResumeFile('corrupted.pdf', Buffer.from('NOT_A_REAL_PDF_HEADER'));

    const { batch } = await bulkWorker.enqueueBatch(orgId, userId, 'Dup & Corrupted Batch', [
      { fileName: 'dup1.txt', filePath: f1, fileSize: dupContent.length, mimeType: 'text/plain' },
      { fileName: 'dup2.txt', filePath: f2, fileSize: dupContent.length, mimeType: 'text/plain' },
      { fileName: 'corrupted.pdf', filePath: badPdf, fileSize: 21, mimeType: 'application/pdf' },
    ]);

    await bulkWorker.tick();
    await bulkWorker.tick();

    const final = await db.getBatch(batch.id);
    assert.equal(final?.completedCount, 1);
    assert.equal(final?.duplicateCount, 1);
    assert.equal(final?.failedCount, 1);
  });

  it('10. Recovers interrupted processing jobs after worker restart', async () => {
    const content = 'Recovered Candidate\nEmail: recover@example.com\nSkills: Rust, PostgreSQL';
    const { batch, jobs } = await bulkWorker.enqueueBatch(orgId, userId, 'Recovery Batch', [
      {
        fileName: 'recover.txt',
        filePath: createTempResumeFile('recover.txt', content),
        fileSize: content.length,
        mimeType: 'text/plain',
      },
    ]);

    // Simulate a crash while job is mid-processing
    await db.updateJob(jobs[0].id, {
      status: 'processing',
      lockedBy: 'crashed-worker',
      lockedAt: new Date(Date.now() - 300_000).toISOString(),
    });

    const recovered = await db.recoverStaleProcessingJobs(0);
    assert.ok(recovered >= 1, 'Stale processing job should be recovered');

    await bulkWorker.tick();
    const final = await db.getBatch(batch.id);
    assert.equal(final?.completedCount, 1);
  });

  it('11. Performs ATS analysis with estimate disclaimer and keyword matching', async () => {
    const resumeText = `
      Alex Rivera
      alex@example.com
      Professional Summary
      Senior Full-Stack Engineer with 6 years of experience in TypeScript, React, Node.js, and PostgreSQL.
      Technical Skills
      TypeScript, React, Node.js, PostgreSQL, Docker
      Work Experience
      Led backend migration reducing latency by 40%.
      Education
      B.S. Computer Science, 2018
    `;
    const jd = 'Looking for a Senior Engineer skilled in TypeScript, React, PostgreSQL, Kubernetes, and AWS.';

    const analysis = await atsService.analyze(orgId, resumeText, jd);
    assert.equal(analysis.isEstimate, true);
    assert.ok(analysis.disclaimer.toLowerCase().includes('estimate'));
    assert.ok(analysis.estimatedScore > 0 && analysis.estimatedScore <= 100);
    assert.ok(analysis.matchedKeywords.includes('typescript'));
    assert.ok(analysis.missingKeywords.includes('kubernetes'));
  });

  it('12. Performs RAG semantic candidate search across uploaded resumes', async () => {
    const results = await ragService.search(orgId, 'TypeScript PostgreSQL Node.js backend engineer', {
      topK: 10,
      includeAiSummary: false,
    });
    assert.ok(results.totalChunksSearched > 0);
    assert.ok(results.candidates.length > 0);
    assert.ok(results.candidates[0].matchedChunks.length > 0);
  });

  it('13. Saves resume and exports valid PDF and DOCX buffers', async () => {
    const saved = await db.saveResume(userId, orgId, {
      fullName: 'Jordan Taylor',
      email: 'jordan@example.com',
      summary: 'Staff Engineer specializing in distributed systems.',
      skills: ['TypeScript', 'PostgreSQL', 'pgvector'],
      experience: [
        {
          company: 'Acme Corp',
          role: 'Staff Engineer',
          startDate: '2021',
          current: true,
          bullets: ['Built scalable bulk ingestion pipeline.'],
        },
      ],
      education: [{ institution: 'MIT', degree: 'B.S.', fieldOfStudy: 'CS', graduationYear: '2018' }],
      projects: [],
      certifications: [],
      achievements: [],
    });
    assert.ok(saved.id);

    const pdfBuf = await generateResumePdfBuffer(saved);
    assert.ok(pdfBuf.subarray(0, 4).toString('ascii') === '%PDF', 'PDF buffer must start with %PDF');

    const docxBuf = await generateResumeDocxBuffer(saved);
    assert.ok(docxBuf.subarray(0, 2).toString('ascii') === 'PK', 'DOCX buffer must be a valid ZIP/PK archive');
  });
});
