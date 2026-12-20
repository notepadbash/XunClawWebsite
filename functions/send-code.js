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

  const code = randomCode();
  const expireAt = now + 5 * 60;

  await env.DB.prepare(
    `INSERT INTO email_codes(email, code, expire_at, attempts, created_at)
     VALUES (?, ?, ?, 0, ?)`
  ).bind(email, code, expireAt, now).run();

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email],
      subject: "XunClaw 注册验证码",
      html: `<p>你的验证码：<b>${code}</b></p><p>5 分钟内有效。</p>`
    })
  });

  if (!res.ok) {
    const text = await res.text();
    return json({ ok: false, error: "邮件发送失败", detail: text }, 502);
  }

  return json({ ok: true });
}
