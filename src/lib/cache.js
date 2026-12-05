const CACHE_ORIGIN = "https://elakbp-cache.internal";

function cacheUrlsFor(requestUrl) {
  const url = new URL(requestUrl);
  const pathAndQuery = `${url.pathname}${url.search}`;
  return {
    freshKey: new Request(`${CACHE_ORIGIN}/fresh${pathAndQuery}`, { method: "GET" }),
    staleKey: new Request(`${CACHE_ORIGIN}/stale${pathAndQuery}`, { method: "GET" })
  };
}

function withLiveServerNow(payload, isStale) {
  const cloned = {
    ...payload,
    serverNow: new Date().toISOString()
  };
  if (isStale) {
    cloned.stale = true;
  }
  return cloned;
}

export async function cachedPublicJson(request, ctx, { ttlSeconds = 60 }, computePayload) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const { freshKey, staleKey } = cacheUrlsFor(request.url);

  if (cache) {
    try {
      const hit = await cache.match(freshKey);
      if (hit) {
        const data = await hit.json();
        return new Response(JSON.stringify(withLiveServerNow(data, false)), {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${ttlSeconds}`,
            "X-Cache-Status": "HIT"
          }
        });
      }
    } catch {
      // Cache lookup failed; fall through to compute
    }
  }

  try {
    const payload = await computePayload();
    const baseBody = JSON.stringify({
      ok: true,
      serverNow: new Date().toISOString(),
      ...payload
    });

    if (cache) {
      const freshResp = new Response(baseBody, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${ttlSeconds}`
        }
      });
      const staleResp = new Response(baseBody, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=86400"
        }
      });
      ctx.waitUntil(
        Promise.allSettled([cache.put(freshKey, freshResp), cache.put(staleKey, staleResp)])
      );
    }

    return new Response(baseBody, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${ttlSeconds}`,
        "X-Cache-Status": "MISS"
      }
    });
  } catch (err) {
    // Free-tier / D1 outage fallback: serve last known stale cache instead of a blank page
    if (cache) {
      try {
        const staleHit = await cache.match(staleKey);
        if (staleHit) {
          const staleData = await staleHit.json();
          return new Response(JSON.stringify(withLiveServerNow(staleData, true)), {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "public, max-age=15",
              "X-Cache-Status": "STALE"
            }
          });
        }
      } catch {
        // Ignore stale cache read failure and rethrow original error
      }
    }
    throw err;
  }
}

export async function purgePublicCaches() {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  if (!cache) return;

  const basePaths = [
    "/api/public/overview",
    "/api/public/announcements",
    "/api/public/events",
    "/api/public/schedule",
    "/api/public/council",
    "/api/public/archive"
  ];

  await Promise.allSettled(
    basePaths.map((p) => cache.delete(new Request(`${CACHE_ORIGIN}/fresh${p}`, { method: "GET" })))
  );
}
