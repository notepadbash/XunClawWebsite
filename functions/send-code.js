function json(data, status = 200) {
  return Response.json(data, { status });
}

function randomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ ok: false, error: "邮箱格式不正确" }, 400);
  }

  const now = Math.floor(Date.now() / 1000);

  const recent = await env.DB.prepare(
    `SELECT created_at FROM email_codes
     WHERE email = ?
     ORDER BY id DESC LIMIT 1`
  ).bind(email).first();

  if (recent && now - recent.created_at < 60) {
    return json({ ok: false, error: "发送太频繁，请 60 秒后再试" }, 429);
  }

  // Mailjet Send API v3.1 —— 直接在 Pages Functions 中调用，无需独立发信服务
  const apiKey = String(env.MAILJET_API_KEY || "").trim();
  const apiSecret = String(env.MAILJET_API_SECRET || "").trim();
  const sender = String(env.MAILJET_SENDER_EMAIL || "").trim();
  if (!apiKey || !apiSecret || !sender) {
    return json({ ok: false, error: "邮件服务未配置" }, 500);
  }

  const code = randomCode();

  let res;
  try {
    res = await fetch("https://api.mailjet.com/v3.1/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${btoa(`${apiKey}:${apiSecret}`)}`
      },
      body: JSON.stringify({
        Messages: [{
          From: { Email: sender, Name: "XunClaw" },
          To: [{ Email: email }],
          Subject: "XunClaw 验证码",
          TextPart: `你的验证码：${code}\n5 分钟内有效。如非本人操作请忽略。`,
          HTMLPart: `<p>你的验证码：<b style="font-size:22px">${code}</b></p><p>5 分钟内有效。如非本人操作请忽略此邮件。</p>`
        }]
      })
    });
  } catch {
    return json({ ok: false, error: "邮件服务连接失败" }, 502);
  }

  const result = await res.json().catch(() => ({}));
  const message = result.Messages?.[0] || {};
  if (!res.ok || message.Status !== "success") {
    // 发信失败不写 D1，避免占用 60 秒限流名额，用户可立即重试
    return json({ ok: false, error: "邮件发送失败", detail: message.ErrorMessage || "" }, 502);
  }

  // 发信成功后才落库，供 register.js 校验
  const expireAt = now + 5 * 60;
  await env.DB.prepare(
    `INSERT INTO email_codes(email, code, expire_at, attempts, created_at)
     VALUES (?, ?, ?, 0, ?)`
  ).bind(email, code, expireAt, now).run();

  return json({ ok: true });
}
