const NAV_ITEMS = [
  { key: "overview", label: "Overview", href: "/" },
  { key: "events", label: "Events", href: "/events" },
  { key: "schedule", label: "Schedule", href: "/schedule" },
  { key: "council", label: "Council", href: "/council" },
  { key: "archive", label: "Archive", href: "/archive" }
];

const DEFAULT_META = {
  site_name: "Elakbp",
  college_name: "KBP College, Vashi",
  dept_name: "Event & Festival Management Department",
  dept_email: "fest-office@kbpcollegevashi.edu.in",
  takedown_email: "fest-privacy@kbpcollegevashi.edu.in",
  timezone: "Asia/Kolkata"
};

let activeTimezone = DEFAULT_META.timezone;

export function getTimezone() {
  return activeTimezone;
}

export function setTimezone(tz) {
  if (tz) activeTimezone = tz;
}

export function formatDateTime(isoUtc, tz = activeTimezone) {
  if (!isoUtc) return "";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).format(d);
}

export function formatDate(isoUtc, tz = activeTimezone) {
  if (!isoUtc) return "";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(d);
}

export function formatTime(isoUtc, tz = activeTimezone) {
  if (!isoUtc) return "";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).format(d);
}

export function formatDateRange(startIso, endIso, tz = activeTimezone) {
  if (!startIso && !endIso) return "Dates to be announced";
  if (startIso && !endIso) return formatDate(startIso, tz);
  if (!startIso && endIso) return formatDate(endIso, tz);
  const s = formatDate(startIso, tz);
  const e = formatDate(endIso, tz);
  return s === e ? s : `${s} – ${e}`;
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k === "className") {
      node.className = v;
    } else if (k === "textContent") {
      node.textContent = v;
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === undefined || child === null) continue;
    if (typeof child === "string") {
      node.appendChild(document.createTextNode(child));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.method && options.method.toUpperCase() !== "GET") {
    headers.set("X-Elakbp-Requested-With", "fetch");
    if (options.jsonBody !== undefined) {
      headers.set("Content-Type", "application/json");
    }
  }

  const fetchOpts = {
    method: options.method || "GET",
    headers,
    credentials: "same-origin"
  };
  if (options.jsonBody !== undefined) {
    fetchOpts.body = JSON.stringify(options.jsonBody);
  } else if (options.body !== undefined) {
    fetchOpts.body = options.body;
  }

  const res = await fetch(url, fetchOpts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data?.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code || "REQUEST_FAILED";
    err.fields = data?.error?.fields || null;
    throw err;
  }
  return data;
}

export function renderSkeleton(container, count = 3) {
  const grid = el("div", { className: "skeleton-grid", "aria-busy": "true", "aria-label": "Loading content" });
  for (let i = 0; i < count; i += 1) {
    grid.appendChild(el("div", { className: "skeleton-card" }));
  }
  container.replaceChildren(grid);
}

export function renderEmpty(container, title, bodyText) {
  container.replaceChildren(
    el("div", { className: "state-box" }, [
      el("h3", { textContent: title }),
      el("p", { className: "page-subtitle", textContent: bodyText })
    ])
  );
}

export function renderError(container, message, onRetry) {
  const box = el("div", { className: "state-box state-box--error", role: "alert" }, [
    el("h3", { textContent: "Unable to load this section" }),
    el("p", { textContent: message || "Please check your connection and try again." })
  ]);
  if (typeof onRetry === "function") {
    box.appendChild(
      el("button", {
        type: "button",
        className: "btn btn--secondary",
        textContent: "Retry",
        onClick: onRetry
      })
    );
  }
  container.replaceChildren(box);
}

export function initReveal() {
  const targets = document.querySelectorAll(".reveal");
  if (!targets.length) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || typeof IntersectionObserver === "undefined") {
    targets.forEach((node) => node.classList.add("is-visible"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          io.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.12 }
  );
  targets.forEach((node) => io.observe(node));
}

function buildNav(activeKey, siteMeta) {
  const navHost = document.getElementById("site-nav");
  if (!navHost) return;

  const brand = el("a", { href: "/", className: "nav-brand" }, [
    el("span", { id: "nav-site-name", textContent: siteMeta.site_name }),
    el("span", { className: "nav-brand-sub", textContent: siteMeta.college_name })
  ]);

  const list = el("ul", { className: "nav-links" });
  for (const item of NAV_ITEMS) {
    const link = el("a", {
      href: item.href,
      className: "nav-link",
      textContent: item.label
    });
    if (item.key === activeKey) {
      link.setAttribute("aria-current", "page");
    }
    list.appendChild(el("li", {}, link));
  }

  const menuBtn = el("button", {
    type: "button",
    className: "nav-menu-btn",
    "aria-expanded": "false",
    "aria-controls": "mobile-nav-drawer",
    "aria-label": "Open navigation menu",
    textContent: "Menu"
  });

  const header = el(
    "header",
    { className: "site-header" },
    el("nav", { className: "container nav-inner", "aria-label": "Primary" }, [brand, list, menuBtn])
  );

  // Mobile drawer + backdrop
  const backdrop = el("div", { className: "drawer-backdrop is-hidden", id: "drawer-backdrop" });
  const closeBtn = el("button", {
    type: "button",
    className: "drawer-close-btn",
    "aria-label": "Close navigation menu",
    textContent: "Close"
  });

  const drawerList = el("ul", { className: "drawer-links" });
  for (const item of NAV_ITEMS) {
    const link = el("a", {
      href: item.href,
      className: "drawer-link",
      textContent: item.label
    });
    if (item.key === activeKey) {
      link.setAttribute("aria-current", "page");
    }
    drawerList.appendChild(el("li", {}, link));
  }

  const drawer = el(
    "aside",
    {
      id: "mobile-nav-drawer",
      className: "mobile-drawer is-hidden",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Site navigation"
    },
    [
      el("div", { className: "drawer-header" }, [
        el("strong", { textContent: siteMeta.site_name }),
        closeBtn
      ]),
      drawerList
    ]
  );

  navHost.replaceChildren(header, backdrop, drawer);

  const mainEl = document.getElementById("main-content");
  const footerEl = document.getElementById("site-footer");

  function setDrawerOpen(open) {
    menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
    backdrop.classList.toggle("is-hidden", !open);
    drawer.classList.toggle("is-hidden", !open);
    document.body.classList.toggle("drawer-open", open);
    if (mainEl) mainEl.inert = open;
    if (footerEl) footerEl.inert = open;

    if (open) {
      closeBtn.focus();
    } else {
      menuBtn.focus();
    }
  }

  menuBtn.addEventListener("click", () => setDrawerOpen(true));
  closeBtn.addEventListener("click", () => setDrawerOpen(false));
  backdrop.addEventListener("click", () => setDrawerOpen(false));

  drawer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setDrawerOpen(false);
      return;
    }
    if (e.key === "Tab") {
      const focusable = drawer.querySelectorAll("button, a[href]");
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
}

function buildFooter(siteMeta) {
  const footerHost = document.getElementById("site-footer");
  if (!footerHost) return;

  const year = new Date().getFullYear();
  footerHost.replaceChildren(
    el("div", { className: "container site-footer" }, [
      el("div", { className: "footer-grid" }, [
        el("div", {}, [
          el("p", {
            className: "footer-title",
            id: "footer-brand",
            textContent: `${siteMeta.site_name} — ${siteMeta.college_name}`
          }),
          el("p", {
            id: "footer-dept",
            textContent: siteMeta.dept_name
          }),
          el("p", {}, [
            "Department desk: ",
            el("a", {
              id: "footer-email",
              href: `mailto:${siteMeta.dept_email}`,
              textContent: siteMeta.dept_email
            })
          ])
        ]),
        el("div", { className: "footer-links" }, [
          el("a", {
            href: "/council?topic=photo_removal#inquiry",
            textContent: "Request photo removal"
          }),
          el("a", {
            href: "/admin",
            className: "footer-admin-link",
            textContent: "Admin"
          })
        ])
      ]),
      el("p", {
        style: "",
        className: "footer-admin-link",
        textContent: `© ${year} ${siteMeta.college_name}. Built for fast mobile access.`
      })
    ])
  );
}

export function applySiteSettings(settings = {}) {
  const merged = { ...DEFAULT_META, ...settings };
  if (merged.timezone) setTimezone(merged.timezone);

  const navSite = document.getElementById("nav-site-name");
  if (navSite) navSite.textContent = merged.site_name;

  const footerBrand = document.getElementById("footer-brand");
  if (footerBrand) footerBrand.textContent = `${merged.site_name} — ${merged.college_name}`;

  const footerDept = document.getElementById("footer-dept");
  if (footerDept) footerDept.textContent = merged.dept_name;

  const footerEmail = document.getElementById("footer-email");
  if (footerEmail) {
    footerEmail.href = `mailto:${merged.dept_email}`;
    footerEmail.textContent = merged.dept_email;
  }
}

export function initShell(activeNavKey) {
  buildNav(activeNavKey, DEFAULT_META);
  buildFooter(DEFAULT_META);
  initReveal();
}
