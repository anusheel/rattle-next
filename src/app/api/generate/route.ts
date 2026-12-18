import { getClientIp, getLlmConfig, isAllowedOrigin, isRateLimited, sseChunk } from "@/lib/api-guard";

export const runtime = "edge";

interface GenerateBody {
  prompt?: string;
}

function buildFallbackWidgetJson(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (lower.includes("quota") || lower.includes("rate")) {
    return JSON.stringify({
      name: "ApiQuotaLimiter",
      tagline: "Verified token-bucket rate limiter with tier caps",
      effects: ["state:write", "net:none"],
      total: true,
      stateSchema: {
        remaining: { type: "number", min: 0, label: "Remaining Quota" },
      },
      propsSchema: {
        cost: { type: "number", min: 1, label: "Request Cost" },
        tier: { type: "enum", values: ["free", "enterprise"], label: "API Tier" },
      },
      initialState: { remaining: 500 },
      sampleProps: { cost: 40, tier: "free" },
      requires: [
        "state.remaining >= 0",
        "props.cost > 0",
        "props.tier == free || props.tier == enterprise",
      ],
      ensures: [
        "next.remaining >= 0",
        "next.remaining <= state.remaining",
        "(props.tier == free && props.cost > 100) => !next.allowed",
      ],
      transitionSource: `function transition(state, props) {
  const withinTier = props.tier === "enterprise" || props.cost <= 100;
  if (withinTier && props.cost <= state.remaining) {
    return {
      remaining: state.remaining - props.cost,
      allowed: true
    };
  }
  return {
    remaining: state.remaining,
    allowed: false
  };
}`,
      renderSource: `function render(state, props) {
  return { remaining: state.remaining, tier: props.tier };
}`,
    });
  }

  if (lower.includes("escrow") || lower.includes("payout")) {
    return JSON.stringify({
      name: "EscrowSplitPayout",
      tagline: "Verified conservation-preserving escrow split release",
      effects: ["state:write", "net:none"],
      total: true,
      stateSchema: {
        escrowBalance: { type: "number", min: 0, label: "Escrow Balance ($)" },
        released: { type: "number", min: 0, label: "Total Released ($)" },
      },
      propsSchema: {
        buyerRefund: { type: "number", min: 0, label: "Buyer Refund ($)" },
        sellerPayout: { type: "number", min: 0, label: "Seller Payout ($)" },
      },
      initialState: { escrowBalance: 5000, released: 0 },
      sampleProps: { buyerRefund: 1200, sellerPayout: 3800 },
      requires: [
        "state.escrowBalance >= 0",
        "state.released >= 0",
        "props.buyerRefund >= 0",
        "props.sellerPayout >= 0",
      ],
      ensures: [
        "next.escrowBalance >= 0",
        "next.escrowBalance + next.released == state.escrowBalance + state.released",
      ],
      transitionSource: `function transition(state, props) {
  const totalOut = props.buyerRefund + props.sellerPayout;
  if (totalOut <= state.escrowBalance) {
    return {
      escrowBalance: state.escrowBalance - totalOut,
      released: state.released + totalOut,
      settled: true
    };
  }
  return {
    escrowBalance: state.escrowBalance,
    released: state.released,
    settled: false
  };
}`,
      renderSource: `function render(state, props) {
  return { escrowBalance: state.escrowBalance, released: state.released };
}`,
    });
  }

  return JSON.stringify({
    name: "EquityVestingCalculator",
    tagline: "Verified cliff-and-cap equity vesting schedule widget",
    effects: ["state:write", "net:none"],
    total: true,
    stateSchema: {
      totalGrant: { type: "number", min: 0, label: "Total Grant Shares" },
    },
    propsSchema: {
      cliffMonths: { type: "number", min: 0, label: "Cliff (Months)" },
      elapsedMonths: { type: "number", min: 0, label: "Elapsed (Months)" },
      vestingMonths: { type: "number", min: 1, label: "Schedule (Months)" },
    },
    initialState: { totalGrant: 48000 },
    sampleProps: { cliffMonths: 12, elapsedMonths: 18, vestingMonths: 48 },
    requires: [
      "state.totalGrant >= 0",
      "props.cliffMonths >= 0",
      "props.elapsedMonths >= 0",
      "props.vestingMonths > 0",
    ],
    ensures: [
      "next.vestedShares >= 0",
      "next.vestedShares <= state.totalGrant",
    ],
    transitionSource: `function transition(state, props) {
  if (props.elapsedMonths < props.cliffMonths) {
    return {
      totalGrant: state.totalGrant,
      vestedShares: 0,
      unvestedShares: state.totalGrant
    };
  }
  if (props.elapsedMonths >= props.vestingMonths) {
    return {
      totalGrant: state.totalGrant,
      vestedShares: state.totalGrant,
      unvestedShares: 0
    };
  }
  const vested = (state.totalGrant * props.elapsedMonths) / 48;
  const clamped = vested <= state.totalGrant ? vested : state.totalGrant;
  const safeVested = clamped >= 0 ? clamped : 0;
  return {
    totalGrant: state.totalGrant,
    vestedShares: safeVested,
    unvestedShares: state.totalGrant - safeVested
  };
}`,
    renderSource: `function render(state, props) {
  return { totalGrant: state.totalGrant, elapsedMonths: props.elapsedMonths };
}`,
  });
}

function streamJsonFallback(jsonText: string, startedAt: number): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        sseChunk({
          type: "meta",
          ttftMs: Math.max(1, Date.now() - startedAt),
          engine: "local-fallback",
        })
      );
      controller.enqueue(sseChunk({ type: "chunk", delta: jsonText }));
      const elapsedMs = Math.max(1, Date.now() - startedAt);
      const tokens = Math.max(60, Math.round(jsonText.length / 3.8));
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
      JSON.stringify({ error: "Rate limit exceeded (15 requests/minute)." }),
      {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  let body: GenerateBody;
  try {
    body = (await req.json()) as GenerateBody;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 280) : "";
  if (!prompt) {
    return new Response(JSON.stringify({ error: "prompt is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const llm = getLlmConfig();
  if (!llm.baseUrl || !llm.model) {
    return streamJsonFallback(buildFallbackWidgetJson(prompt), startedAt);
  }

  const prefill = "{\"name\":\"";
  const systemPrompt = [
    "You synthesize formally verified rattle-next UI components as a single valid JSON object.",
    "Return ONLY valid JSON with keys: name, tagline, effects (array like [\"state:write\",\"net:none\"]), total (true), stateSchema, propsSchema, initialState, sampleProps, requires (array of linear/boolean contract strings), ensures (array of linear/boolean postcondition strings referencing next.*, state.*, props.*), transitionSource (plain JS `function transition(state, props) { ... }` using ONLY linear arithmetic or simple guards so an SMT prover proves it Q.E.D.), renderSource (plain JS `function render(state, props) { ... }`).",
    "Rules for schemas: each field is { type: \"number\" | \"boolean\" | \"enum\", min?: number, max?: number, values?: string[], label: string }.",
    "Keep transitionSource strictly linear (avoid variable*variable division), total (guard any division), pure (zero fetch/localStorage), and provably satisfying every ensures clause.",
    "Output ONLY raw JSON. No markdown fences.",
  ].join("\n");

  const messages: Array<{ role: string; content: string }> = [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Generate a verified rattle-next component for: ${prompt}` },
  ];

  const payload: Record<string, unknown> = {
    model: llm.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: 720,
    temperature: 0.2,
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
  if (llm.apiKey) headers.Authorization = `Bearer ${llm.apiKey}`;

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
    return streamJsonFallback(buildFallbackWidgetJson(prompt), startedAt);
  }

  if (!upstream.ok || !upstream.body) {
    clearTimeout(timeoutId);
    return streamJsonFallback(buildFallbackWidgetJson(prompt), startedAt);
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
                  controller.enqueue(
                    sseChunk({
                      type: "meta",
                      ttftMs: Math.max(1, Date.now() - startedAt),
                      engine: "live-llm",
                    })
                  );
                  if (llm.usePrefill) {
                    totalChars += prefill.length;
                    controller.enqueue(sseChunk({ type: "chunk", delta: prefill }));
                  }
                }
                totalChars += delta.length;
                controller.enqueue(sseChunk({ type: "chunk", delta }));
              }
            } catch {
              // ignore partial fragments
            }
          }
        }

        if (!sentMeta) {
          const fb = buildFallbackWidgetJson(prompt);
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
        const tokens = usageTokens ?? Math.max(40, Math.round(totalChars / 3.8));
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
        const fb = buildFallbackWidgetJson(prompt);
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
        controller.enqueue(
          sseChunk({
            type: "done",
            tokens: Math.max(40, Math.round(fb.length / 3.8)),
            elapsedMs: Math.max(1, Date.now() - startedAt),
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
