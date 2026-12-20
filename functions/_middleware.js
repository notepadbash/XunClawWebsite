import { jwtVerify } from "jose";

const PUBLIC_PATHS = new Set([
  "/login.html",
  "/send-code",
  "/register",
  "/login",
  "/logout"
]);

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

  if (PUBLIC_PATHS.has(url.pathname)) {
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
