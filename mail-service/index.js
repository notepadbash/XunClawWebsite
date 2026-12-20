/**
 * XunClaw 独立发信服务
 * 运行环境：腾讯云函数 SCF（Node.js 18+）/ 任意 Node 服务器
 * 作用：通过 QQ/163 SMTP 用授权码发送验证码邮件，供 Cloudflare Pages 的 /send-code 调用
 *
 * 本地运行：
 *   npm install
 *   DEV_MODE=true node index.js        # 开发模式：不真实发信，验证码打印在控制台
 *   node index.js                      # 正常模式：需要配置 SMTP 环境变量
 *
 * 环境变量：
 *   SMTP_HOST    SMTP 服务器，默认 smtp.qq.com（163 用 smtp.163.com）
 *   SMTP_PORT    SMTP 端口，默认 465
 *   SMTP_USER    发件邮箱账号
 *   SMTP_PASS    SMTP 授权码（不是邮箱登录密码）
 *   SENDER_NAME  发件人显示名，默认 XunClaw
 *   MAIL_TOKEN   鉴权令牌，必须与 Cloudflare 端的 MAIL_TOKEN 一致
 *   PORT         本地监听端口，默认 3000（腾讯云函数会忽略此值）
 *   DEV_MODE     true 时不真实发信
 */

const http = require("http");
const nodemailer = require("nodemailer");

const SMTP_HOST = process.env.SMTP_HOST || "smtp.qq.com";
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const SMTP_USER = process.env.SMTP_USER || "";
const SMTP_PASS = process.env.SMTP_PASS || "";
const SENDER_NAME = process.env.SENDER_NAME || "XunClaw";
const MAIL_TOKEN = process.env.MAIL_TOKEN || "";
const PORT = Number(process.env.PORT || 3000);
const DEV_MODE = process.env.DEV_MODE === "true";

const transporter = nodemailer.createTransport({
  host: SMTP_HOST,
  port: SMTP_PORT,
  secure: SMTP_PORT === 465, // 465 用 SSL，587/25 用 STARTTLS
  auth: SMTP_USER && SMTP_PASS ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000,
});

function json(res, data, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, X-Mail-Token",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error("请求体过大"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("无效的 JSON"));
      }
    });
    req.on("error", reject);
  });
}

async function handleSend(req, res) {
  // 鉴权：防止接口被任意调用（否则他人可借你的邮箱发垃圾邮件）
  const token = req.headers["x-mail-token"] || "";
  if (!MAIL_TOKEN || token !== MAIL_TOKEN) {
    return json(res, { ok: false, error: "未授权" }, 401);
  }

  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    return json(res, { ok: false, error: e.message }, 400);
  }

  const email = String(body.email || "").trim().toLowerCase();
  const code = String(body.code || "").trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(res, { ok: false, error: "邮箱格式不正确" }, 400);
  }
  if (!/^\d{6}$/.test(code)) {
    return json(res, { ok: false, error: "验证码格式不正确" }, 400);
  }

  const subject = `${SENDER_NAME} 验证码 ${code}`;
  const text = `你的验证码是：${code}\n5 分钟内有效。如非本人操作，请忽略此邮件。`;
  const html = `
    <div style="font-family:Arial,'Microsoft YaHei',sans-serif;line-height:1.7;color:#222;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">
      <h2 style="margin:0 0 16px;font-size:20px;color:#111">${SENDER_NAME} · 身份验证</h2>
      <p style="margin:0 0 12px">你正在进行邮箱验证，本次验证码为：</p>
      <p style="margin:0 0 16px;font-size:30px;font-weight:700;letter-spacing:8px;color:#2563eb">${code}</p>
      <p style="margin:0 0 8px">验证码有效期为 <b>5 分钟</b>，请勿转发给他人。</p>
      <p style="margin:0;color:#888;font-size:13px">这是一封自动发送的邮件，请勿直接回复。若非本人操作，请忽略此邮件。</p>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0 12px">
      <p style="margin:0;color:#aaa;font-size:12px">${SENDER_NAME} 验证服务</p>
    </div>
  `;

  if (DEV_MODE) {
    console.log(`[开发模式] 收件人=${email} 验证码=${code}（未真实发信）`);
    return json(res, { ok: true, devMode: true });
  }

  if (!SMTP_USER || !SMTP_PASS) {
    return json(res, { ok: false, error: "发信服务未配置 SMTP 账号" }, 500);
  }

  try {
    await transporter.sendMail({
      // SMTP 协议强制要求 from 含邮箱地址；显示名设为 SENDER_NAME，客户端通常只显示名称
      from: { name: SENDER_NAME, address: SMTP_USER },
      to: email,
      subject,
      text,
      html,
    });
    return json(res, { ok: true });
  } catch (e) {
    console.error("[发送失败]", e && e.message ? e.message : e);
    return json(res, { ok: false, error: "邮件发送失败", detail: String(e && e.message ? e.message : e) }, 502);
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return json(res, { ok: true }, 204);

  if (req.method === "GET" && req.url === "/health") {
    return json(res, {
      ok: true,
      smtpConfigured: Boolean(SMTP_USER && SMTP_PASS),
      devMode: DEV_MODE,
      smtpHost: SMTP_HOST,
    });
  }

  if (req.method === "POST" && (req.url === "/send" || req.url === "/")) {
    return handleSend(req, res);
  }

  return json(res, { ok: false, error: "Not found" }, 404);
});

// 腾讯云函数 SCF 要求监听 0.0.0.0；本地运行同样适用
server.listen(PORT, "0.0.0.0", () => {
  console.log(`发信服务已启动，监听 0.0.0.0:${PORT}`);
  console.log(`模式：${DEV_MODE ? "开发模式（不真实发信）" : "正常模式"}；SMTP：${SMTP_HOST}:${SMTP_PORT}`);
});
