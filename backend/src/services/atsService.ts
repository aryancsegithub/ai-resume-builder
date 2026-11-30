import crypto from 'crypto';
import { z } from 'zod';
import { db } from '../db/database';
import { ATSAnalysisResult } from '../types';
import { geminiService } from './geminiService';

const ATS_DISCLAIMER =
  'ATS compatibility scores are estimates based on keyword alignment, section structure, and formatting heuristics—not guaranteed outcomes from any specific employer ATS.';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'will', 'your', 'about',
  'into', 'more', 'other', 'their', 'which', 'would', 'should', 'could', 'there', 'where',
  'work', 'working', 'team', 'years', 'year', 'experience', 'role', 'ability', 'strong',
  'using', 'build', 'building', 'including', 'skills', 'required', 'preferred', 'plus',
]);

const ATSGeminiSchema = z.object({
  estimatedScore: z.number().min(0).max(100),
  strengths: z.array(z.string()).default([]),
  weaknesses: z.array(z.string()).default([]),
  recommendations: z.array(z.string()).default([]),
  parsingIssues: z.array(z.string()).default([]),
  sectionAnalysis: z
    .array(
      z.object({
        section: z.string(),
        score: z.number().min(0).max(100),
        status: z.enum(['strong', 'needs_improvement', 'missing']),
        feedback: z.string(),
      })
    )
    .default([]),
});

function extractKeywords(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

  const counts = new Map<string, number>();
  for (const t of tokens) {
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 35)
    .map(([k]) => k);
}

export class AtsService {
  public async analyze(
    organizationId: string,
    resumeText: string,
    jobDescription: string
  ): Promise<ATSAnalysisResult> {
    const cacheKey = crypto
      .createHash('sha256')
      .update(`ats:${organizationId}:${resumeText}:${jobDescription}`)
      .digest('hex');

    const cached = await db.getCachedAnalysis<ATSAnalysisResult>(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }

    const jdKeywords = extractKeywords(jobDescription);
    const resumeLower = resumeText.toLowerCase();
    const matchedKeywords = jdKeywords.filter((kw) => resumeLower.includes(kw));
    const missingKeywords = jdKeywords.filter((kw) => !resumeLower.includes(kw)).slice(0, 15);

    const keywordMatchPercentage =
      jdKeywords.length > 0 ? Math.round((matchedKeywords.length / jdKeywords.length) * 100) : 70;

    // Section detection
    const hasSummary = /(summary|profile|objective)/i.test(resumeText);
    const hasSkills = /(skills|technologies|competencies)/i.test(resumeText);
    const hasExperience = /(experience|employment|work history)/i.test(resumeText);
    const hasEducation = /(education|university|bachelor|master|degree)/i.test(resumeText);
    const hasAchievements = /\d+%|\$\d+|\b(increased|reduced|improved|led|launched|built)\b/i.test(resumeText);

    const parsingIssues: string[] = [];
    if (resumeText.length < 300) parsingIssues.push('Resume text is very short; ATS may lack sufficient context.');
    if (!/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(resumeText)) {
      parsingIssues.push('No standard email address detected.');
    }
    if (/[│┃┆┇┊┋]/.test(resumeText)) {
      parsingIssues.push('Table/box-drawing characters detected; multi-column tables can confuse legacy ATS parsers.');
    }

    const wordCount = resumeText.split(/\s+/).filter(Boolean).length;
    const readabilityScore = Math.min(100, Math.max(40, wordCount >= 250 && wordCount <= 1100 ? 88 : 68));

    const sectionAnalysis: ATSAnalysisResult['sectionAnalysis'] = [
      {
        section: 'Professional Summary',
        score: hasSummary ? 85 : 30,
        status: hasSummary ? 'strong' : 'missing',
        feedback: hasSummary
          ? 'Summary section is present.'
          : 'Add a concise 2–3 sentence professional summary tailored to the target role.',
      },
      {
        section: 'Technical Skills',
        score: hasSkills ? Math.min(95, 50 + Math.round(keywordMatchPercentage * 0.45)) : 25,
        status: hasSkills ? (keywordMatchPercentage >= 50 ? 'strong' : 'needs_improvement') : 'missing',
        feedback: hasSkills
          ? `Skills section detected (${keywordMatchPercentage}% keyword overlap with JD).`
          : 'Add a dedicated Skills section with relevant tools and technologies.',
      },
      {
        section: 'Work Experience & Achievements',
        score: hasExperience ? (hasAchievements ? 90 : 68) : 20,
        status: hasExperience ? (hasAchievements ? 'strong' : 'needs_improvement') : 'missing',
        feedback: hasExperience
          ? hasAchievements
            ? 'Experience includes measurable impact and action verbs.'
            : 'Quantify achievements with metrics (%, $, latency, scale) to strengthen impact.'
          : 'Work experience section not clearly labeled.',
      },
      {
        section: 'Education',
        score: hasEducation ? 90 : 40,
        status: hasEducation ? 'strong' : 'needs_improvement',
        feedback: hasEducation ? 'Education details detected.' : 'Include degree, institution, and graduation year.',
      },
    ];

    const baselineScore = Math.round(
      keywordMatchPercentage * 0.45 +
        (sectionAnalysis.reduce((s, x) => s + x.score, 0) / sectionAnalysis.length) * 0.4 +
        readabilityScore * 0.15
    );

    let result: ATSAnalysisResult = {
      isEstimate: true,
      disclaimer: ATS_DISCLAIMER,
      estimatedScore: Math.min(98, Math.max(15, baselineScore)),
      keywordMatchPercentage,
      matchedKeywords,
      missingKeywords,
      strengths: [
        ...(keywordMatchPercentage >= 60 ? [`Strong keyword alignment (${keywordMatchPercentage}%).`] : []),
        ...(hasAchievements ? ['Includes quantified impact or action-oriented bullet points.'] : []),
        ...(parsingIssues.length === 0 ? ['Clean plain-text structure compatible with ATS parsing.'] : []),
      ],
      weaknesses: [
        ...(missingKeywords.length > 0
          ? [`Missing key terms from job description: ${missingKeywords.slice(0, 6).join(', ')}.`]
          : []),
        ...(!hasAchievements ? ['Limited quantified outcomes in experience bullets.'] : []),
      ],
      recommendations: [
        ...(missingKeywords.length > 0
          ? [`Incorporate relevant missing skills naturally where truthful: ${missingKeywords.slice(0, 8).join(', ')}.`]
          : []),
        'Use standard section headings (Professional Summary, Skills, Work Experience, Education).',
        'Avoid multi-column tables, text boxes, or embedded images.',
      ],
      sectionAnalysis,
      parsingIssues,
      readabilityScore,
    };

    if (geminiService.isLiveConfigured()) {
      try {
        const prompt = `Evaluate this resume against the job description as an ATS analyst.
Return JSON with: estimatedScore (0-100), strengths (string[]), weaknesses (string[]), recommendations (string[]), parsingIssues (string[]), sectionAnalysis ([{section, score, status: 'strong'|'needs_improvement'|'missing', feedback}]).

JOB DESCRIPTION:
${jobDescription.slice(0, 4000)}

RESUME:
${resumeText.slice(0, 6000)}`;
        const { data } = await geminiService.generateJson(prompt, ATSGeminiSchema, 'ats_analysis', organizationId);
        result = {
          ...result,
          estimatedScore: data.estimatedScore,
          strengths: data.strengths?.length ? data.strengths : result.strengths,
          weaknesses: data.weaknesses?.length ? data.weaknesses : result.weaknesses,
          recommendations: data.recommendations?.length ? data.recommendations : result.recommendations,
          parsingIssues: data.parsingIssues?.length ? data.parsingIssues : result.parsingIssues,
          sectionAnalysis: data.sectionAnalysis?.length ? data.sectionAnalysis : result.sectionAnalysis,
        };
      } catch {
        // Fallback to deterministic ATS analysis if Gemini is unavailable or rate-limited
      }
    }

    await db.setCachedAnalysis(cacheKey, organizationId, 'ats_analysis', result);
    return result;
  }

  public async improveResumeContent(
    organizationId: string,
    input: {
      mode: 'summary' | 'bullet' | 'grammar' | 'keywords';
      content: string;
      targetRole?: string;
      jobDescription?: string;
    }
  ): Promise<{ improved: string; suggestions: string[] }> {
    const trimmed = input.content.trim();
    if (!trimmed) {
      throw new Error('Content to improve cannot be empty');
    }

    if (geminiService.isLiveConfigured()) {
      const schema = z.object({
        improved: z.string(),
        suggestions: z.array(z.string()).default([]),
      });
      const prompt = `You are an ethical career coach and technical resume editor.
Task: ${input.mode}
Target Role: ${input.targetRole || 'Not specified'}
${input.jobDescription ? `Job Description Context:\n${input.jobDescription.slice(0, 2000)}` : ''}

CRITICAL RULE: Do NOT fabricate qualifications, metrics, companies, degrees, or experience. Only polish, clarify, and optimize what the user provided.
Return JSON: { "improved": string, "suggestions": string[] }

USER CONTENT:
${trimmed.slice(0, 3000)}`;

      const { data } = await geminiService.generateJson(prompt, schema, `resume_improve_${input.mode}`, organizationId);
      return {
        improved: data.improved,
        suggestions: data.suggestions || [],
      };
    }

    // Deterministic offline improvement (no fabrication)
    if (input.mode === 'keywords' && input.jobDescription) {
      const jdKw = extractKeywords(input.jobDescription);
      const lower = trimmed.toLowerCase();
      const missing = jdKw.filter((k) => !lower.includes(k)).slice(0, 10);
      return {
        improved: trimmed,
        suggestions: missing.map((k) => `Consider highlighting "${k}" if you have hands-on experience with it.`),
      };
    }

    const cleaned = trimmed
      .replace(/\s+/g, ' ')
      .replace(/^[-•]\s*/, '')
      .replace(/^[a-z]/, (c) => c.toUpperCase());

    return {
      improved: cleaned.endsWith('.') ? cleaned : `${cleaned}.`,
      suggestions: [
        'Lead with a strong action verb (e.g., Architected, Implemented, Optimized, Delivered).',
        'Include measurable outcomes only where you have real data.',
      ],
    };
  }
}

export const atsService = new AtsService();
