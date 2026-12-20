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

  // 调用独立发信服务（腾讯云函数 / 自建 Node 服务器），由它通过 QQ/163 SMTP 发送
  // 验证码由本函数生成，register.js 的校验逻辑无需改动
  const apiUrl = String(env.MAIL_API_URL || "").replace(/\/$/, "");
  if (!apiUrl) {
    return json({ ok: false, error: "发信服务未配置" }, 500);
  }

  const code = randomCode();

  let res;
  try {
    res = await fetch(`${apiUrl}/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Mail-Token": env.MAIL_TOKEN || ""
      },
      body: JSON.stringify({ email, code })
    });
  } catch {
    return json({ ok: false, error: "发信服务连接失败" }, 502);
  }

  const result = await res.json().catch(() => ({}));
  if (!res.ok || !result.ok) {
    // 发信失败不写 D1，避免占用 60 秒限流名额，用户可立即重试
    return json({ ok: false, error: "邮件发送失败", detail: result.error || "" }, 502);
  }

  // 发信成功后才落库，供 register.js 校验
  const expireAt = now + 5 * 60;
  await env.DB.prepare(
    `INSERT INTO email_codes(email, code, expire_at, attempts, created_at)
     VALUES (?, ?, ?, 0, ?)`
  ).bind(email, code, expireAt, now).run();

  return json({ ok: true });
}
