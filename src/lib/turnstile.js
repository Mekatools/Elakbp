export async function verifyTurnstileToken(token, ip, env) {
  if (!env.TURNSTILE_SECRET) {
    return { ok: false, reason: "Turnstile secret is not configured." };
  }
  if (typeof token !== "string" || token.trim().length < 10 || token.length > 2048) {
    return { ok: false, reason: "Please complete the human verification challenge." };
  }

  const body = new URLSearchParams({
    secret: env.TURNSTILE_SECRET,
    response: token.trim(),
    remoteip: ip || ""
  });

  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    if (!res.ok) {
      return { ok: false, reason: "Verification service unreachable. Please retry." };
    }
    const data = await res.json();
    if (!data || data.success !== true) {
      return { ok: false, reason: "Human verification failed or expired. Please try again." };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Verification check failed. Please retry." };
  }
}
