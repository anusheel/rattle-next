import { getClientIp, getLlmConfig, isAllowedOrigin, isRateLimited, sseChunk } from "@/lib/api-guard";
import { RATTLE_SCENARIOS } from "@/lib/rattle/scenarios";

export const runtime = "edge";

interface ProveRequestBody {
  contractId?: string;
  componentName?: string;
  requires?: string[];
  ensures?: string[];
  effects?: string[];
  total?: boolean;
  transitionSource?: string;
  renderSource?: string;
  needsRenderRepair?: boolean;
  failingObligations?: Array<{
    kind: string;
    clause: string;
    reason: string;
    counterexample?: string;
  }>;
  retryHint?: string;
}

function buildFallbackRepair(body: ProveRequestBody): string {
  const known = RATTLE_SCENARIOS.find((s) => s.id === body.contractId);
  if (known) {
    if (body.needsRenderRepair) {
      return `${known.verified.transitionSource}\n\n${known.verified.renderSource}`;
    }
    return known.verified.transitionSource;
  }
  return (
    body.transitionSource ||
    `function transition(state, props) {\n  return { ...state };\n}`
  );
}

function streamFallback(code: string, startedAt: number): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const ttftMs = Math.max(1, Date.now() - startedAt);
      controller.enqueue(sseChunk({ type: "meta", ttftMs, engine: "local-fallback" }));
      controller.enqueue(sseChunk({ type: "chunk", delta: code }));
      const elapsedMs = Math.max(1, Date.now() - startedAt);
      const tokens = Math.max(24, Math.round(code.length / 3.8));
      controller.enqueue(
        sseChunk({
          type: "done",
          tokens,
          elapsedMs,
          tokPerSec: Math.round((tokens / elapsedMs) * 1000),
          engine: "local-fallback",
        })
      );
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();

  if (!isAllowedOrigin(req)) {
    return new Response(JSON.stringify({ error: "Forbidden origin" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  const ip = getClientIp(req);
  if (isRateLimited(ip, startedAt)) {
    return new Response(
      JSON.stringify({ error: "Rate limit exceeded (15 requests/minute). Please retry shortly." }),
      {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  let body: ProveRequestBody;
  try {
    body = (await req.json()) as ProveRequestBody;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!body.transitionSource || typeof body.transitionSource !== "string") {
    return new Response(JSON.stringify({ error: "transitionSource is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const llm = getLlmConfig();
  if (!llm.baseUrl || !llm.model) {
    return streamFallback(buildFallbackRepair(body), startedAt);
  }

  const needsRender = Boolean(body.needsRenderRepair);
  const prefill = "function transition(state, props) {\n";

  const obligationsText = (body.failingObligations || [])
    .map(
      (o, idx) =>
        `${idx + 1}. [${o.kind}] ${o.clause} -> ${o.reason}${o.counterexample ? ` (counterexample: ${o.counterexample})` : ""}`
    )
    .join("\n");

  const systemPrompt = [
    "You are a formal verification repair engineer for rattle-next (Next.js 15 + UI-MIR + SMT).",
    "Repair the JavaScript function(s) so EVERY contract obligation (ensures, #[total], effects, pii:redact) is mathematically PROVED.",
    "STRICT OUTPUT RULES:",
    needsRender
      ? "- Output ONLY valid plain JavaScript containing `function transition(state, props) { ... }` followed by `function render(state, props) { ... }`."
      : "- Output ONLY valid plain JavaScript containing `function transition(state, props) { ... }`.",
    "- NO markdown code fences (no ```), NO prose, NO comments explaining the fix outside JS.",
    "- Remove ALL undeclared side effects (fetch, localStorage, sessionStorage, document.cookie, eval, window.open).",
    "- Guard ALL divisions so denominators are provably non-zero (e.g. `props.seats > 0 ? total / props.seats : 0`).",
    "- Clamp or guard ALL numeric arithmetic so postconditions hold for ALL inputs satisfying `requires`.",
    "- Preserve conservation laws exactly (if balance debits `amount + fee`, vault must credit `amount + fee`).",
    "- For pii:redact, ONLY read `state.salary` inside `if (props.role === \"admin\")`.",
  ].join("\n");

  const userPrompt = [
    `Component: ${body.componentName || "VerifiedComponent"}`,
    `#[total]: ${body.total !== false}`,
    `effects: [${(body.effects || []).join(", ")}]`,
    `requires:\n${(body.requires || []).map((r) => `  - ${r}`).join("\n")}`,
    `ensures:\n${(body.ensures || []).map((e) => `  - ${e}`).join("\n")}`,
    `Failing Proof Obligations:\n${obligationsText || "  (none provided)"}`,
    body.retryHint ? `Previous repair attempt still failed:\n${body.retryHint}` : "",
    `Current transitionSource:\n${body.transitionSource.slice(0, 2500)}`,
    needsRender && body.renderSource
      ? `Current renderSource:\n${body.renderSource.slice(0, 1500)}`
      : "",
    needsRender
      ? "Return the repaired `function transition(state, props)` and `function render(state, props)` now."
      : "Return the repaired `function transition(state, props)` now.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages: Array<{ role: string; content: string }> = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];

  const payload: Record<string, unknown> = {
    model: llm.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: needsRender ? 420 : 320,
    temperature: 0.1,
  };

  if (llm.usePrefill) {
    messages.push({ role: "assistant", content: prefill });
    payload.continue_final_message = true;
    payload.add_generation_prompt = false;
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (llm.apiKey) {
    headers.Authorization = `Bearer ${llm.apiKey}`;
  }

  const abortController = new AbortController();
  const timeoutId = setTimeout(() => abortController.abort(), 18_000);

  let upstream: Response;
  try {
    upstream = await fetch(`${llm.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: abortController.signal,
    });
  } catch {
    clearTimeout(timeoutId);
    return streamFallback(buildFallbackRepair(body), startedAt);
  }

  if (!upstream.ok || !upstream.body) {
    clearTimeout(timeoutId);
    return streamFallback(buildFallbackRepair(body), startedAt);
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";
      let sentMeta = false;
      let totalChars = 0;
      let usageTokens: number | null = null;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let nl = buffer.indexOf("\n");
          while (nl !== -1) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            nl = buffer.indexOf("\n");

            if (!line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;

            try {
              const parsed = JSON.parse(dataStr) as {
                choices?: Array<{ delta?: { content?: string } }>;
                usage?: { completion_tokens?: number };
              };
              if (typeof parsed.usage?.completion_tokens === "number") {
                usageTokens = parsed.usage.completion_tokens;
              }
              const delta = parsed.choices?.[0]?.delta?.content;
              if (typeof delta === "string" && delta.length > 0) {
                if (!sentMeta) {
                  sentMeta = true;
                  const ttftMs = Math.max(1, Date.now() - startedAt);
                  controller.enqueue(sseChunk({ type: "meta", ttftMs, engine: "live-llm" }));
                  if (llm.usePrefill) {
                    totalChars += prefill.length;
                    controller.enqueue(sseChunk({ type: "chunk", delta: prefill }));
                  }
                }
                totalChars += delta.length;
                controller.enqueue(sseChunk({ type: "chunk", delta }));
              }
            } catch {
              // ignore keep-alive or partial chunks
            }
          }
        }

        if (!sentMeta) {
          const fb = buildFallbackRepair(body);
          controller.enqueue(
            sseChunk({
              type: "meta",
              ttftMs: Math.max(1, Date.now() - startedAt),
              engine: "local-fallback",
            })
          );
          controller.enqueue(sseChunk({ type: "chunk", delta: fb }));
          totalChars = fb.length;
        }

        const elapsedMs = Math.max(1, Date.now() - startedAt);
        const tokens = usageTokens ?? Math.max(16, Math.round(totalChars / 3.8));
        controller.enqueue(
          sseChunk({
            type: "done",
            tokens,
            elapsedMs,
            tokPerSec: Math.round((tokens / elapsedMs) * 1000),
            engine: sentMeta ? "live-llm" : "local-fallback",
          })
        );
      } catch {
        const fb = buildFallbackRepair(body);
        if (!sentMeta) {
          controller.enqueue(
            sseChunk({
              type: "meta",
              ttftMs: Math.max(1, Date.now() - startedAt),
              engine: "local-fallback",
            })
          );
          controller.enqueue(sseChunk({ type: "chunk", delta: fb }));
        }
        const elapsedMs = Math.max(1, Date.now() - startedAt);
        controller.enqueue(
          sseChunk({
            type: "done",
            tokens: Math.max(16, Math.round(fb.length / 3.8)),
            elapsedMs,
            tokPerSec: 120,
            engine: "local-fallback",
          })
        );
      } finally {
        clearTimeout(timeoutId);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
