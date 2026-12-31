const DEFAULT_UPSTREAM = "https://ai.mxaomg.com/v1/chat/completions";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

// 只读代理：通过 Cloudflare 服务端密钥查询上游可用模型清单。
export async function onRequestGet(context) {
  const { env } = context;
  const apiKey = String(env.AI_API_KEY || "").trim();
  if (!apiKey) {
    return json({ error: { message: "服务端尚未配置 AI_API_KEY。", code: "MISSING_API_KEY" } }, 500);
  }

  const upstreamBase = String(env.AI_API_BASE_URL || DEFAULT_UPSTREAM).trim();
  let modelsUrl;
  try {
    const u = new URL(upstreamBase);
    modelsUrl = new URL("/v1/models", u.origin).toString();
  } catch {
    return json({ error: { message: "服务端 AI_API_BASE_URL 配置无效。", code: "INVALID_UPSTREAM" } }, 500);
  }

  try {
    const upstream = await fetch(modelsUrl, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Accept": "application/json"
      }
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch {
    return json({ error: { message: "无法连接模型服务。", code: "UPSTREAM_UNREACHABLE" } }, 502);
  }
}
