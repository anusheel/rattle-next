const RATE_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX = 15;

const rateBuckets = new Map<string, number[]>();

export function resetRateLimiterForTests(): void {
  rateBuckets.clear();
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "anonymous";
}

export function isRateLimited(ip: string, now = Date.now()): boolean {
  const cutoff = now - RATE_WINDOW_MS;
  const existing = (rateBuckets.get(ip) || []).filter((ts) => ts > cutoff);
  if (existing.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(ip, existing);
    return true;
  }
  existing.push(now);
  rateBuckets.set(ip, existing);
  if (rateBuckets.size > 2000) {
    for (const [key, list] of rateBuckets.entries()) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) rateBuckets.delete(key);
      else rateBuckets.set(key, kept);
    }
  }
  return false;
}

function isAllowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "rattle-next.vercel.app" ||
    /^rattle-next-[a-z0-9-]+\.vercel\.app$/.test(host) ||
    host === "localhost" ||
    host === "127.0.0.1"
  );
}

/**
 * Strict origin gate:
 * - On Vercel (VERCEL=1): rejects external origins AND missing Origin/Referer with HTTP 403.
 *   Only allows same-origin rattle-next*.vercel.app (and localhost/127.0.0.1).
 * - In local dev (VERCEL!==1): allows localhost/127.0.0.1 and missing Origin, while still
 *   rejecting explicitly forged external Origins.
 */
export function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.get("origin")?.trim() || "";
  const referer = req.headers.get("referer")?.trim() || "";

  if (origin) {
    try {
      return isAllowedHost(new URL(origin).hostname);
    } catch {
      return false;
    }
  }

  if (referer) {
    try {
      return isAllowedHost(new URL(referer).hostname);
    } catch {
      return false;
    }
  }

  // Missing both Origin and Referer:
  if (process.env.VERCEL === "1") {
    return false;
  }
  return true;
}

export interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  usePrefill: boolean;
}

export function getLlmConfig(): LlmConfig {
  const baseUrl = (process.env.LLM_BASE_URL || process.env.GPU_LLM_BASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const model = (process.env.LLM_MODEL || process.env.GPU_LLM_MODEL || "").trim();
  const apiKey = (process.env.LLM_API_KEY || process.env.GPU_LLM_API_KEY || "").trim();
  const usePrefill = (process.env.LLM_JSON_PREFILL || "").trim() === "1";
  return { baseUrl, model, apiKey, usePrefill };
}

export function sseChunk(payload: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);
}
