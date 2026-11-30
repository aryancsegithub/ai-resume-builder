import crypto from 'crypto';
import { db, SearchChunkRow } from '../db/database';
import { geminiService } from './geminiService';

export interface RagCandidateMatch {
  candidateId: string;
  fullName: string;
  email?: string;
  location?: string;
  totalExperienceYears: number;
  skills: string[];
  relevanceScore: number;
  matchedChunks: Array<{
    chunkId: string;
    section: string;
    pageNumber: number;
    content: string;
    similarity: number;
  }>;
}

export interface RagSearchResponse {
  query: string;
  totalChunksSearched: number;
  candidates: RagCandidateMatch[];
  aiSummary?: string;
  cached: boolean;
}

export class RagService {
  public async search(
    organizationId: string,
    query: string,
    options?: {
      topK?: number;
      section?: string;
      minExperienceYears?: number;
      includeAiSummary?: boolean;
    }
  ): Promise<RagSearchResponse> {
    const cacheKey = crypto
      .createHash('sha256')
      .update(JSON.stringify({ organizationId, query, options }))
      .digest('hex');

    const cached = await db.getCachedAnalysis<RagSearchResponse>(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }

    const { embedding } = await geminiService.embedText(query, 'rag_query_embed', organizationId);
    const chunkRows: SearchChunkRow[] = await db.semanticSearchChunks(organizationId, embedding, {
      topK: options?.topK ?? 20,
      section: options?.section,
      minExperienceYears: options?.minExperienceYears,
    });

    const queryTerms = query
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((t) => t.length > 2);

    const byCandidate = new Map<string, RagCandidateMatch>();
    for (const row of chunkRows) {
      const cid = row.chunk.candidateId;
      const skillMatches = row.skills.filter((s) =>
        queryTerms.some((qt) => s.toLowerCase().includes(qt) || qt.includes(s.toLowerCase()))
      ).length;
      const skillBoost = Math.min(0.2, skillMatches * 0.05);
      const score = Math.min(1, Math.max(0, row.similarity + skillBoost));

      const existing = byCandidate.get(cid);
      const chunkEntry = {
        chunkId: row.chunk.id,
        section: row.chunk.section,
        pageNumber: row.chunk.pageNumber,
        content: row.chunk.content,
        similarity: Number(row.similarity.toFixed(4)),
      };

      if (!existing) {
        byCandidate.set(cid, {
          candidateId: cid,
          fullName: row.candidateName,
          email: row.candidateEmail,
          location: row.candidateLocation,
          totalExperienceYears: row.totalExperienceYears,
          skills: row.skills,
          relevanceScore: Number(score.toFixed(4)),
          matchedChunks: [chunkEntry],
        });
      } else {
        existing.matchedChunks.push(chunkEntry);
        existing.relevanceScore = Number(Math.max(existing.relevanceScore, score).toFixed(4));
      }
    }

    const candidates = Array.from(byCandidate.values()).sort((a, b) => b.relevanceScore - a.relevanceScore);

    let aiSummary: string | undefined;
    if (options?.includeAiSummary && candidates.length > 0 && geminiService.isLiveConfigured()) {
      // Only send retrieved top chunks — NEVER the entire resume database
      const context = candidates
        .slice(0, 5)
        .map(
          (c) =>
            `Candidate: ${c.fullName} (${c.totalExperienceYears} yrs, Skills: ${c.skills.slice(0, 10).join(', ')})\n` +
            c.matchedChunks
              .slice(0, 2)
              .map((mc) => `[${mc.section} p.${mc.pageNumber}]: ${mc.content.slice(0, 400)}`)
              .join('\n')
        )
        .join('\n---\n');

      try {
        const res = await geminiService.generateText(
          `Answer the recruiter's query using ONLY the retrieved resume excerpts below. Do not invent facts.\n\nQuery: ${query}\n\nRetrieved Excerpts:\n${context}`,
          'rag_synthesis',
          organizationId
        );
        aiSummary = res.text;
      } catch {
        // Non-fatal: still return ranked vector matches
      }
    }

    const response: RagSearchResponse = {
      query,
      totalChunksSearched: chunkRows.length,
      candidates,
      aiSummary,
      cached: false,
    };

    await db.setCachedAnalysis(cacheKey, organizationId, 'rag_search', response);
    return response;
  }
}

export const ragService = new RagService();
