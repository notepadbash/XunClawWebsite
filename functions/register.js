function json(data, status = 200) {
  return Response.json(data, { status });
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const data = new TextEncoder().encode(password);
  const key = await crypto.subtle.importKey(
    "raw", data, "PBKDF2", false, ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 120000, hash: "SHA-256" },
    key,
    256
  );
  const saltHex = [...salt].map((b) => b.toString(16).padStart(2, "0")).join("");
  const hashHex = [...new Uint8Array(bits)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${saltHex}:${hashHex}`;
}

async function verifyCode(db, email, code) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare(
    `SELECT * FROM email_codes
     WHERE email = ? AND expire_at > ?
     ORDER BY id DESC LIMIT 1`
  ).bind(email, now).first();

  if (!row) return { ok: false, error: "验证码不存在或已过期" };
  if (row.attempts >= 5) return { ok: false, error: "尝试次数过多，请重新获取" };
  if (row.code !== code) {
    await db.prepare(`UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?`)
      .bind(row.id).run();
    return { ok: false, error: "验证码错误" };
  }
  return { ok: true };
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => ({}));
  const username = String(body.username || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const code = String(body.code || "").trim();
  const password = String(body.password || "");

  if (username.length < 2) return json({ ok: false, error: "用户名至少 2 位" }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return json({ ok: false, error: "邮箱格式不正确" }, 400);
  if (password.length < 8)
    return json({ ok: false, error: "密码至少 8 位" }, 400);

  const checked = await verifyCode(env.DB, email, code);
  if (!checked.ok) return json(checked, 400);

  const exists = await env.DB.prepare(
    "SELECT id FROM users WHERE email = ?"
  ).bind(email).first();
  if (exists) return json({ ok: false, error: "该邮箱已注册" }, 409);

  const passwordHash = await hashPassword(password);
  const now = Math.floor(Date.now() / 1000);

  await env.DB.prepare(
    `INSERT INTO users(username, email, password_hash, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(username, email, passwordHash, now).run();

  return json({ ok: true });
}
