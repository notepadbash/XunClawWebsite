// 网站调用封装。此文件不包含任何密钥，也不会在页面中显示接口配置。
// JSON: const result = await chat({ model, messages });
// 流式: await chatStream({ model, messages }, { onDelta(text) { ... } });

function requestBody(payload) {
  return JSON.stringify({
    model: payload.model || "qwen/qwen3.5-4b",
    messages: payload.messages,
    stream: payload.stream === true,
    ...(payload.tools ? { tools: payload.tools } : {}),
    ...(payload.tool_choice !== undefined ? { tool_choice: payload.tool_choice } : {}),
    ...(payload.temperature !== undefined ? { temperature: payload.temperature } : {}),
    ...(payload.max_tokens !== undefined ? { max_tokens: payload.max_tokens } : {}),
    ...(payload.top_p !== undefined ? { top_p: payload.top_p } : {}),
    ...(payload.response_format !== undefined ? { response_format: payload.response_format } : {})
  });
}

async function post(payload, options) {
  return fetch(options.endpoint || "/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(payload.stream === true ? { Accept: "text/event-stream" } : {})
    },
    ...(options.signal ? { signal: options.signal } : {}),
    body: requestBody(payload)
  });
}

async function responseError(response) {
  const data = await response.json().catch(() => null);
  const message = data && data.error && data.error.message
    ? data.error.message
    : `请求失败（HTTP ${response.status}）`;
  throw new Error(message);
}

export async function chat(payload, options = {}) {
  if (payload.stream === true) return chatStream(payload, options);
  const response = await post(payload, options);
  if (!response.ok) await responseError(response);
  return response.json();
}

export async function chatStream(payload, options = {}) {
  const response = await post({ ...payload, stream: true }, options);
  if (!response.ok) await responseError(response);
  if (!response.body) throw new Error("当前浏览器不支持流式读取。");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let finishReason = "";
  const chunks = [];

  function consumeEvent(event) {
    const dataLines = event.split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (!dataLines.length) return;
    const data = dataLines.join("\n").trim();
    if (!data || data === "[DONE]") return;

    let parsed;
    try { parsed = JSON.parse(data); } catch { return; }
    if (parsed.error) {
      throw new Error(parsed.error.message || "模型流式请求失败。");
    }
    chunks.push(parsed);
    const choice = parsed.choices && parsed.choices[0];
    const delta = choice && choice.delta ? choice.delta.content : "";
    if (typeof delta === "string" && delta) {
      content += delta;
      if (typeof options.onDelta === "function") options.onDelta(delta, { content, parsed });
    }
    if (choice && choice.finish_reason) finishReason = choice.finish_reason;
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      for (const event of events) consumeEvent(event);
      if (done) break;
    }
    if (buffer.trim()) consumeEvent(buffer);
  } finally {
    reader.releaseLock();
  }

  const result = { content, finishReason, chunks };
  if (typeof options.onDone === "function") options.onDone(result);
  return result;
}
