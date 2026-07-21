import { json, kascovRequestHeaders, runtimeEnv } from "../../lib/server";

export const runtime = "edge";

export async function POST(request: Request) {
  try {
    const body = await request.text();
    if (!body || body.length > 220_000) return json({ error: "交易 JSON 为空或超过 220KB" }, 400);
    JSON.parse(body);
    const base = runtimeEnv().KASCOV_BASE_URL ?? "https://kascov.io";
    const response = await fetch(`${base.replace(/\/$/, "")}/data/testnet-10/preflight`, {
      method: "POST",
      headers: kascovRequestHeaders(request),
      body,
    });
    const raw = await response.text();
    return new Response(raw, {
      status: response.status,
      headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "交易预检失败" }, 400);
  }
}
