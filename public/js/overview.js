import {
  apiFetch,
  applySiteSettings,
  el,
  formatDateRange,
  initReveal,
  initShell,
  renderEmpty,
  renderError,
  renderSkeleton
} from "./shell.js";

initShell("overview");

const root = document.getElementById("overview-root");
const countdownLabelEl = document.getElementById("countdown-label");
const countdownValueEl = document.getElementById("countdown-value");
const heroStatusEl = document.getElementById("hero-status-pill");
const annSection = document.getElementById("announcements-section");
const annTextEl = document.getElementById("ann-text");
const annBadgeEl = document.getElementById("ann-badge");
const annCounterEl = document.getElementById("ann-counter");
const annPrevBtn = document.getElementById("ann-prev");
const annNextBtn = document.getElementById("ann-next");
const annPauseBtn = document.getElementById("ann-pause");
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

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`;
}

function setStatusPill(kind, label) {
  if (!heroStatusEl) return;
  heroStatusEl.className = `pill pill--${kind}`;
  heroStatusEl.replaceChildren(el("span", { className: "pill-dot" }), label);
}

function updateCountdown() {
  if (!countdownLabelEl || !countdownValueEl) return;

  if (!currentFest || !currentFest.starts_at) {
    countdownLabelEl.textContent = "Schedule";
    countdownValueEl.textContent = "Dates to be announced";
    setStatusPill("upcoming", "Upcoming");
    return;
  }

  const nowMs = syncedNowMs();
  const startMs = Date.parse(currentFest.starts_at);
  const endMs = currentFest.ends_at ? Date.parse(currentFest.ends_at) : null;

  if (Number.isNaN(startMs)) {
    countdownLabelEl.textContent = "Schedule";
    countdownValueEl.textContent = "Dates to be announced";
    setStatusPill("upcoming", "Upcoming");
    return;
  }

  if (nowMs < startMs) {
    countdownLabelEl.textContent = "Starts in";
    countdownValueEl.textContent = formatDuration(startMs - nowMs);
    const regText =
      currentFest.registration_status === "open" ? "Registrations Open" : "Upcoming";
    setStatusPill(currentFest.registration_status === "open" ? "live" : "upcoming", regText);
  } else if (!endMs || nowMs <= endMs) {
    countdownLabelEl.textContent = "Live Now";
    countdownValueEl.textContent = endMs
      ? `Ends in ${formatDuration(endMs - nowMs)}`
      : "Festival in progress";
    setStatusPill("live", "Live Now");
  } else {
    countdownLabelEl.textContent = "Status";
    countdownValueEl.textContent = "Festival concluded";
    setStatusPill("closed", "Ended");
  }
}

function startCountdown(fest) {
  currentFest = fest;
  if (countdownTimerId) clearInterval(countdownTimerId);
  updateCountdown();
  countdownTimerId = setInterval(updateCountdown, 1000);
}

// Seed initial clock and countdown immediately from Edge HTMLRewriter attributes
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
  annBadgeEl.className = isUrgent ? "pill pill--urgent" : "pill pill--upcoming";
  annBadgeEl.textContent = isUrgent ? "Urgent" : "Notice";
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
    // Keep existing banner if a background poll fails
  }
}

function startAnnPolling() {
  if (annPollTimer) clearInterval(annPollTimer);
  annPollTimer = setInterval(pollAnnouncements, 60000);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    pollAnnouncements();
  }
});

// ---- Department Fests Strip & Council Tribute ----
function renderPublishedFests(fests) {
  if (!festsContainer) return;
  if (!fests || !fests.length) {
    renderEmpty(
      festsContainer,
      "Upcoming festivals will appear here",
      "Check Events or Archive for past and upcoming programs."
    );
    return;
  }

  const grid = el("div", { className: "fest-strip-grid" });
  fests.slice(0, 6).forEach((f, idx) => {
    const delayClass = idx > 0 && idx <= 2 ? ` reveal-delay-${idx}` : "";
    const statusLabel = f.is_active
      ? "Live Fest"
      : f.registration_status === "open"
      ? "Open"
      : "Published";
    const pillClass = f.is_active || f.registration_status === "open" ? "pill pill--live" : "pill pill--upcoming";

    grid.appendChild(
      el("article", { className: `card card--interactive reveal${delayClass}` }, [
        el("span", { className: pillClass }, [el("span", { className: "pill-dot" }), statusLabel]),
        el("h3", { textContent: f.title }),
        el("p", { className: "fest-mini-meta", textContent: formatDateRange(f.starts_at, f.ends_at) }),
        el("a", {
          href: `/events?festId=${encodeURIComponent(f.id)}`,
          className: "btn btn--secondary",
          textContent: "Explore Events"
        })
      ])
    );
  });

  festsContainer.replaceChildren(grid);
}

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
      "Council directory coming soon",
      "Visit the Council page to view faculty advisors and student coordinators."
    );
    return;
  }

  const grid = el("div", { className: "tribute-grid" });
  members.forEach((m, idx) => {
    const delayClass = idx > 0 && idx <= 2 ? ` reveal-delay-${idx}` : "";
    const panelId = `tribute-msg-${m.id}`;
    const hasQuote = Boolean(m.quote && m.quote.trim());

    const frame = el("div", { className: "portrait-frame" });
    if (m.portrait_thumb_key || m.portrait_key) {
      frame.appendChild(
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
      frame.appendChild(el("span", { className: "portrait-initials", "aria-hidden": "true", textContent: initialsFor(m.name) }));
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
        frame,
        el("div", {}, [
          el("h3", { className: "tribute-name", textContent: m.name }),
          el("p", { className: "tribute-role", textContent: m.role }),
          m.batch_year ? el("p", { className: "tribute-batch", textContent: m.batch_year }) : null
        ]),
        hasQuote
          ? el("span", { className: "tribute-hint", textContent: "Read message to juniors" })
          : null
      ]
    );

    const quotePanel = el(
      "div",
      {
        id: panelId,
        className: "tribute-quote-panel is-hidden"
      },
      el("p", {
        textContent: hasQuote ? `“${m.quote}”` : `${m.name} serves as ${m.role}.`
      })
    );

    trigger.addEventListener("click", () => {
      const expanded = trigger.getAttribute("aria-expanded") === "true";
      trigger.setAttribute("aria-expanded", expanded ? "false" : "true");
      quotePanel.classList.toggle("is-hidden", expanded);
      const hint = trigger.querySelector(".tribute-hint");
      if (hint) {
        hint.textContent = expanded ? "Read message to juniors" : "Hide message";
      }
    });

    grid.appendChild(
      el("article", { className: `tribute-card reveal${delayClass}` }, [trigger, quotePanel])
    );
  });

  tributeContainer.replaceChildren(grid);
}

async function loadOverview() {
  if (festsContainer) renderSkeleton(festsContainer, 2);
  if (tributeContainer) renderSkeleton(tributeContainer, 3);

  try {
    const data = await apiFetch("/api/public/overview");
    syncServerClock(data.serverNow);
    applySiteSettings(data.settings);

    if (data.activeFest) {
      startCountdown(data.activeFest);
    } else {
      startCountdown(null);
    }

    announcements = data.announcements || [];
    renderAnnouncement(false);
    resetAnnRotation();
    startAnnPolling();

    renderPublishedFests(data.publishedFests || []);
    renderCouncilTribute(data.tributeCouncil || []);
    initReveal();
  } catch (err) {
    if (festsContainer) renderError(festsContainer, err.message, loadOverview);
    if (tributeContainer) renderError(tributeContainer, err.message, loadOverview);
  }
}

loadOverview();
