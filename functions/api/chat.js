const DEFAULT_UPSTREAM = "https://ai.mxaomg.com/v1/chat/completions";
const DEFAULT_MODEL = "qwen/qwen3.5-4b";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGES = 64;
const UPSTREAM_TIMEOUT_MS = 120000;

// 与 ai.mxaomg.com 当前 OpenAI 兼容 Chat / Vision 目录保持一致。
// 如需增加模型，直接修改此列表；也可用环境变量 ALLOWED_MODELS 覆盖。
const BUILTIN_MODELS = [
  "bigcode/starcoder2-15b",
  "deepseek-ai/deepseek-ocr",
  "deepseek-ai/deepseek-r1-0528-qwen3-8b",
  "deepseek-ai/deepseek-r1-distill-qwen-14b",
  "google/gemma-3-12b-it",
  "google/gemma-3-4b-it",
  "google/paligemma",
  "internlm/internlm3-8b-instruct",
  "lingshu-medical-mllm/lingshu-32b",
  "minimaxai/minimax-m3.1-flash",
  "mistralai/mistral-large-4-1t-a52b",
  "moonshotai/kimi-k3.1-pro",
  "nvidia/llama-3.1-nemotron-safety-guard-8b-v3",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "nvidia/nemotron-3-ultra-550b-a55b",
  "nvidia/nemotron-3.5-bolt-e4b",
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "paddlepaddle/paddleocr-vl-1.5",
  "perplexity-ai/pplx-decider-v1.3",
  "poolside/laguna-xs-2.1",
  "qwen/qwen2.5-7b-instruct",
  "qwen/qwen3-0.6b",
  "qwen/qwen3-8b-1",
  "qwen/qwen3-8b-2",
  "qwen/qwen3.5-4b",
  "qwen/qwen4-35b-a3b",
  "stepfun-ai/step-5-preview",
  "tencent/hunyuan-mt-7b",
  "thinkingmachines/inkling-2-mini",
  "thinkingmachines/inkling-2-small",
  "thudm/glm-4-9b-0414",
  "thudm/glm-z1-9b-0414",
  "z-ai/glm-5.3-flash"
];

function allowedModels(env) {
  const configured = String(env.ALLOWED_MODELS || "").trim();
  if (!configured) return new Set(BUILTIN_MODELS);
  return new Set(configured.split(",").map((item) => item.trim()).filter(Boolean));
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders
    }
  });
}

function error(message, status, code, extraHeaders = {}) {
  return json({ error: { message, code } }, status, extraHeaders);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return {};

  let ownOrigin = new URL(request.url).origin;
  const configured = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  if (origin === ownOrigin || configured.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin"
    };
  }
  return {};
}

function isAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  const ownOrigin = new URL(request.url).origin;
  const configured = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return origin === ownOrigin || configured.includes(origin);
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    return false;
  }
  return messages.every((message) => {
    if (!message || typeof message !== "object") return false;
    if (!["system", "user", "assistant", "tool", "developer"].includes(message.role)) return false;
    if (typeof message.content !== "string" && !Array.isArray(message.content)) return false;
    if (Array.isArray(message.content)) {
      return message.content.every((part) => part && typeof part === "object" && typeof part.type === "string");
    }
    return true;
  });
}

export async function onRequestOptions(context) {
  const headers = corsHeaders(context.request, context.env);
  return new Response(null, {
    status: 204,
    headers: {
      ...headers,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400"
    }
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!isAllowedOrigin(request, env)) {
    return error("不允许的请求来源。", 403, "ORIGIN_NOT_ALLOWED");
  }

  const apiKey = String(env.AI_API_KEY || "").trim();
  if (!apiKey) {
    return error("服务端尚未配置 AI_API_KEY。", 500, "MISSING_API_KEY");
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return error("请求必须使用 application/json。", 415, "INVALID_CONTENT_TYPE");
  }

  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (declaredLength > MAX_BODY_BYTES) {
    return error("请求体过大。", 413, "BODY_TOO_LARGE");
  }

  let raw;
  try {
    raw = await request.arrayBuffer();
  } catch {
    return error("无法读取请求体。", 400, "INVALID_BODY");
  }
  if (raw.byteLength > MAX_BODY_BYTES) {
    return error("请求体过大。", 413, "BODY_TOO_LARGE");
  }

  let body;
  try {
    body = JSON.parse(new TextDecoder("utf-8").decode(raw));
  } catch {
    return error("请求体不是有效的 JSON。", 400, "INVALID_JSON");
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return error("请求体必须是 JSON 对象。", 400, "INVALID_BODY");
  }
  if (body.stream !== undefined && typeof body.stream !== "boolean") {
    return error("stream 必须是布尔值。", 400, "INVALID_STREAM");
  }
  const stream = body.stream === true;
  if (!validateMessages(body.messages)) {
    return error("messages 无效：应为 1 到 64 条消息。", 400, "INVALID_MESSAGES");
  }

  const model = String(body.model || DEFAULT_MODEL).trim();
  if (!allowedModels(env).has(model)) {
    return error("该模型不在允许列表中。", 400, "MODEL_NOT_ALLOWED");
  }

  const upstreamBase = String(env.AI_API_BASE_URL || DEFAULT_UPSTREAM).trim();
  let upstreamUrl;
  try {
    upstreamUrl = new URL(upstreamBase);
  } catch {
    return error("服务端 AI_API_BASE_URL 配置无效。", 500, "INVALID_UPSTREAM");
  }
  if (upstreamUrl.protocol !== "https:") {
    return error("服务端上游地址必须使用 HTTPS。", 500, "INVALID_UPSTREAM");
  }

  const upstreamBody = {
    model,
    messages: body.messages,
    stream
  };
  if (body.tools !== undefined) upstreamBody.tools = body.tools;
  if (body.tool_choice !== undefined) upstreamBody.tool_choice = body.tool_choice;
  if (body.temperature !== undefined) upstreamBody.temperature = body.temperature;
  if (body.max_tokens !== undefined) upstreamBody.max_tokens = body.max_tokens;
  if (body.top_p !== undefined) upstreamBody.top_p = body.top_p;
  if (body.presence_penalty !== undefined) upstreamBody.presence_penalty = body.presence_penalty;
  if (body.response_format !== undefined) upstreamBody.response_format = body.response_format;

  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstream = await fetch(upstreamUrl.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "Accept": stream ? "text/event-stream" : "application/json"
      },
      body: JSON.stringify(upstreamBody),
      signal: controller.signal
    });

    if (stream) {
      const upstreamType = (upstream.headers.get("Content-Type") || "").toLowerCase();
      if (!upstream.ok || !upstream.body || !upstreamType.includes("text/event-stream")) {
        const responseText = await upstream.text().catch(() => "");
        let data = null;
        try { data = JSON.parse(responseText); } catch { /* keep null */ }
        const message = data && data.error && data.error.message
          ? String(data.error.message)
          : "模型服务未返回有效的 SSE 流。";
        return error(message, upstream.ok ? 502 : upstream.status,
          upstream.ok ? "INVALID_UPSTREAM_STREAM" : "UPSTREAM_ERROR");
      }

      const reader = upstream.body.getReader();
      const encoder = new TextEncoder();
      const streamTimer = timer;
      timer = null; // 流的生命周期延续到读取结束，由流自身管理超时。
      const bodyStream = new ReadableStream({
        async pull(controller) {
          try {
            const { value, done } = await reader.read();
            if (done) {
              clearTimeout(streamTimer);
              controller.close();
              return;
            }
            controller.enqueue(value instanceof Uint8Array ? value : encoder.encode(String(value)));
          } catch (err) {
            clearTimeout(streamTimer);
            controller.error(err);
          }
        },
        async cancel() {
          clearTimeout(streamTimer);
          try { await reader.cancel(); } catch { /* ignore */ }
        }
      });

      return new Response(bodyStream, {
        status: 200,
        headers: {
          ...corsHeaders(request, env),
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }

    const responseText = await upstream.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch {
      return error("模型服务返回了无法解析的响应。", 502, "INVALID_UPSTREAM_RESPONSE");
    }

    if (!upstream.ok) {
      const message = data && data.error && data.error.message
        ? String(data.error.message)
        : "模型服务请求失败。";
      return error(message, upstream.status, "UPSTREAM_ERROR");
    }

    return json(data, 200, corsHeaders(request, env));
  } catch (err) {
    if (err && err.name === "AbortError") {
      return error("模型服务响应超时。", 504, "UPSTREAM_TIMEOUT");
    }
    return error("无法连接模型服务。", 502, "UPSTREAM_UNREACHABLE");
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function onRequestGet() {
  return error("请使用 POST 请求调用 /api/chat。", 405, "METHOD_NOT_ALLOWED", {
    "Allow": "POST, OPTIONS"
  });
}
