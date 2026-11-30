import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse';
import { v4 as uuidv4 } from 'uuid';
import { ParsedCandidate, ResumeChunk, ResumeSectionName } from '../types';
import { estimateTokens, geminiService, ParsedResumeOutput, ParsedResumeSchema } from './geminiService';

export interface ExtractedDocument {
  rawText: string;
  pageCount: number;
  fileType: 'pdf' | 'docx' | 'txt';
  sections: Array<{
    section: ResumeSectionName;
    pageNumber: number;
    content: string;
  }>;
}

const SECTION_PATTERNS: Array<{ section: ResumeSectionName; regex: RegExp }> = [
  { section: 'professional_summary', regex: /^(professional\s+summary|summary|profile|objective|about\s+me)\b/i },
  { section: 'technical_skills', regex: /^(technical\s+skills|skills|core\s+competencies|technologies|tech\s+stack)\b/i },
  { section: 'work_experience', regex: /^(work\s+experience|experience|employment\s+history|professional\s+experience)\b/i },
  { section: 'projects', regex: /^(projects|key\s+projects|personal\s+projects|selected\s+projects)\b/i },
  { section: 'education', regex: /^(education|academic\s+background|qualifications)\b/i },
  { section: 'certifications', regex: /^(certifications|licenses|certificates)\b/i },
  { section: 'achievements', regex: /^(achievements|awards|honors|publications)\b/i },
];

const KNOWN_SKILLS = [
  'JavaScript', 'TypeScript', 'Python', 'Java', 'C++', 'Go', 'Rust', 'SQL', 'PostgreSQL',
  'MySQL', 'MongoDB', 'Redis', 'React', 'Next.js', 'Node.js', 'Express', 'NestJS', 'Django',
  'FastAPI', 'Spring Boot', 'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'Terraform',
  'GraphQL', 'REST', 'Git', 'CI/CD', 'Machine Learning', 'NLP', 'RAG', 'pgvector', 'LLM',
  'Gemini', 'TensorFlow', 'PyTorch', 'Tailwind CSS', 'HTML', 'CSS', 'Linux', 'Microservices',
];

export function computeFileHash(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export async function extractTextFromFile(filePath: string, mimeType?: string, originalName?: string): Promise<ExtractedDocument> {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  const buffer = fs.readFileSync(filePath);
  if (buffer.length === 0) {
    throw new Error('Corrupted or empty file (0 bytes)');
  }

  const ext = path.extname(originalName || filePath).toLowerCase();
  let rawText = '';
  let pageCount = 1;
  let fileType: 'pdf' | 'docx' | 'txt' = 'txt';

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    fileType = 'pdf';
    if (!buffer.subarray(0, 5).toString('ascii').startsWith('%PDF')) {
      throw new Error('Corrupted PDF file: missing %PDF header');
    }
    const parsed = await pdfParse(buffer);
    rawText = (parsed.text || '').trim();
    pageCount = parsed.numpages || 1;
  } else if (ext === '.docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    fileType = 'docx';
    const result = await mammoth.extractRawText({ buffer });
    rawText = (result.value || '').trim();
  } else if (ext === '.txt' || mimeType?.startsWith('text/')) {
    fileType = 'txt';
    // Reject binary garbage masquerading as .txt
    const sample = buffer.subarray(0, Math.min(buffer.length, 512));
    if (sample.includes(0)) {
      throw new Error('Corrupted TXT file: binary null bytes detected');
    }
    rawText = buffer.toString('utf-8').trim();
  } else {
    throw new Error(`Unsupported file format: ${ext || mimeType}`);
  }

  if (!rawText || rawText.length < 20) {
    throw new Error('Could not extract meaningful text from resume (file may be corrupted or image-only)');
  }

  const sections = splitIntoSections(rawText, pageCount);
  return { rawText, pageCount, fileType, sections };
}

/**
 * Document-level chunking: splits resume text into meaningful sections
 * and subdivides overly long sections into bounded chunks (~1800 chars each).
 */
export function splitIntoSections(
  rawText: string,
  totalPages = 1
): Array<{ section: ResumeSectionName; pageNumber: number; content: string }> {
  const lines = rawText.split(/\r?\n/);
  const blocks: Array<{ section: ResumeSectionName; lines: string[]; startLine: number }> = [];
  let currentSection: ResumeSectionName = 'personal_info';
  let currentLines: string[] = [];
  let startLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const matched = SECTION_PATTERNS.find((p) => p.regex.test(trimmed));
    if (matched && trimmed.length < 60) {
      if (currentLines.join('\n').trim()) {
        blocks.push({ section: currentSection, lines: currentLines, startLine });
      }
      currentSection = matched.section;
      currentLines = [trimmed];
      startLine = i;
    } else {
      currentLines.push(lines[i]);
    }
  }
  if (currentLines.join('\n').trim()) {
    blocks.push({ section: currentSection, lines: currentLines, startLine });
  }

  const totalLines = Math.max(1, lines.length);
  const chunks: Array<{ section: ResumeSectionName; pageNumber: number; content: string }> = [];
  const maxChunkChars = 1800;

  for (const b of blocks) {
    const text = b.lines.join('\n').trim();
    if (!text) continue;
    const approxPage = Math.min(totalPages, Math.max(1, Math.ceil(((b.startLine + 1) / totalLines) * totalPages)));

    if (text.length <= maxChunkChars) {
      chunks.push({ section: b.section, pageNumber: approxPage, content: text });
    } else {
      // Split long section on paragraph/line boundaries
      let cursor = 0;
      while (cursor < text.length) {
        let end = Math.min(text.length, cursor + maxChunkChars);
        if (end < text.length) {
          const nl = text.lastIndexOf('\n', end);
          if (nl > cursor + 400) end = nl;
        }
        const slice = text.slice(cursor, end).trim();
        if (slice) {
          chunks.push({ section: b.section, pageNumber: approxPage, content: slice });
        }
        cursor = end;
      }
    }
  }

  return chunks;
}

/**
 * Deterministic baseline extraction (zero AI cost) used before Gemini
 * and as a reliable fallback when Gemini is not configured.
 */
export function deterministicExtractCandidate(rawText: string): ParsedResumeOutput {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const emailMatch = rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = rawText.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)?\d{3}[\s.-]?\d{4}/);
  const expYearsMatch = rawText.match(/(\d+(?:\.\d+)?)\+?\s+years?\s+(?:of\s+)?experience/i);

  const firstLine = lines[0] || 'Unknown Candidate';
  const fullName =
    firstLine.length <= 60 && !firstLine.includes('@') && !/\d{4}/.test(firstLine)
      ? firstLine.replace(/^name:\s*/i, '').trim()
      : 'Unknown Candidate';

  const lower = rawText.toLowerCase();
  const skills = KNOWN_SKILLS.filter((s) => {
    const escaped = s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(lower);
  });

  const sections = splitIntoSections(rawText, 1);
  const summarySec = sections.find((s) => s.section === 'professional_summary');
  const expSec = sections.filter((s) => s.section === 'work_experience');
  const eduSec = sections.filter((s) => s.section === 'education');
  const certSec = sections.filter((s) => s.section === 'certifications');
  const achSec = sections.filter((s) => s.section === 'achievements');

  return {
    fullName,
    email: emailMatch ? emailMatch[0] : null,
    phone: phoneMatch ? phoneMatch[0] : null,
    location: null,
    summary: summarySec ? summarySec.content.replace(/^professional\s+summary\s*/i, '').trim().slice(0, 500) : null,
    skills,
    totalExperienceYears: expYearsMatch ? parseFloat(expYearsMatch[1]) : expSec.length > 0 ? 2 : 0,
    education: eduSec.map((e) => ({
      institution: e.content.split('\n')[1] || e.content.slice(0, 80),
      degree: e.content.split('\n')[0] || 'Degree',
      fieldOfStudy: null,
      graduationYear: (e.content.match(/\b(19|20)\d{2}\b/) || [])[0] || null,
      gpa: null,
    })),
    experience: expSec.map((e) => ({
      company: e.content.split('\n')[1] || 'Company',
      role: e.content.split('\n')[0] || 'Role',
      location: null,
      startDate: null,
      endDate: null,
      current: /present|current/i.test(e.content),
      bullets: e.content
        .split('\n')
        .filter((l) => l.startsWith('-') || l.startsWith('•'))
        .map((l) => l.replace(/^[-•]\s*/, '').trim())
        .slice(0, 8),
    })),
    projects: [],
    certifications: certSec.flatMap((c) =>
      c.content
        .split('\n')
        .slice(1)
        .map((l) => l.replace(/^[-•]\s*/, '').trim())
        .filter(Boolean)
    ),
    achievements: achSec.flatMap((a) =>
      a.content
        .split('\n')
        .slice(1)
        .map((l) => l.replace(/^[-•]\s*/, '').trim())
        .filter(Boolean)
    ),
  };
}

/**
 * Combines relevant extracted sections into a single structured Gemini request
 * (never firing separate requests per tiny section).
 */
export async function parseResumeWithAI(
  extracted: ExtractedDocument,
  organizationId: string
): Promise<{ parsed: ParsedResumeOutput; tokensUsed: number }> {
  const baseline = deterministicExtractCandidate(extracted.rawText);

  if (!geminiService.isLiveConfigured()) {
    return { parsed: baseline, tokensUsed: 0 };
  }

  // Combine sections into one compact, structured prompt (bounded to ~12,000 chars)
  const combinedSections = extracted.sections
    .map((s) => `[SECTION: ${s.section.toUpperCase()} | Page ${s.pageNumber}]\n${s.content}`)
    .join('\n\n')
    .slice(0, 12000);

  const prompt = `You are a precise resume parser. Extract structured candidate information strictly from the provided resume text.
NEVER invent or fabricate qualifications, companies, dates, or skills not present in the text.
Return JSON matching this exact structure:
{
  "fullName": string,
  "email": string | null,
  "phone": string | null,
  "location": string | null,
  "summary": string | null,
  "skills": string[],
  "totalExperienceYears": number,
  "education": [{ "institution": string, "degree": string, "fieldOfStudy": string | null, "graduationYear": string | null, "gpa": string | null }],
  "experience": [{ "company": string, "role": string, "location": string | null, "startDate": string | null, "endDate": string | null, "current": boolean, "bullets": string[] }],
  "projects": [{ "name": string, "description": string, "technologies": string[], "link": string | null }],
  "certifications": string[],
  "achievements": string[]
}

RESUME TEXT:
${combinedSections}`;

  const { data, tokensUsed } = await geminiService.generateJson(
    prompt,
    ParsedResumeSchema,
    'bulk_resume_parse',
    organizationId
  );

  // Merge deterministic email/phone/skills if AI omitted them
  const mergedSkills = Array.from(new Set([...(data.skills || []), ...baseline.skills]));
  return {
    parsed: {
      ...data,
      email: data.email || baseline.email,
      phone: data.phone || baseline.phone,
      skills: mergedSkills,
    },
    tokensUsed,
  };
}

export async function buildResumeChunksWithEmbeddings(
  candidate: ParsedCandidate,
  extracted: ExtractedDocument
): Promise<ResumeChunk[]> {
  const now = new Date().toISOString();
  const chunks: ResumeChunk[] = [];

  for (let i = 0; i < extracted.sections.length; i++) {
    const sec = extracted.sections[i];
    const { embedding } = await geminiService.embedText(
      `Candidate: ${candidate.fullName}\nSection: ${sec.section}\n${sec.content}`,
      'embed_resume_chunk',
      candidate.organizationId
    );
    chunks.push({
      id: uuidv4(),
      candidateId: candidate.id,
      resumeId: candidate.resumeId,
      organizationId: candidate.organizationId,
      section: sec.section,
      pageNumber: sec.pageNumber,
      chunkIndex: i,
      content: sec.content,
      embedding,
      tokenEstimate: estimateTokens(sec.content),
      createdAt: now,
    });
  }

  return chunks;
}
