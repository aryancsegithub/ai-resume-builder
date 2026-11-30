export type UserRole = 'admin' | 'recruiter' | 'candidate';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  organizationId: string;
  createdAt: string;
}

export type JobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'retrying'
  | 'duplicate';

export type ResumeSectionName =
  | 'personal_info'
  | 'professional_summary'
  | 'technical_skills'
  | 'work_experience'
  | 'projects'
  | 'education'
  | 'certifications'
  | 'achievements'
  | 'other';

export interface WorkExperienceItem {
  company: string;
  role: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  current?: boolean;
  bullets: string[];
}

export interface EducationItem {
  institution: string;
  degree: string;
  fieldOfStudy?: string;
  graduationYear?: string;
  gpa?: string;
}

export interface ProjectItem {
  name: string;
  description: string;
  technologies?: string[];
  link?: string;
}

export interface ResumeData {
  id?: string;
  userId?: string;
  organizationId?: string;
  title?: string;
  template?: 'modern' | 'classic' | 'minimal' | 'executive';
  fullName: string;
  email: string;
  phone?: string;
  location?: string;
  linkedin?: string;
  github?: string;
  website?: string;
  summary: string;
  skills: string[];
  experience: WorkExperienceItem[];
  education: EducationItem[];
  projects: ProjectItem[];
  certifications: string[];
  achievements: string[];
  updatedAt?: string;
}

export interface ParsedCandidate {
  id: string;
  resumeId: string;
  batchId?: string;
  organizationId: string;
  fullName: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  skills: string[];
  education: EducationItem[];
  experience: WorkExperienceItem[];
  totalExperienceYears: number;
  projects: ProjectItem[];
  certifications: string[];
  achievements: string[];
  rawText: string;
  fileHash: string;
  fileName: string;
  fileType: string;
  createdAt: string;
}

export interface BulkBatch {
  id: string;
  organizationId: string;
  createdBy: string;
  name: string;
  totalFiles: number;
  completedCount: number;
  queuedCount: number;
  processingCount: number;
  failedCount: number;
  retryingCount: number;
  duplicateCount: number;
  status: 'queued' | 'processing' | 'completed' | 'completed_with_errors';
  startedAt: string;
  completedAt?: string;
  updatedAt: string;
}

export interface ProcessingJob {
  id: string;
  batchId: string;
  organizationId: string;
  fileName: string;
  filePath: string;
  fileHash: string;
  fileSize: number;
  mimeType: string;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  lockedBy?: string | null;
  lockedAt?: string | null;
  errorMessage?: string | null;
  candidateId?: string | null;
  processingTimeMs?: number | null;
  tokensUsed?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ResumeChunk {
  id: string;
  candidateId: string;
  resumeId: string;
  organizationId: string;
  section: ResumeSectionName;
  pageNumber: number;
  chunkIndex: number;
  content: string;
  embedding: number[];
  tokenEstimate: number;
  createdAt: string;
}

export interface ATSAnalysisResult {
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

export interface QuotaSnapshot {
  model: string;
  embeddingModel: string;
  rpmLimit: number;
  rpmUsed: number;
  rpmRemaining: number;
  rpdLimit: number;
  rpdUsed: number;
  rpdRemaining: number;
  tpmLimit: number;
  tpmUsed: number;
  tpmRemaining: number;
  embeddingRpmLimit: number;
  embeddingRpmUsed: number;
  embeddingRpdLimit: number;
  embeddingRpdUsed: number;
  windowResetAt: string;
  dailyResetAt: string;
  isRateLimited: boolean;
  backoffUntil?: string | null;
}
