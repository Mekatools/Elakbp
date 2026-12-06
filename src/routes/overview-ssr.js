function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatHighlightedTitleHtml(title) {
  const words = String(title || "Elakbp Campus Fests").trim().split(/\s+/);
  if (words.length <= 1) {
    return `<mark class="hl-word">${escapeHtml(words[0] || "Elakbp")}</mark>`;
  }
  const last = words[words.length - 1];
  const targetIdx = /^\d{4}$/.test(last) && words.length >= 2 ? words.length - 2 : words.length - 1;
  return words
    .map((w, i) => (i === targetIdx ? `<mark class="hl-word">${escapeHtml(w)}</mark>` : escapeHtml(w)))
    .join(" ");
}

function formatRangeInTz(startIso, endIso, timeZone) {
  if (!startIso && !endIso) return "Dates to be announced";
  const fmt = new Intl.DateTimeFormat("en-IN", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric"
  });
  const s = startIso ? fmt.format(new Date(startIso)) : "";
  const e = endIso ? fmt.format(new Date(endIso)) : "";
  if (s && e && s !== e) return `${s} – ${e}`;
  return s || e || "Dates to be announced";
}

function computeCountdownTiles(fest, nowMs) {
  if (!fest || !fest.starts_at) {
    return {
      pillClass: "pill pill--upcoming",
      pillText: "Upcoming",
      kickerText: "Schedule dates coming soon",
      days: "--",
      hours: "--",
      mins: "--",
      secs: "--"
    };
  }
  const startMs = Date.parse(fest.starts_at);
  const endMs = fest.ends_at ? Date.parse(fest.ends_at) : null;
  if (Number.isNaN(startMs)) {
    return {
      pillClass: "pill pill--upcoming",
      pillText: "Upcoming",
      kickerText: "Schedule dates coming soon",
      days: "--",
      hours: "--",
      mins: "--",
      secs: "--"
    };
  }

  if (nowMs < startMs) {
    const totalSec = Math.floor((startMs - nowMs) / 1000);
    const open = fest.registration_status === "open";
    return {
      pillClass: open ? "pill pill--open" : "pill pill--upcoming",
      pillText: open ? "Registrations Open" : "Upcoming",
      kickerText: "Countdown to kickoff",
      days: String(Math.floor(totalSec / 86400)),
      hours: String(Math.floor((totalSec % 86400) / 3600)).padStart(2, "0"),
      mins: String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0"),
      secs: String(totalSec % 60).padStart(2, "0")
    };
  }

  if (!endMs || nowMs <= endMs) {
    const remSec = endMs ? Math.max(0, Math.floor((endMs - nowMs) / 1000)) : 0;
    return {
      pillClass: "pill pill--live",
      pillText: "Live Now",
      kickerText: endMs ? "Happening now — ends in" : "Festival live on campus",
      days: endMs ? String(Math.floor(remSec / 86400)) : "0",
      hours: endMs ? String(Math.floor((remSec % 86400) / 3600)).padStart(2, "0") : "00",
      mins: endMs ? String(Math.floor((remSec % 3600) / 60)).padStart(2, "0") : "00",
      secs: endMs ? String(remSec % 60).padStart(2, "0") : "00"
    };
  }

  return {
    pillClass: "pill pill--closed",
    pillText: "Ended",
    kickerText: "Festival wrapped — see archive",
    days: "0",
    hours: "00",
    mins: "00",
    secs: "00"
  };
}

export async function handleOverviewPage(request, env) {
  const assetUrl = new URL("/index.html", request.url);
  const assetResponse = await env.ASSETS.fetch(new Request(assetUrl, { method: "GET" }));
  if (!assetResponse.ok) {
    return assetResponse;
  }

  let settingsMap = {
    site_name: "Elakbp",
    college_name: "KBP College, Vashi",
    dept_name: "Event & Festival Management Department",
    timezone: env.SITE_TIMEZONE || "Asia/Kolkata"
  };
  let activeFest = null;

  try {
    const [settingsRes, festRow] = await Promise.all([
      env.DB.prepare("SELECT id, value FROM settings LIMIT 20").all(),
      env.DB.prepare(
        `SELECT id, slug, title, tagline, venue, starts_at, ends_at,
                poster_key, poster_width, poster_height, registration_status
         FROM fests WHERE is_active = 1 AND status = 'published' LIMIT 1`
      ).first()
    ]);
    for (const row of settingsRes.results || []) {
      settingsMap[row.id] = row.value;
    }
    activeFest = festRow || null;
  } catch {
    // Graceful fallback to static HTML shell
  }

  const nowIso = new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const tz = settingsMap.timezone || "Asia/Kolkata";
  const heroHeading = activeFest
    ? activeFest.title
    : `${settingsMap.site_name} Campus Fests`;
  const pageTitle = activeFest
    ? `${activeFest.title} — ${settingsMap.site_name} (${settingsMap.college_name})`
    : `${settingsMap.site_name} — ${settingsMap.dept_name}, ${settingsMap.college_name}`;
  const description = activeFest?.tagline
    ? activeFest.tagline
    : `Student-led festivals, competitions, schedules, and memories from ${settingsMap.college_name}.`;
  const cd = computeCountdownTiles(activeFest, nowMs);
  const origin = new URL(request.url).origin;

  const rewriter = new HTMLRewriter()
    .on("title", {
      element(el) {
        el.setInnerContent(pageTitle);
      }
    })
    .on('meta[name="description"]', {
      element(el) {
        el.setAttribute("content", description);
      }
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute("content", pageTitle);
      }
    })
    .on('meta[property="og:description"]', {
      element(el) {
        el.setAttribute("content", description);
      }
    })
    .on('meta[property="og:url"]', {
      element(el) {
        el.setAttribute("content", `${origin}/`);
      }
    })
    .on("head", {
      element(el) {
        if (activeFest?.poster_key) {
          const safePosterUrl = `${origin}/media/${encodeURIComponent(activeFest.poster_key).replace(/%2F/g, "/")}`;
          el.append(`<meta property="og:image" content="${safePosterUrl}">`, { html: true });
        }
      }
    })
    .on("#overview-root", {
      element(el) {
        el.setAttribute("data-server-now", nowIso);
        el.setAttribute("data-timezone", tz);
        if (activeFest) {
          el.setAttribute("data-fest-id", activeFest.id);
          if (activeFest.starts_at) el.setAttribute("data-starts-at", activeFest.starts_at);
          if (activeFest.ends_at) el.setAttribute("data-ends-at", activeFest.ends_at);
          el.setAttribute("data-reg-status", activeFest.registration_status || "coming_soon");
        }
      }
    })
    .on("#hero-kicker", {
      element(el) {
        el.setInnerContent(`${settingsMap.college_name} · ${settingsMap.dept_name}`);
      }
    })
    .on("#hero-status-pill", {
      element(el) {
        el.setAttribute("class", cd.pillClass);
        el.setInnerContent(`<span class="pill-dot"></span>${escapeHtml(cd.pillText)}`, { html: true });
      }
    })
    .on("#hero-title", {
      element(el) {
        el.setInnerContent(formatHighlightedTitleHtml(heroHeading), { html: true });
      }
    })
    .on("#hero-tagline", {
      element(el) {
        el.setInnerContent(description);
      }
    })
    .on("#hero-dates", {
      element(el) {
        el.setInnerContent(
          activeFest ? formatRangeInTz(activeFest.starts_at, activeFest.ends_at, tz) : "Dates to be announced"
        );
      }
    })
    .on("#hero-venue", {
      element(el) {
        el.setInnerContent(activeFest?.venue || settingsMap.college_name);
      }
    })
    .on("#countdown-kicker", {
      element(el) {
        el.setInnerContent(cd.kickerText);
      }
    })
    .on("#cd-days", { element(el) { el.setInnerContent(cd.days); } })
    .on("#cd-hours", { element(el) { el.setInnerContent(cd.hours); } })
    .on("#cd-mins", { element(el) { el.setInnerContent(cd.mins); } })
    .on("#cd-secs", { element(el) { el.setInnerContent(cd.secs); } })
    .on("#hero-cta", {
      element(el) {
        if (activeFest) {
          el.setAttribute("href", `/events?festId=${encodeURIComponent(activeFest.id)}`);
        }
      }
    })
    .on("#hero-poster-wrap", {
      element(el) {
        if (activeFest?.poster_key) {
          const src = `/media/${encodeURIComponent(activeFest.poster_key).replace(/%2F/g, "/")}`;
          const w = activeFest.poster_width || 800;
          const h = activeFest.poster_height || 1000;
          el.setAttribute("class", "ticket-poster-box");
          el.setInnerContent(
            `<img class="hero-poster-img" src="${src}" width="${w}" height="${h}" alt="Official festival poster">`,
            { html: true }
          );
        }
      }
    });

  const transformed = rewriter.transform(assetResponse);
  const headers = new Headers(transformed.headers);
  headers.set("Cache-Control", "public, max-age=30");
  return new Response(transformed.body, {
    status: transformed.status,
    headers
  });
}
