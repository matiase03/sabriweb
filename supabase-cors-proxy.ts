// Supabase Edge Function: cors-proxy
// Desplegala en Supabase -> Edge Functions -> Deploy a new function -> Via Editor
// Nombre exacto: cors-proxy

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "0.0.0.0" || h.endsWith(".local")) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Solo GET permitido" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const reqUrl = new URL(req.url);
  const target = (reqUrl.searchParams.get("url") || "").trim();
  if (!target) {
    return new Response(JSON.stringify({ error: "Falta parámetro url" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return new Response(JSON.stringify({ error: "URL inválida" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || isBlockedHost(parsed.hostname)) {
    return new Response(JSON.stringify({ error: "Host no permitido" }), {
      status: 403,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      method: "GET",
      headers: {
        "Accept": "application/json, text/plain, */*",
        "User-Agent": "Mozilla/5.0 (Linux; Android 14) SabriPlayer/1.0",
      },
    });
    const body = await upstream.text();
    const ct = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    return new Response(body, {
      status: upstream.status,
      headers: { ...CORS_HEADERS, "Content-Type": ct },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: "Error consultando destino", detail: String(err) }),
      {
        status: 502,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }
});
