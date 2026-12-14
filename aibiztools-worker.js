/**
 * AIbiztools — Cloudflare Worker (AI API Proxy)
 *
 * Repaired 2026-12-03: resolved merge conflicts between the OpenRouter-only
 * version and the dual-provider version. This clean version keeps the best
 * of both:
 *   Provider chain (2026-12-14 key rotation + Groq/Cerebras fallbacks;
 *   unset secrets are skipped gracefully):
 *   1. Gemini GEMINI_API_KEY, then optional GEMINI_API_KEY_2
 *   2. Groq (GROQ_API_KEY) — openai/gpt-oss-120b
 *      (llama-3.3-70b-versatile was retired on Groq free tier 2026-08-16)
 *   3. Cerebras (CEREBRAS_API_KEY) — llama-3.3-70b
 *   4. OpenRouter free models (OPENROUTER_API_KEY)
 *   Falls through on 429/5xx/timeout/empty text.
 *
 * Secrets (set with wrangler; only GEMINI_API_KEY + OPENROUTER_API_KEY
 * are required, the rest are optional):
 *   echo "YOUR_KEY" | npx wrangler secret put GEMINI_API_KEY
 *   echo "YOUR_KEY" | npx wrangler secret put GEMINI_API_KEY_2
 *   echo "gsk_..."  | npx wrangler secret put GROQ_API_KEY
 *   echo "csk-..."  | npx wrangler secret put CEREBRAS_API_KEY
 *   echo "sk-or-v1-..." | npx wrangler secret put OPENROUTER_API_KEY
 * Deploy: npx wrangler deploy
 *
 * Tools POST JSON: { prompt, systemPrompt?, model? }  →  { text, model, finishReason, provider }
 */

const ALLOWED_ORIGINS = [
  "https://aibiztools.arslan9zaki.workers.dev",
  "https://arslan9zaki.github.io",
  "http://localhost:3000",
  "http://localhost:4000",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
  "http://localhost:8080",
  "http://127.0.0.1:8080"
];

// OpenRouter free-model fallback chain (tried in order on 429/404/503)
const OR_MODELS = [
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "qwen/qwen3-8b:free",
  "deepseek/deepseek-r1:free"
];

// Groq / Cerebras (OpenAI-compatible). Second model tried only on 404
// (model retired/renamed), which fails fast and costs no real time.
const GROQ_MODELS     = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
const CEREBRAS_MODELS = ["llama-3.3-70b", "llama3.3-70b"];

// Low temperature for structured/JSON-style requests
const LOW_TEMP_KEYWORDS = ["json", "array", "interview", "questions", "list of"];

function getAllowedOrigin(request) {
  const origin = request.headers.get("Origin") || "";
  return ALLOWED_ORIGINS.includes(origin) ? origin : null;
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin":  origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age":       "86400",
    "Vary":                         "Origin"
  };
}

function jsonOk(data, origin) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin) }
  });
}

function jsonError(message, status, origin, extra) {
  return new Response(JSON.stringify({ error: message, ...(extra || {}) }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin) }
  });
}

async function callGemini(apiKey, prompt, systemPrompt, temperature) {
  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature, maxOutputTokens: 4096, candidateCount: 1 }
  };
  if (systemPrompt && systemPrompt.trim()) {
    body.systemInstruction = { role: "system", parts: [{ text: systemPrompt.trim() }] };
  }
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), 25000);
  let res;
  try {
    res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent",
      {
        method:  "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body:    JSON.stringify(body),
        signal:  ctrl.signal
      }
    );
  } catch (e) {
    clearTimeout(tid);
    return { ok: false, status: 503, error: e.name === "AbortError" ? "Gemini timed out" : e.message };
  }
  clearTimeout(tid);
  const raw = await res.text();
  if (!res.ok) {
    let p = null;
    try { p = JSON.parse(raw); } catch (_) {}
    return { ok: false, status: res.status, error: p?.error?.message || raw.slice(0, 200) };
  }
  let data;
  try { data = JSON.parse(raw); } catch (_) {
    return { ok: false, status: 502, error: "Unreadable Gemini response" };
  }
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  const fin  = data?.candidates?.[0]?.finishReason ?? "STOP";
  if (!text) return { ok: false, status: 422, error: "Gemini empty: " + fin };
  return { ok: true, text, model: "gemini-3.6-flash", finishReason: fin };
}

async function callOpenRouter(apiKey, modelId, messages, temperature) {
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), 30000);
  let res;
  try {
    res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method:  "POST",
      headers: {
        "Content-Type":  "application/json",
        "Authorization": "Bearer " + apiKey,
        "HTTP-Referer":  "https://aibiztools.arslan9zaki.workers.dev",
        "X-Title":       "AI Biz Tools"
      },
      body:   JSON.stringify({ model: modelId, messages, temperature, max_tokens: 4096, stream: false }),
      signal: ctrl.signal
    });
  } catch (e) {
    clearTimeout(tid);
    return { ok: false, status: 503, skip: true, error: e.message };
  }
  clearTimeout(tid);
  const raw = await res.text();
  if (!res.ok) {
    let p = null;
    try { p = JSON.parse(raw); } catch (_) {}
    return {
      ok: false,
      status: res.status,
      skip: res.status === 429 || res.status === 404 || res.status === 503,
      error: p?.error?.message || raw.slice(0, 200)
    };
  }
  let data;
  try { data = JSON.parse(raw); } catch (_) {
    return { ok: false, status: 502, skip: true, error: "Unreadable OR response" };
  }
  const text = data?.choices?.[0]?.message?.content ?? "";
  if (!text) return { ok: false, status: 422, skip: true, error: "Empty content" };
  return { ok: true, text, model: data?.model || modelId, finishReason: data?.choices?.[0]?.finish_reason ?? "stop" };
}

// Generic OpenAI-compatible caller (Groq, Cerebras). 15s timeout: both
// providers are fast; a slow answer here means fall through, not wait.
async function callOpenAICompat(url, apiKey, modelId, messages, temperature, extraHeaders) {
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), 15000);
  let res;
  try {
    res = await fetch(url, {
      method:  "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + apiKey, ...(extraHeaders || {}) },
      body:    JSON.stringify({ model: modelId, messages, temperature, max_tokens: 4096, stream: false }),
      signal:  ctrl.signal
    });
  } catch (e) {
    clearTimeout(tid);
    return { ok: false, status: 503, error: e.name === "AbortError" ? "Provider timed out" : e.message };
  }
  clearTimeout(tid);
  const raw = await res.text();
  if (!res.ok) {
    let p = null;
    try { p = JSON.parse(raw); } catch (_) {}
    return { ok: false, status: res.status, error: p?.error?.message || raw.slice(0, 200) };
  }
  let data;
  try { data = JSON.parse(raw); } catch (_) {
    return { ok: false, status: 502, error: "Unreadable provider response" };
  }
  const text = data?.choices?.[0]?.message?.content ?? "";
  if (!text) return { ok: false, status: 422, error: "Empty content" };
  return { ok: true, text, model: data?.model || modelId, finishReason: data?.choices?.[0]?.finish_reason ?? "stop" };
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default {
  async fetch(request, env) {
    const origin = getAllowedOrigin(request);

    // CORS preflight — always before origin check
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin || ALLOWED_ORIGINS[0]) });
    }

    // Health check — public status page. Served even without an Origin header
    // (a direct browser visit sends none), so visiting the worker URL shows
    // friendly status JSON instead of a scary "Origin not allowed" error.
    // POST generation calls below still require an allowed Origin.
    if (request.method === "GET") {
      const gKey = env.GEMINI_API_KEY || "";
      const oKey = env.OPENROUTER_API_KEY || "";
      return jsonOk({
        status:               "ok",
        service:              "aibiztools",
        geminiConfigured:     gKey.length > 0,
        geminiKeyPrefix:      gKey.length > 0 ? gKey.slice(0, 10) + "..." : "NOT SET",
        openrouterConfigured: oKey.length > 0,
        openrouterKeyPrefix:  oKey.length > 0 ? oKey.slice(0, 12) + "..." : "NOT SET",
        geminiKey2Configured: !!(env.GEMINI_API_KEY_2),
        groqConfigured:       !!(env.GROQ_API_KEY),
        cerebrasConfigured:   !!(env.CEREBRAS_API_KEY),
        timestamp:            Date.now()
      }, origin || ALLOWED_ORIGINS[0]);
    }

    if (!origin) return jsonError("Origin not allowed", 403, ALLOWED_ORIGINS[0]);
    if (request.method !== "POST") return jsonError("Use POST", 405, origin);
    if (!env.GEMINI_API_KEY && !env.GEMINI_API_KEY_2 && !env.GROQ_API_KEY && !env.CEREBRAS_API_KEY && !env.OPENROUTER_API_KEY) return jsonError("No API keys configured", 500, origin);

    const ct = request.headers.get("Content-Type") || "";
    if (!ct.includes("application/json")) return jsonError("Content-Type must be application/json", 415, origin);

    let body;
    try { body = await request.json(); }
    catch (_) { return jsonError("Invalid JSON", 400, origin); }

    const { prompt, systemPrompt } = body;
    if (!prompt || typeof prompt !== "string" || !prompt.trim()) return jsonError("Missing field: prompt", 400, origin);

    const needsLowTemp = LOW_TEMP_KEYWORDS.some(kw => prompt.toLowerCase().includes(kw));
    const temperature  = needsLowTemp ? 0.2 : 0.8;

    // Messages shared by the OpenAI-compatible providers below
    const messages = [];
    if (systemPrompt && typeof systemPrompt === "string" && systemPrompt.trim()) {
      messages.push({ role: "system", content: systemPrompt.trim() });
    }
    messages.push({ role: "user", content: prompt.trim() });

    // 1) Gemini first, rotating keys (GEMINI_API_KEY_2 optional/unset-safe).
    //    Any failure (429/5xx/timeout/empty) falls through to the next hop.
    for (const key of [env.GEMINI_API_KEY, env.GEMINI_API_KEY_2]) {
      if (!key) continue;
      const r = await callGemini(key, prompt.trim(), systemPrompt || "", temperature);
      if (r.ok) return jsonOk({ text: r.text, model: r.model, finishReason: r.finishReason, provider: "gemini" }, origin);
    }

    // 2) Groq fallback
    if (env.GROQ_API_KEY) {
      for (const modelId of GROQ_MODELS) {
        const r = await callOpenAICompat("https://api.groq.com/openai/v1/chat/completions",
          env.GROQ_API_KEY, modelId, messages, temperature);
        if (r.ok) return jsonOk({ text: r.text, model: r.model, finishReason: r.finishReason, provider: "groq" }, origin);
        if (r.status !== 404) break; // only a retired/renamed model earns the second try
      }
    }

    // 3) Cerebras fallback
    if (env.CEREBRAS_API_KEY) {
      for (const modelId of CEREBRAS_MODELS) {
        const r = await callOpenAICompat("https://api.cerebras.ai/v1/chat/completions",
          env.CEREBRAS_API_KEY, modelId, messages, temperature);
        if (r.ok) return jsonOk({ text: r.text, model: r.model, finishReason: r.finishReason, provider: "cerebras" }, origin);
        if (r.status !== 404) break;
      }
    }

    // 4) OpenRouter free-model fallback chain
    if (env.OPENROUTER_API_KEY) {

      for (const modelId of OR_MODELS) {
        const r = await callOpenRouter(env.OPENROUTER_API_KEY, modelId, messages, temperature);
        if (r.ok) return jsonOk({ text: r.text, model: r.model, finishReason: r.finishReason, provider: "openrouter" }, origin);
        if (r.skip) continue;
        break;
      }
    }

    return jsonError("All AI providers are busy. Please try again in 30 seconds.", 429, origin);
  }
};
