import { GoogleGenerativeAI } from '@google/generative-ai';
import { z } from 'zod';
import { config } from '../config/env';
import { db } from '../db/database';
import { quotaManager, QuotaManager } from './quotaManager';

export class RateLimitError extends Error {
  public readonly statusCode = 429;
  public readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

export class QuotaExhaustedError extends Error {
  public readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'QuotaExhaustedError';
    this.retryAfterMs = retryAfterMs;
  }
}

export const ParsedResumeSchema = z.object({
  fullName: z.string().default('Unknown Candidate'),
  email: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  summary: z.string().optional().nullable(),
  skills: z.array(z.string()).default([]),
  totalExperienceYears: z.number().min(0).max(60).default(0),
  education: z
    .array(
      z.object({
        institution: z.string().default(''),
        degree: z.string().default(''),
        fieldOfStudy: z.string().optional().nullable(),
        graduationYear: z.string().optional().nullable(),
        gpa: z.string().optional().nullable(),
      })
    )
    .default([]),
  experience: z
    .array(
      z.object({
        company: z.string().default(''),
        role: z.string().default(''),
        location: z.string().optional().nullable(),
        startDate: z.string().optional().nullable(),
        endDate: z.string().optional().nullable(),
        current: z.boolean().optional().default(false),
        bullets: z.array(z.string()).default([]),
      })
    )
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string().default(''),
        description: z.string().default(''),
        technologies: z.array(z.string()).optional().default([]),
        link: z.string().optional().nullable(),
      })
    )
    .default([]),
  certifications: z.array(z.string()).default([]),
  achievements: z.array(z.string()).default([]),
});

export type ParsedResumeOutput = z.infer<typeof ParsedResumeSchema>;

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Deterministic 768-dimension local feature-hashing embedding used when
 * GEMINI_API_KEY is not configured (e.g. offline/local dev or automated tests).
 */
export function localDeterministicEmbedding(text: string, dims = 768): number[] {
  const vec = new Float64Array(dims);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // unigram + bigram hashing
    const grams = i + 1 < tokens.length ? [tok, `${tok}_${tokens[i + 1]}`] : [tok];
    for (const g of grams) {
      let h1 = 2166136261;
      let h2 = 0x811c9dc5;
      for (let c = 0; c < g.length; c++) {
        h1 ^= g.charCodeAt(c);
        h1 = Math.imul(h1, 16777619);
        h2 ^= g.charCodeAt(c) * (c + 1);
        h2 = Math.imul(h2, 16777619);
      }
      const idx = Math.abs(h1) % dims;
      const sign = (h2 & 1) === 0 ? 1 : -1;
      vec[idx] += sign;
    }
  }

  let norm = 0;
  for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  const out: number[] = new Array(dims);
  for (let i = 0; i < dims; i++) out[i] = Number((vec[i] / norm).toFixed(6));
  return out;
}

export interface GeminiClientLike {
  generateContent(prompt: string): Promise<{ text: string; tokensUsed: number }>;
  embedContent(text: string): Promise<{ embedding: number[]; tokensUsed: number }>;
}

export class GeminiService {
  private genAI: GoogleGenerativeAI | null = null;
  private customClient: GeminiClientLike | null = null;
  private quota: QuotaManager;

  constructor(quota: QuotaManager = quotaManager, customClient?: GeminiClientLike) {
    this.quota = quota;
    if (customClient) {
      this.customClient = customClient;
    } else if (config.geminiApiKey) {
      this.genAI = new GoogleGenerativeAI(config.geminiApiKey);
    }
  }

  public setCustomClient(client: GeminiClientLike | null): void {
    this.customClient = client;
  }

  public isLiveConfigured(): boolean {
    return Boolean(this.customClient || this.genAI);
  }

  public async generateText(
    prompt: string,
    operation: string,
    organizationId?: string | null
  ): Promise<{ text: string; tokensUsed: number }> {
    const estTokens = estimateTokens(prompt) + 512;
    const reservation = this.quota.tryReserve(estTokens, 'generation');
    if (!reservation.allowed) {
      throw new QuotaExhaustedError(reservation.reason || 'Quota exhausted', reservation.retryAfterMs);
    }

    const start = Date.now();
    try {
      let text = '';
      let tokensUsed = estTokens;

      if (this.customClient) {
        const res = await this.customClient.generateContent(prompt);
        text = res.text;
        tokensUsed = res.tokensUsed || estimateTokens(prompt + text);
      } else if (this.genAI) {
        const model = this.genAI.getGenerativeModel({ model: config.geminiModel });
        const result = await model.generateContent(prompt);
        text = result.response.text();
        const usage = result.response.usageMetadata;
        tokensUsed = usage?.totalTokenCount || estimateTokens(prompt + text);
      } else {
        throw new Error('GEMINI_API_KEY is not configured');
      }

      this.quota.adjustLastTokenUsage(estTokens, tokensUsed);
      this.quota.reportSuccess();

      await db.logApiUsage({
        organizationId,
        model: config.geminiModel,
        operation,
        tokensUsed,
        statusCode: 200,
        latencyMs: Date.now() - start,
      });

      return { text, tokensUsed };
    } catch (err: any) {
      const latencyMs = Date.now() - start;
      const msg = String(err?.message || err);
      const is429 = err?.status === 429 || err?.statusCode === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');

      await db.logApiUsage({
        organizationId,
        model: config.geminiModel,
        operation,
        tokensUsed: 0,
        statusCode: is429 ? 429 : 500,
        latencyMs,
        errorMessage: msg.slice(0, 500),
      });

      if (is429) {
        const backoff = this.quota.reportRateLimit(err?.retryAfterMs);
        throw new RateLimitError(`Gemini HTTP 429 rate limit hit: ${msg}`, backoff);
      }
      throw err;
    }
  }

  public async generateJson<T>(
    prompt: string,
    schema: z.ZodType<T, any, any>,
    operation: string,
    organizationId?: string | null
  ): Promise<{ data: T; tokensUsed: number }> {
    const { text, tokensUsed } = await this.generateText(
      `${prompt}\n\nRespond ONLY with valid JSON. Do not include markdown fences or commentary.`,
      operation,
      organizationId
    );
    const cleaned = text
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);
    const validated = schema.parse(parsed);
    return { data: validated, tokensUsed };
  }

  public async embedText(
    text: string,
    operation = 'embed_chunk',
    organizationId?: string | null
  ): Promise<{ embedding: number[]; tokensUsed: number; provider: string }> {
    const trimmed = text.slice(0, 8000);
    if (!this.customClient && !this.genAI) {
      return {
        embedding: localDeterministicEmbedding(trimmed),
        tokensUsed: estimateTokens(trimmed),
        provider: 'local-fallback',
      };
    }

    const estTokens = estimateTokens(trimmed);
    const reservation = this.quota.tryReserve(estTokens, 'embedding');
    if (!reservation.allowed) {
      throw new QuotaExhaustedError(reservation.reason || 'Embedding quota exhausted', reservation.retryAfterMs);
    }

    const start = Date.now();
    try {
      let embedding: number[] = [];
      let tokensUsed = estTokens;

      if (this.customClient) {
        const res = await this.customClient.embedContent(trimmed);
        embedding = res.embedding;
        tokensUsed = res.tokensUsed || estTokens;
      } else if (this.genAI) {
        const model = this.genAI.getGenerativeModel({ model: config.geminiEmbeddingModel });
        const result = await model.embedContent(trimmed);
        embedding = result.embedding.values;
      }

      this.quota.reportSuccess();
      await db.logApiUsage({
        organizationId,
        model: config.geminiEmbeddingModel,
        operation,
        tokensUsed,
        statusCode: 200,
        latencyMs: Date.now() - start,
      });

      return { embedding, tokensUsed, provider: 'gemini' };
    } catch (err: any) {
      const msg = String(err?.message || err);
      const is429 = err?.status === 429 || err?.statusCode === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
      await db.logApiUsage({
        organizationId,
        model: config.geminiEmbeddingModel,
        operation,
        tokensUsed: 0,
        statusCode: is429 ? 429 : 500,
        latencyMs: Date.now() - start,
        errorMessage: msg.slice(0, 500),
      });
      if (is429) {
        const backoff = this.quota.reportRateLimit(err?.retryAfterMs);
        throw new RateLimitError(`Gemini Embedding HTTP 429: ${msg}`, backoff);
      }
      // Graceful fallback to deterministic embedding if embedding model is unavailable (e.g. 404)
      return {
        embedding: localDeterministicEmbedding(trimmed),
        tokensUsed: estimateTokens(trimmed),
        provider: 'local-fallback',
      };
    }
  }
}

export const geminiService = new GeminiService();
