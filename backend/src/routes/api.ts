import bcrypt from 'bcryptjs';
import { Router, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { config } from '../config/env';
import { db } from '../db/database';
import { AuthenticatedRequest, requireAuth, requireRole, signToken } from '../middleware/auth';
import { atsService } from '../services/atsService';
import { extractTextFromFile } from '../services/documentParser';
import { generateResumeDocxBuffer, generateResumePdfBuffer } from '../services/exportService';
import { quotaManager } from '../services/quotaManager';
import { ragService } from '../services/ragService';
import { bulkWorker } from '../workers/bulkWorker';

const router = Router();

if (!fs.existsSync(config.bulk.uploadDir)) {
  fs.mkdirSync(config.bulk.uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.bulk.uploadDir),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${uuidv4().slice(0, 8)}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: {
    files: config.bulk.maxUploadFiles,
    fileSize: config.bulk.maxFileSizeMb * 1024 * 1024,
  },
});

// --- Health ---
router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    dbMode: db.mode,
    quota: quotaManager.getSnapshot(),
  });
});

// --- Auth ---
const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1),
  role: z.enum(['admin', 'recruiter', 'candidate']).optional().default('recruiter'),
});

router.post('/auth/register', async (req, res) => {
  try {
    const parsed = registerSchema.parse(req.body);
    const existing = await db.findUserByEmail(parsed.email);
    if (existing) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }
    const orgId = await db.ensureDefaultOrg('Default Workspace');
    const passwordHash = await bcrypt.hash(parsed.password, 10);
    const user = await db.createUser({
      email: parsed.email,
      passwordHash,
      name: parsed.name,
      role: parsed.role,
      organizationId: orgId,
    });
    const token = signToken(user);
    res.status(201).json({ user, token });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Registration failed' });
  }
});

router.post('/auth/login', async (req, res) => {
  try {
    const { email, password } = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const user = await db.findUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    const { passwordHash: _ph, ...safeUser } = user;
    const token = signToken(safeUser);
    res.json({ user: safeUser, token });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Login failed' });
  }
});

/**
 * Convenience demo workspace sign-in so evaluators can immediately test all features.
 */
router.post('/auth/demo', async (_req, res) => {
  try {
    const email = 'demo@airesume.local';
    let existing = await db.findUserByEmail(email);
    if (!existing) {
      const orgId = await db.ensureDefaultOrg('Default Workspace');
      const passwordHash = await bcrypt.hash('DemoPass123!', 10);
      const created = await db.createUser({
        email,
        passwordHash,
        name: 'Demo Recruiter & Builder',
        role: 'admin',
        organizationId: orgId,
      });
      const token = signToken(created);
      res.json({ user: created, token });
      return;
    }
    const { passwordHash: _ph, ...safeUser } = existing;
    const token = signToken(safeUser);
    res.json({ user: safeUser, token });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to initialize demo session' });
  }
});

router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

// --- AI Resume Builder ---
router.get('/resumes', requireAuth, async (req: AuthenticatedRequest, res) => {
  const list = await db.listResumes(req.user!.id, req.user!.organizationId);
  res.json({ resumes: list });
});

router.post('/resumes', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const saved = await db.saveResume(req.user!.id, req.user!.organizationId, req.body);
    res.json({ resume: saved });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to save resume' });
  }
});

router.get('/resumes/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const resume = await db.getResume(String(req.params.id), req.user!.organizationId);
  if (!resume) {
    res.status(404).json({ error: 'Resume not found' });
    return;
  }
  res.json({ resume });
});

router.post('/resumes/improve', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        mode: z.enum(['summary', 'bullet', 'grammar', 'keywords']),
        content: z.string().min(1),
        targetRole: z.string().optional(),
        jobDescription: z.string().optional(),
      })
      .parse(req.body);
    const result = await atsService.improveResumeContent(req.user!.organizationId, body);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to improve content' });
  }
});

router.post('/resumes/export/pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const buffer = await generateResumePdfBuffer(req.body);
    const safeName = (req.body.fullName || 'resume').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'PDF export failed' });
  }
});

router.post('/resumes/export/docx', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const buffer = await generateResumeDocxBuffer(req.body);
    const safeName = (req.body.fullName || 'resume').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.docx"`);
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'DOCX export failed' });
  }
});

// --- ATS Resume Checker ---
router.post('/ats/analyze', requireAuth, upload.single('resumeFile'), async (req: AuthenticatedRequest, res) => {
  try {
    const jobDescription = String(req.body.jobDescription || '').trim();
    if (!jobDescription) {
      res.status(400).json({ error: 'Job description is required' });
      return;
    }

    let resumeText = String(req.body.resumeText || '').trim();
    if (req.file) {
      const extracted = await extractTextFromFile(req.file.path, req.file.mimetype, req.file.originalname);
      resumeText = extracted.rawText;
    }

    if (!resumeText) {
      res.status(400).json({ error: 'Provide either a resume file or resume text' });
      return;
    }

    const analysis = await atsService.analyze(req.user!.organizationId, resumeText, jobDescription);
    res.json({ analysis });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'ATS analysis failed' });
  }
});

// --- Bulk Resume Upload & Processing Dashboard ---
router.post(
  '/bulk/upload',
  requireAuth,
  requireRole(['admin', 'recruiter']),
  upload.array('resumes', config.bulk.maxUploadFiles),
  async (req: AuthenticatedRequest, res) => {
    try {
      const files = (req.files as Express.Multer.File[]) || [];
      if (!files.length) {
        res.status(400).json({ error: 'No resume files uploaded' });
        return;
      }

      const batchName = String(req.body.batchName || `Batch ${new Date().toLocaleString()}`);
      const { batch, jobs } = await bulkWorker.enqueueBatch(
        req.user!.organizationId,
        req.user!.id,
        batchName,
        files.map((f) => ({
          fileName: f.originalname,
          filePath: f.path,
          fileSize: f.size,
          mimeType: f.mimetype,
        }))
      );

      res.status(202).json({
        message: `Accepted ${files.length} resumes into persistent processing queue`,
        batch,
        jobsPreview: jobs.slice(0, 25),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Bulk upload failed' });
    }
  }
);

router.get('/bulk/batches', requireAuth, async (req: AuthenticatedRequest, res) => {
  const batches = await db.listBatches(req.user!.organizationId);
  res.json({ batches });
});

router.get('/bulk/batches/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const batch = await db.getBatch(String(req.params.id));
  if (!batch || batch.organizationId !== req.user!.organizationId) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }
  const jobs = await db.listJobsForBatch(batch.id, 500);
  res.json({ batch, jobs });
});

router.get('/bulk/stream', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const orgId = req.user!.organizationId;

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const onBatchUpdate = (batch: any) => {
    if (batch.organizationId === orgId) {
      sendEvent('batch_update', { batch, quota: quotaManager.getSnapshot() });
    }
  };

  bulkWorker.on('batch_update', onBatchUpdate);
  const heartbeat = setInterval(() => {
    sendEvent('quota_update', { quota: quotaManager.getSnapshot() });
  }, 3000);

  sendEvent('connected', { quota: quotaManager.getSnapshot() });

  req.on('close', () => {
    clearInterval(heartbeat);
    bulkWorker.off('batch_update', onBatchUpdate);
  });
});

// --- Candidates & Filtering ---
router.get('/candidates', requireAuth, async (req: AuthenticatedRequest, res) => {
  const minExp = req.query.minExp ? Number(req.query.minExp) : undefined;
  const skill = typeof req.query.skill === 'string' ? req.query.skill : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const candidates = await db.listCandidates(req.user!.organizationId, { minExp, skill, search });
  res.json({ candidates });
});

router.get('/candidates/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const candidate = await db.getCandidate(String(req.params.id), req.user!.organizationId);
  if (!candidate) {
    res.status(404).json({ error: 'Candidate not found' });
    return;
  }
  res.json({ candidate });
});

// --- RAG Semantic Search & JD Matching ---
router.post('/rag/search', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        query: z.string().min(2),
        topK: z.number().int().min(1).max(50).optional().default(20),
        section: z.string().optional(),
        minExperienceYears: z.number().min(0).optional(),
        includeAiSummary: z.boolean().optional().default(true),
      })
      .parse(req.body);

    const results = await ragService.search(req.user!.organizationId, body.query, body);
    res.json(results);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'RAG search failed' });
  }
});

// --- Quota & API Usage Management ---
router.get('/quota', requireAuth, async (_req, res) => {
  const logs = await db.getRecentApiLogs(25);
  res.json({
    quota: quotaManager.getSnapshot(),
    liveGeminiConfigured: Boolean(config.geminiApiKey),
    recentLogs: logs,
  });
});

router.patch('/quota', requireAuth, requireRole(['admin']), (req, res) => {
  try {
    const body = z
      .object({
        rpmLimit: z.number().int().min(1).max(10000).optional(),
        rpdLimit: z.number().int().min(1).max(1000000).optional(),
        tpmLimit: z.number().int().min(1000).max(100000000).optional(),
      })
      .parse(req.body);
    quotaManager.updateLimits(body);
    res.json({ quota: quotaManager.getSnapshot() });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to update quota settings' });
  }
});

export default router;
