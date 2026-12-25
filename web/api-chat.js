// 网站调用封装。此文件不包含任何密钥，也不会在页面中显示接口配置。
// 用法：import { chat } from "./api-chat.js";
// const result = await chat({ model: "qwen/qwen3.5-4b", messages: [{ role: "user", content: "你好" }] });

export async function chat(payload, options = {}) {
  const endpoint = options.endpoint || "/api/chat";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: payload.model || "qwen/qwen3.5-4b",
      messages: payload.messages,
      stream: false,
      ...(payload.tools ? { tools: payload.tools } : {}),
      ...(payload.tool_choice !== undefined ? { tool_choice: payload.tool_choice } : {}),
      ...(payload.temperature !== undefined ? { temperature: payload.temperature } : {}),
      ...(payload.max_tokens !== undefined ? { max_tokens: payload.max_tokens } : {})
    })
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data && data.error && data.error.message
      ? data.error.message
      : `请求失败（HTTP ${response.status}）`;
    throw new Error(message);
  }
  return data;
}
