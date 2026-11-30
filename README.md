# TalentForge AI — Resume Builder, ATS Checker, Bulk Parser & RAG Platform

A full-stack AI Resume Builder, ATS Resume Checker, Quota-Optimized Bulk Resume Parser, and RAG Candidate Search platform powered by Next.js, Node.js/Express, PostgreSQL + pgvector (with local SQLite fallback), Redis/BullMQ-compatible persistent queuing, and Google Gemini API.

## Architecture Overview

- **Frontend (`frontend/`)**: Next.js 15 App Router + TypeScript + Tailwind CSS
  - Landing Page with clearly labeled Sample Testimonials
  - Interactive AI Resume Builder (live preview, 4 ATS templates, auto-draft saving, AI polish/grammar/keyword suggestions, PDF & DOCX export)
  - ATS Resume Checker (PDF/DOCX/TXT upload or text paste, JD matching, section-wise breakdown, explicit estimate disclaimer)
  - Bulk Resume Upload & Live Processing Dashboard (50–500+ resumes, SSE real-time updates, job-level table, Gemini Quota Monitor)
  - RAG Candidate Search & JD Matching (vector similarity over section/page chunks, metadata filters, AI-grounded summaries)
- **Backend (`backend/`)**: Node.js + Express + TypeScript
  - **Centralized Quota Manager** (`src/services/quotaManager.ts`): Tracks RPM, RPD, TPM, and separate Embedding RPM/RPD; never hardcodes limits; supports exponential backoff + jitter on HTTP 429.
  - **Two-Level Chunking**:
    - *Batch-level*: `BulkProcessingWorker` (`src/workers/bulkWorker.ts`) dispatches jobs according to available API capacity and leaves remaining jobs persistently queued across quota windows.
    - *Document-level*: `documentParser.ts` uses `pdf-parse` / `mammoth` first, splits resumes into meaningful sections (`personal_info`, `professional_summary`, `technical_skills`, `work_experience`, `projects`, `education`, `certifications`, `achievements`) with page metadata, and combines sections into compact Gemini requests.
  - **RAG & Caching** (`src/services/ragService.ts`, `src/db/database.ts`): pgvector cosine similarity search (`<=>`) in PostgreSQL (and cosine similarity in SQLite local mode) + `analysis_cache` to prevent redundant Gemini calls.

## Quick Start (Local Development)

1. **Configure Environment**:
   ```bash
   cp .env.example .env
   # Set GEMINI_API_KEY in .env (optional: works in deterministic fallback mode without a key)
   ```

2. **Start PostgreSQL + pgvector & Redis (Optional for Production Mode)**:
   ```bash
   docker-compose up -d
   # Then set DATABASE_URL=postgresql://postgres:postgres@localhost:5432/ai_resume_builder in .env
   ```
   *(If `DATABASE_URL` is left empty, the backend automatically initializes a persistent SQLite database in `backend/data/app.db`.)*

3. **Run Backend**:
   ```bash
   cd backend
   npm install
   npm run migrate
   npm run dev
   ```

4. **Run Frontend**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Running Tests

```bash
cd backend
npx tsx --test tests/platform.test.ts
```
