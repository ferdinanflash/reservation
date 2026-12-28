// Whiteout Stats SvS history proxy for State 3475 and President-configured enemy States.
// The API key is stored in Supabase Edge Function secrets and never reaches the browser.
const API_BASE = "https://api.whiteoutstats.com/v1";
const DEFAULT_STATE_ID = 3475;
const CACHE_MS = 5 * 60 * 1000;
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" };
const cache = new Map<number, { at: number; payload: Record<string, unknown> }>();
function reply(status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...jsonHeaders, ...extra } });
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET" && req.method !== "POST") return reply(405, { error: "GET or POST only" });
  let body: Record<string, unknown> = {};
  if (req.method === "POST") {
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
    } catch { return reply(400, { error: "Invalid JSON body" }); }
  }
  const urlState = new URL(req.url).searchParams.get("stateId");
  const stateId = Number(body.stateId ?? urlState ?? DEFAULT_STATE_ID);
  if (!Number.isInteger(stateId) || stateId < 1000 || stateId > 10000) {
    return reply(400, { error: "Invalid State ID. Expected an integer between 1000 and 10000." });
  }
  const cached = cache.get(stateId);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return reply(200, { ...cached.payload, proxy_cached: true });
  }
  const apiKey = (Deno.env.get("WOS_STATS_API_KEY") || "").trim();
  if (!apiKey) return reply(503, { error: "WOS_STATS_API_KEY secret is not configured for this Supabase project." });
  try {
    const upstream = await fetch(`${API_BASE}/states/${stateId}/svs/history`, {
      headers: { "Authorization": `Bearer ${apiKey}`, "Accept": "application/json" },
      signal: AbortSignal.timeout(25000),
    });
    const raw = await upstream.text();
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw);
      payload = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
    } catch { return reply(502, { error: "Whiteout Stats API returned invalid JSON." }); }
    if (!upstream.ok) {
      const retryAfter = upstream.headers.get("retry-after");
      return reply(upstream.status === 429 ? 429 : 502, {
        error: "Whiteout Stats API request failed.",
        stateId,
        upstream_status: upstream.status,
        detail: typeof payload.message === "string" ? payload.message : typeof payload.error === "string" ? payload.error : null,
      }, retryAfter ? { "Retry-After": retryAfter } : {});
    }
    if (!Array.isArray(payload.svs)) return reply(502, { error: "Whiteout Stats API response did not contain an SvS history list.", stateId });
    const result = { ...payload, source: "whiteout-stats", stateId, fetched_at: new Date().toISOString() };
    cache.set(stateId, { at: Date.now(), payload: result });
    return reply(200, { ...result, proxy_cached: false });
  } catch (error) {
    console.error("wos-svs-history upstream error:", error);
    return reply(502, { error: "Could not reach Whiteout Stats API.", stateId });
  }
});
