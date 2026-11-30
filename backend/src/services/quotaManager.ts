import { config } from '../config/env';
import { QuotaSnapshot } from '../types';

export interface QuotaConfig {
  model: string;
  embeddingModel: string;
  rpmLimit: number;
  rpdLimit: number;
  tpmLimit: number;
  embeddingRpmLimit: number;
  embeddingRpdLimit: number;
  windowMs: number;
}

export interface DispatchCheck {
  allowed: boolean;
  reason?: string;
  retryAfterMs: number;
}

export class QuotaManager {
  private cfg: QuotaConfig;
  private genWindowTimestamps: number[] = [];
  private genTokenEntries: Array<{ ts: number; tokens: number }> = [];
  private genDailyCount = 0;
  private embWindowTimestamps: number[] = [];
  private embDailyCount = 0;
  private dailyResetAtMs: number;
  private backoffUntilMs: number | null = null;
  private consecutive429s = 0;

  constructor(customConfig?: Partial<QuotaConfig>) {
    this.cfg = {
      model: customConfig?.model ?? config.geminiModel,
      embeddingModel: customConfig?.embeddingModel ?? config.geminiEmbeddingModel,
      rpmLimit: customConfig?.rpmLimit ?? config.quota.rpmLimit,
      rpdLimit: customConfig?.rpdLimit ?? config.quota.rpdLimit,
      tpmLimit: customConfig?.tpmLimit ?? config.quota.tpmLimit,
      embeddingRpmLimit: customConfig?.embeddingRpmLimit ?? config.quota.embeddingRpmLimit,
      embeddingRpdLimit: customConfig?.embeddingRpdLimit ?? config.quota.embeddingRpdLimit,
      windowMs: customConfig?.windowMs ?? 60_000,
    };
    this.dailyResetAtMs = this.nextUtcMidnightMs();
  }

  public updateLimits(patch: Partial<QuotaConfig>): void {
    this.cfg = { ...this.cfg, ...patch };
  }

  public reset(): void {
    this.genWindowTimestamps = [];
    this.genTokenEntries = [];
    this.genDailyCount = 0;
    this.embWindowTimestamps = [];
    this.embDailyCount = 0;
    this.backoffUntilMs = null;
    this.consecutive429s = 0;
  }

  private nextUtcMidnightMs(): number {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  }

  private prune(now: number): void {
    if (now >= this.dailyResetAtMs) {
      this.genDailyCount = 0;
      this.embDailyCount = 0;
      this.dailyResetAtMs = this.nextUtcMidnightMs();
    }
    const cutoff = now - this.cfg.windowMs;
    this.genWindowTimestamps = this.genWindowTimestamps.filter((t) => t > cutoff);
    this.genTokenEntries = this.genTokenEntries.filter((e) => e.ts > cutoff);
    this.embWindowTimestamps = this.embWindowTimestamps.filter((t) => t > cutoff);
    if (this.backoffUntilMs !== null && now >= this.backoffUntilMs) {
      this.backoffUntilMs = null;
    }
  }

  public canDispatch(estimatedTokens = 1000, kind: 'generation' | 'embedding' = 'generation'): DispatchCheck {
    const now = Date.now();
    this.prune(now);

    if (this.backoffUntilMs !== null && now < this.backoffUntilMs) {
      return {
        allowed: false,
        reason: 'Global 429 rate-limit backoff active',
        retryAfterMs: Math.max(250, this.backoffUntilMs - now),
      };
    }

    if (kind === 'embedding') {
      if (this.embDailyCount >= this.cfg.embeddingRpdLimit) {
        return {
          allowed: false,
          reason: 'Embedding RPD limit reached',
          retryAfterMs: Math.max(1000, this.dailyResetAtMs - now),
        };
      }
      if (this.embWindowTimestamps.length >= this.cfg.embeddingRpmLimit) {
        const oldest = this.embWindowTimestamps[0];
        return {
          allowed: false,
          reason: 'Embedding RPM limit reached',
          retryAfterMs: Math.max(250, oldest + this.cfg.windowMs - now),
        };
      }
      return { allowed: true, retryAfterMs: 0 };
    }

    if (this.genDailyCount >= this.cfg.rpdLimit) {
      return {
        allowed: false,
        reason: 'Gemini RPD (daily) limit reached',
        retryAfterMs: Math.max(1000, this.dailyResetAtMs - now),
      };
    }

    if (this.genWindowTimestamps.length >= this.cfg.rpmLimit) {
      const oldest = this.genWindowTimestamps[0];
      return {
        allowed: false,
        reason: `Gemini RPM (${this.cfg.rpmLimit}) window limit reached`,
        retryAfterMs: Math.max(250, oldest + this.cfg.windowMs - now),
      };
    }

    const currentTokens = this.genTokenEntries.reduce((sum, e) => sum + e.tokens, 0);
    if (currentTokens + estimatedTokens > this.cfg.tpmLimit && this.genTokenEntries.length > 0) {
      const oldest = this.genTokenEntries[0].ts;
      return {
        allowed: false,
        reason: `Gemini TPM (${this.cfg.tpmLimit}) limit reached`,
        retryAfterMs: Math.max(250, oldest + this.cfg.windowMs - now),
      };
    }

    return { allowed: true, retryAfterMs: 0 };
  }

  /**
   * Atomically reserve a quota slot before making an API call.
   * Returns true if reserved, false if quota is currently exhausted.
   */
  public tryReserve(estimatedTokens = 1000, kind: 'generation' | 'embedding' = 'generation'): DispatchCheck {
    const check = this.canDispatch(estimatedTokens, kind);
    if (!check.allowed) return check;

    const now = Date.now();
    if (kind === 'embedding') {
      this.embWindowTimestamps.push(now);
      this.embDailyCount += 1;
    } else {
      this.genWindowTimestamps.push(now);
      this.genTokenEntries.push({ ts: now, tokens: estimatedTokens });
      this.genDailyCount += 1;
    }
    return { allowed: true, retryAfterMs: 0 };
  }

  public adjustLastTokenUsage(estimatedTokens: number, actualTokens: number): void {
    const delta = actualTokens - estimatedTokens;
    if (delta === 0 || this.genTokenEntries.length === 0) return;
    const last = this.genTokenEntries[this.genTokenEntries.length - 1];
    last.tokens = Math.max(0, last.tokens + delta);
  }

  public reportSuccess(): void {
    this.consecutive429s = 0;
  }

  public reportRateLimit(retryAfterMs?: number): number {
    this.consecutive429s += 1;
    const base = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : config.bulk.baseRetryDelayMs;
    const delay = this.computeBackoffMs(this.consecutive429s, base);
    this.backoffUntilMs = Date.now() + delay;
    return delay;
  }

  public computeBackoffMs(attempt: number, baseDelayMs = config.bulk.baseRetryDelayMs): number {
    const maxDelay = 60_000;
    const exp = Math.min(maxDelay, baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)));
    const jitter = 0.5 + Math.random() * 0.5;
    return Math.round(exp * jitter);
  }

  public getSnapshot(): QuotaSnapshot {
    const now = Date.now();
    this.prune(now);
    const tpmUsed = this.genTokenEntries.reduce((s, e) => s + e.tokens, 0);
    const oldestGen = this.genWindowTimestamps[0];
    const windowResetAt = oldestGen
      ? new Date(oldestGen + this.cfg.windowMs).toISOString()
      : new Date(now + this.cfg.windowMs).toISOString();

    return {
      model: this.cfg.model,
      embeddingModel: this.cfg.embeddingModel,
      rpmLimit: this.cfg.rpmLimit,
      rpmUsed: this.genWindowTimestamps.length,
      rpmRemaining: Math.max(0, this.cfg.rpmLimit - this.genWindowTimestamps.length),
      rpdLimit: this.cfg.rpdLimit,
      rpdUsed: this.genDailyCount,
      rpdRemaining: Math.max(0, this.cfg.rpdLimit - this.genDailyCount),
      tpmLimit: this.cfg.tpmLimit,
      tpmUsed,
      tpmRemaining: Math.max(0, this.cfg.tpmLimit - tpmUsed),
      embeddingRpmLimit: this.cfg.embeddingRpmLimit,
      embeddingRpmUsed: this.embWindowTimestamps.length,
      embeddingRpdLimit: this.cfg.embeddingRpdLimit,
      embeddingRpdUsed: this.embDailyCount,
      windowResetAt,
      dailyResetAt: new Date(this.dailyResetAtMs).toISOString(),
      isRateLimited: this.backoffUntilMs !== null && now < this.backoffUntilMs,
      backoffUntil: this.backoffUntilMs ? new Date(this.backoffUntilMs).toISOString() : null,
    };
  }
}

export const quotaManager = new QuotaManager();
