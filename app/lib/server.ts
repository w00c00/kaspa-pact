import { env } from "cloudflare:workers";

export function runtimeEnv(): Record<string, string | undefined> {
  return env as unknown as Record<string, string | undefined>;
}

export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export function kascovRequestHeaders(request: Request) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const cloudflareIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cloudflareIp && /^[0-9a-f:.]{3,64}$/i.test(cloudflareIp)) headers["x-forwarded-for"] = cloudflareIp;
  return headers;
}

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
