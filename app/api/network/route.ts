export const runtime = "edge";

const TN10_BLOCKDAG_URL = "https://api-tn10.kaspa.org/info/blockdag";

export async function GET() {
  try {
    const response = await fetch(TN10_BLOCKDAG_URL, {
      headers: { accept: "application/json" },
      cf: { cacheTtl: 10, cacheEverything: true },
    } as RequestInit);
    if (!response.ok) throw new Error(`TN10 node returned HTTP ${response.status}`);
    const data = await response.json() as { virtualDaaScore?: string | number; pastMedianTime?: string | number };
    const virtualDaaScore = Number(data.virtualDaaScore);
    const pastMedianTime = Number(data.pastMedianTime);
    if (!Number.isSafeInteger(virtualDaaScore) || virtualDaaScore <= 0) throw new Error("TN10 node returned an invalid DAA score");
    return Response.json({
      network: "testnet-10",
      virtualDaaScore,
      pastMedianTime: Number.isSafeInteger(pastMedianTime) ? pastMedianTime : null,
      daaPerSecond: 10,
      observedAt: Date.now(),
    }, {
      headers: {
        "cache-control": "public, max-age=10, s-maxage=10",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "TN10 network status is unavailable" }, {
      status: 502,
      headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  }
}
