import {
  apiFetch,
  applySiteSettings,
  el,
  formatDateRange,
  formatTime,
  initReveal,
  initShell,
  renderEmpty,
  renderError,
  renderSkeleton
} from "./shell.js";
import { createIcon } from "./icons.js";

initShell("overview");

const root = document.getElementById("overview-root");
const heroStatusEl = document.getElementById("hero-status-pill");
const cdKickerEl = document.getElementById("countdown-kicker");
const cdDaysEl = document.getElementById("cd-days");
const cdHoursEl = document.getElementById("cd-hours");
const cdMinsEl = document.getElementById("cd-mins");
const cdSecsEl = document.getElementById("cd-secs");
const heroLineupPeekEl = document.getElementById("hero-lineup-peek");

const annSection = document.getElementById("announcements-section");
const annTextEl = document.getElementById("ann-text");
const annBadgeEl = document.getElementById("ann-badge");
const annCounterEl = document.getElementById("ann-counter");
const annPrevBtn = document.getElementById("ann-prev");
const annNextBtn = document.getElementById("ann-next");
const annPauseBtn = document.getElementById("ann-pause");

const bentoContainer = document.getElementById("bento-container");
const festsContainer = document.getElementById("dept-fests-list");
const tributeContainer = document.getElementById("tribute-list");

let clockOffsetMs = 0;
let countdownTimerId = null;
let currentFest = null;

function syncServerClock(serverNowIso) {
  if (!serverNowIso) return;
  const serverMs = Date.parse(serverNowIso);
  if (!Number.isNaN(serverMs)) {
    clockOffsetMs = serverMs - Date.now();
  }
}

function syncedNowMs() {
  return Date.now() + clockOffsetMs;
}

function setStatusPill(kind, label) {
  if (!heroStatusEl) return;
  heroStatusEl.className = `pill pill--${kind}`;
  heroStatusEl.replaceChildren(el("span", { className: "pill-dot" }), label);
}

function setTiles(days, hours, mins, secs) {
  if (cdDaysEl) cdDaysEl.textContent = days;
  if (cdHoursEl) cdHoursEl.textContent = hours;
  if (cdMinsEl) cdMinsEl.textContent = mins;
  if (cdSecsEl) cdSecsEl.textContent = secs;
}

function updateCountdown() {
  if (!cdKickerEl) return;

  if (!currentFest || !currentFest.starts_at) {
    cdKickerEl.textContent = "Schedule dates coming soon";
    setTiles("--", "--", "--", "--");
    setStatusPill("upcoming", "Upcoming");
    return;
  }

  const nowMs = syncedNowMs();
  const startMs = Date.parse(currentFest.starts_at);
  const endMs = currentFest.ends_at ? Date.parse(currentFest.ends_at) : null;

  if (Number.isNaN(startMs)) {
    cdKickerEl.textContent = "Schedule dates coming soon";
    setTiles("--", "--", "--", "--");
    setStatusPill("upcoming", "Upcoming");
    return;
  }

  if (nowMs < startMs) {
    const totalSec = Math.floor((startMs - nowMs) / 1000);
    cdKickerEl.textContent = "Countdown to kickoff";
    setTiles(
      String(Math.floor(totalSec / 86400)),
      String(Math.floor((totalSec % 86400) / 3600)).padStart(2, "0"),
      String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0"),
      String(totalSec % 60).padStart(2, "0")
    );
    const open = currentFest.registration_status === "open";
    setStatusPill(open ? "open" : "upcoming", open ? "Registrations Open" : "Upcoming");
  } else if (!endMs || nowMs <= endMs) {
    const remSec = endMs ? Math.max(0, Math.floor((endMs - nowMs) / 1000)) : 0;
    cdKickerEl.textContent = endMs ? "Live now — ends in" : "Live on campus";
    setTiles(
      endMs ? String(Math.floor(remSec / 86400)) : "0",
      endMs ? String(Math.floor((remSec % 86400) / 3600)).padStart(2, "0") : "00",
      endMs ? String(Math.floor((remSec % 3600) / 60)).padStart(2, "0") : "00",
      endMs ? String(remSec % 60).padStart(2, "0") : "00"
    );
    setStatusPill("live", "Live Now");
  } else {
    cdKickerEl.textContent = "Festival wrapped — see archive";
    setTiles("0", "00", "00", "00");
    setStatusPill("closed", "Ended");
  }
}

function startCountdown(fest) {
  currentFest = fest;
  if (countdownTimerId) clearInterval(countdownTimerId);
  updateCountdown();
  countdownTimerId = setInterval(updateCountdown, 1000);
}

if (root) {
  syncServerClock(root.dataset.serverNow);
  if (root.dataset.startsAt || root.dataset.festId) {
    startCountdown({
      id: root.dataset.festId || "",
      starts_at: root.dataset.startsAt || null,
      ends_at: root.dataset.endsAt || null,
      registration_status: root.dataset.regStatus || "coming_soon"
    });
  }
}

// ---- Calm Announcements Banner ----
let announcements = [];
let annIndex = 0;
let annPaused = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let annRotateTimer = null;
let annPollTimer = null;

function renderAnnouncement(announceLive = false) {
  if (!annSection || !annTextEl || !annBadgeEl) return;
  if (!announcements.length) {
    annSection.classList.add("is-hidden");
    return;
  }
  annSection.classList.remove("is-hidden");
  if (annIndex >= announcements.length) annIndex = 0;
  const item = announcements[annIndex];
  const isUrgent = item.severity === "urgent";

  annSection.classList.toggle("announcements-bar--urgent", isUrgent);
  annBadgeEl.className = isUrgent ? "pill pill--live" : "pill pill--upcoming";
  annBadgeEl.replaceChildren(
    isUrgent ? el("span", { className: "pill-dot" }) : null,
    isUrgent ? "Urgent" : "Notice"
  );
  annTextEl.setAttribute("aria-live", isUrgent || announceLive ? "polite" : "off");
  annTextEl.textContent = item.message;

  if (annCounterEl) {
    annCounterEl.textContent = `${annIndex + 1} / ${announcements.length}`;
  }

  const single = announcements.length <= 1;
  if (annPrevBtn) annPrevBtn.classList.toggle("is-hidden", single);
  if (annNextBtn) annNextBtn.classList.toggle("is-hidden", single);
  if (annPauseBtn) {
    annPauseBtn.classList.toggle("is-hidden", single);
    annPauseBtn.setAttribute("aria-pressed", annPaused ? "true" : "false");
    annPauseBtn.textContent = annPaused ? "Resume" : "Pause";
  }
}

function resetAnnRotation() {
  if (annRotateTimer) clearInterval(annRotateTimer);
  if (!annPaused && announcements.length > 1) {
    annRotateTimer = setInterval(() => {
      annIndex = (annIndex + 1) % announcements.length;
      renderAnnouncement(false);
    }, 8000);
  }
}

if (annPrevBtn) {
  annPrevBtn.addEventListener("click", () => {
    if (!announcements.length) return;
    annIndex = (annIndex - 1 + announcements.length) % announcements.length;
    renderAnnouncement(true);
    resetAnnRotation();
  });
}

if (annNextBtn) {
  annNextBtn.addEventListener("click", () => {
    if (!announcements.length) return;
    annIndex = (annIndex + 1) % announcements.length;
    renderAnnouncement(true);
    resetAnnRotation();
  });
}

if (annPauseBtn) {
  annPauseBtn.addEventListener("click", () => {
    annPaused = !annPaused;
    renderAnnouncement(true);
    resetAnnRotation();
  });
}

async function pollAnnouncements() {
  if (document.hidden) return;
  try {
    const data = await apiFetch("/api/public/announcements");
    syncServerClock(data.serverNow);
    announcements = data.announcements || [];
    renderAnnouncement(false);
    resetAnnRotation();
  } catch {
    // Keep existing announcement if background poll fails
  }
}

function startAnnPolling() {
  if (annPollTimer) clearInterval(annPollTimer);
  annPollTimer = setInterval(pollAnnouncements, 60000);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) pollAnnouncements();
});

// ---- Hero Upcoming Lineup Peek ----
function renderHeroLineupPeek(slots) {
  if (!heroLineupPeekEl || !slots || !slots.length) return;
  const items = slots.slice(0, 2).map((s) =>
    el("a", { href: "/schedule", className: "peek-item" }, [
      el("div", {}, [
        el("p", { className: "peek-title", textContent: s.event_title }),
        el("p", {
          className: "peek-sub",
          textContent: `${s.day_label || `Day ${s.day_number}`} · ${s.venue} · ${formatTime(s.starts_at)}`
        })
      ]),
      el("span", { className: `chip chip--${s.category}`, textContent: s.category })
    ])
  );
  heroLineupPeekEl.replaceChildren(...items);
}

// ---- Count-up numbers once on reveal ----
function initCountUps() {
  const nums = document.querySelectorAll("[data-count-to]");
  if (!nums.length) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || typeof IntersectionObserver === "undefined") return;

  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const targetEl = entry.target;
        const goal = Number(targetEl.dataset.countTo || 0);
        io.unobserve(targetEl);
        if (!Number.isFinite(goal) || goal <= 0) continue;
        const start = performance.now();
        const duration = 550;
        const tick = (now) => {
          const p = Math.min(1, (now - start) / duration);
          targetEl.textContent = String(Math.round(goal * p));
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
    },
    { threshold: 0.3 }
  );
  nums.forEach((n) => io.observe(n));
}

// ---- 5-Tile Editorial Bento Grid ----
function renderBento(data) {
  if (!bentoContainer) return;
  const nowMs = syncedNowMs();
  const slots = data.upcomingSlots || [];
  const liveSlot = slots.find((s) => Date.parse(s.starts_at) <= nowMs && Date.parse(s.ends_at) >= nowMs);
  const nextSlot = slots.find((s) => Date.parse(s.starts_at) > nowMs) || null;
  const topAnn = (data.announcements || [])[0] || null;
  const councilCount = (data.tributeCouncil || []).length;
  const openCount = Number(data.openEventsCount || 0);
  const festLink = data.activeFest
    ? `/events?festId=${encodeURIComponent(data.activeFest.id)}&openOnly=1`
    : "/events";

  const grid = el("div", { className: "bento-grid" }, [
    el("article", { className: "bento-tile bento-tile--live bento-live reveal" }, [
      el("div", {}, [
        el("span", { className: "bento-label" }, [el("span", { className: "pill-dot" }), "Live now"]),
        el("h3", { textContent: liveSlot ? liveSlot.event_title : "Stage is warming up" }),
        el("p", {
          className: "bento-meta",
          textContent: liveSlot
            ? `${liveSlot.venue} · Ends ${formatTime(liveSlot.ends_at)}`
            : "No slot running at this minute. Check the full timetable."
        })
      ]),
      el("a", { href: "/schedule", className: "bento-link" }, ["Jump in", createIcon("arrowRight", 16)])
    ]),

    el("article", { className: "bento-tile bento-tile--tech bento-next reveal reveal-delay-1" }, [
      el("div", {}, [
        el("span", { className: "bento-label" }, [createIcon("clock", 15), "Next up"]),
        el("h3", { textContent: nextSlot ? nextSlot.event_title : "Full schedule ahead" }),
        el("p", {
          className: "bento-meta",
          textContent: nextSlot
            ? `${nextSlot.day_label || `Day ${nextSlot.day_number}`} · ${nextSlot.venue} · ${formatTime(nextSlot.starts_at)}`
            : "New timetable slots will appear here once scheduled."
        })
      ]),
      el("a", { href: "/schedule", className: "bento-link" }, ["See full schedule", createIcon("arrowRight", 16)])
    ]),

    el("article", { className: "bento-tile bento-tile--indigo bento-open reveal" }, [
      el("div", {}, [
        el("span", { className: "bento-label" }, [createIcon("sparkles", 15), "Open registrations"]),
        el("div", { className: "bento-stat", "data-count-to": String(openCount), textContent: String(openCount) }),
        el("p", {
          className: "bento-meta",
          textContent: openCount === 1 ? "Event accepting entries now" : "Events accepting entries now"
        })
      ]),
      el("a", { href: festLink, className: "bento-link" }, ["Pick your event", createIcon("arrowRight", 16)])
    ]),

    el("article", { className: "bento-tile bento-tile--cream bento-ann reveal reveal-delay-1" }, [
      el("div", {}, [
        el("span", { className: "bento-label" }, [createIcon("message", 15), "Latest announcement"]),
        el("h3", { textContent: topAnn ? (topAnn.severity === "urgent" ? "Heads up" : "Notice board") : "All quiet for now" }),
        el("p", {
          className: "bento-meta",
          textContent: topAnn ? topAnn.message : "Updates from the fest desk appear right here."
        })
      ]),
      el("a", { href: "#announcements-section", className: "bento-link" }, ["Read notices", createIcon("arrowRight", 16)])
    ]),

    el("article", { className: "bento-tile bento-tile--mint bento-council reveal reveal-delay-2" }, [
      el("div", {}, [
        el("span", { className: "bento-label" }, [createIcon("sparkles", 15), "Council spotlight"]),
        el("div", { className: "bento-stat", "data-count-to": String(councilCount), textContent: String(councilCount) }),
        el("p", {
          className: "bento-meta",
          textContent: "Seniors & faculty behind the fest"
        })
      ]),
      el("a", { href: "/council", className: "bento-link" }, ["Meet the council", createIcon("arrowRight", 16)])
    ])
  ]);

  bentoContainer.replaceChildren(grid);
}

function renderPublishedFests(fests) {
  if (!festsContainer) return;
  if (!fests || !fests.length) {
    renderEmpty(
      festsContainer,
      "Upcoming fests will land here",
      "Explore past memories in the Archive while we prep the next calendar."
    );
    return;
  }

  const grid = el("div", { className: "fest-strip-grid" });
  fests.slice(0, 6).forEach((f, idx) => {
    const delayClass = idx > 0 && idx <= 2 ? ` reveal-delay-${idx}` : "";
    const statusLabel = f.is_active ? "Live Fest" : f.registration_status === "open" ? "Open" : "Upcoming";
    const pillClass = f.is_active ? "pill pill--live" : f.registration_status === "open" ? "pill pill--open" : "pill pill--upcoming";

    grid.appendChild(
      el("article", { className: `card card--interactive reveal${delayClass}` }, [
        el("span", { className: pillClass }, [el("span", { className: "pill-dot" }), statusLabel]),
        el("h3", { textContent: f.title }),
        el("p", { className: "fest-mini-meta", textContent: formatDateRange(f.starts_at, f.ends_at) }),
        el("a", {
          href: `/events?festId=${encodeURIComponent(f.id)}`,
          className: "btn btn--secondary"
        }, ["Pick your event", createIcon("arrowRight", 16)])
      ])
    );
  });

  festsContainer.replaceChildren(grid);
}

const BACKDROP_CYCLE = ["cultural", "technical", "sports", "workshops"];

function initialsFor(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "KBP";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function renderCouncilTribute(members) {
  if (!tributeContainer) return;
  if (!members || !members.length) {
    renderEmpty(
      tributeContainer,
      "Council spotlight coming soon",
      "Visit the Council page to meet our faculty advisors and student leads."
    );
    return;
  }

  const grid = el("div", { className: "tribute-grid" });
  members.forEach((m, idx) => {
    const delayClass = idx > 0 && idx <= 2 ? ` reveal-delay-${idx}` : "";
    const backdropTone = BACKDROP_CYCLE[idx % BACKDROP_CYCLE.length];
    const panelId = `tribute-msg-${m.id}`;
    const hasQuote = Boolean(m.quote && m.quote.trim());

    const arch = el("div", { className: "arch-frame" });
    if (m.portrait_thumb_key || m.portrait_key) {
      arch.appendChild(
        el("img", {
          src: `/media/${encodeURIComponent(m.portrait_thumb_key || m.portrait_key).replace(/%2F/g, "/")}`,
          alt: `Portrait of ${m.name}, ${m.role}`,
          width: m.portrait_width || 400,
          height: m.portrait_height || 500,
          loading: "lazy",
          className: "portrait-img"
        })
      );
    } else {
      arch.appendChild(
        el("span", { className: "portrait-initials", "aria-hidden": "true", textContent: initialsFor(m.name) })
      );
    }

    const trigger = el(
      "button",
      {
        type: "button",
        className: "tribute-trigger",
        "aria-expanded": "false",
        "aria-controls": panelId
      },
      [
        el("div", { className: `arch-backdrop arch-backdrop--${backdropTone}` }, arch),
        el("div", {}, [
          el("h3", { className: "tribute-name", textContent: m.name }),
          el("p", { className: "tribute-role", textContent: m.role }),
          m.batch_year ? el("p", { className: "tribute-batch", textContent: m.batch_year }) : null
        ]),
        hasQuote
          ? el("span", { className: "tribute-hint" }, [createIcon("message", 15), "Read note to juniors"])
          : null
      ]
    );

    const bubble = el(
      "div",
      { id: panelId, className: "speech-bubble is-hidden" },
      el("p", { textContent: hasQuote ? `“${m.quote}”` : `${m.name} serves as ${m.role}.` })
    );

    trigger.addEventListener("click", () => {
      const expanded = trigger.getAttribute("aria-expanded") === "true";
      trigger.setAttribute("aria-expanded", expanded ? "false" : "true");
      bubble.classList.toggle("is-hidden", expanded);
      const hint = trigger.querySelector(".tribute-hint");
      if (hint) {
        hint.replaceChildren(
          createIcon("message", 15),
          expanded ? "Read note to juniors" : "Hide note"
        );
      }
    });

    grid.appendChild(
      el("article", { className: `tribute-card reveal${delayClass}` }, [trigger, bubble])
    );
  });

  tributeContainer.replaceChildren(grid);
}

function hydrateTrackIcons() {
  const map = {
    "track-icon-cultural": "music",
    "track-icon-technical": "cpu",
    "track-icon-sports": "trophy",
    "track-icon-workshops": "compass"
  };
  for (const [id, iconName] of Object.entries(map)) {
    const host = document.getElementById(id);
    if (host) host.replaceChildren(createIcon(iconName, 20));
  }
  const dateIcon = document.getElementById("hero-date-icon");
  if (dateIcon) dateIcon.replaceChildren(createIcon("calendar", 17));
  const pinIcon = document.getElementById("hero-pin-icon");
  if (pinIcon) pinIcon.replaceChildren(createIcon("pin", 17));
}

hydrateTrackIcons();

async function loadOverview() {
  if (bentoContainer) renderSkeleton(bentoContainer, 3);
  if (festsContainer) renderSkeleton(festsContainer, 2);
  if (tributeContainer) renderSkeleton(tributeContainer, 3);

  try {
    const data = await apiFetch("/api/public/overview");
    syncServerClock(data.serverNow);
    applySiteSettings(data.settings);
    startCountdown(data.activeFest || null);

    announcements = data.announcements || [];
    renderAnnouncement(false);
    resetAnnRotation();
    startAnnPolling();

    renderHeroLineupPeek(data.upcomingSlots || []);
    renderBento(data);
    renderPublishedFests(data.publishedFests || []);
    renderCouncilTribute(data.tributeCouncil || []);
    initReveal();
    initCountUps();
  } catch (err) {
    if (bentoContainer) renderError(bentoContainer, err.message, loadOverview);
    if (festsContainer) renderError(festsContainer, err.message, loadOverview);
    if (tributeContainer) renderError(tributeContainer, err.message, loadOverview);
  }
}

loadOverview();
