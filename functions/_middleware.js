import { jwtVerify } from "jose";

// 登录保护总开关：false = 全站免登录；改回 true 可恢复登录保护
const AUTH_ENABLED = false;

const PUBLIC_PATHS = new Set([
  "/login.html",
  "/send-code",
  "/register",
  "/login",
  "/logout",
  // 版本检查与公告页：客户端程序与未登录用户需要访问
  "/ver",
  "/ver.html",
  "/notice.html"
]);

// 客户端安装包 / 更新程序下载，均为公开资源
const PUBLIC_PREFIXES = ["/XunClaw/"];

function getSecret(env) {
  return new TextEncoder().encode(env.JWT_SECRET);
}

async function isAuthed(request, env) {
  const cookie = request.headers.get("Cookie") || "";
  const token = cookie
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith("xunclaw_token="));

  if (!token) return false;
  const jwt = token.slice("xunclaw_token=".length);

  try {
    await jwtVerify(jwt, getSecret(env));
    return true;
  } catch {
    return false;
  }
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (!AUTH_ENABLED) {
    return next();
  }

  if (PUBLIC_PATHS.has(url.pathname)) {
    return next();
  }

  if (PUBLIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    return next();
  }

  if (await isAuthed(request, env)) {
    return next();
  }

  if (url.pathname.startsWith("/api/")) {
    return Response.json({ ok: false, error: "未登录" }, { status: 401 });
  }

  return Response.redirect(new URL("/login.html", url.origin), 302);
}
