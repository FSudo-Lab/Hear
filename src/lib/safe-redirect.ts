/** A signed-out case link may return here after sign-in. Anything else is dropped. */
export function caseReturnPath(href: string | undefined): string | undefined {
  const target = caseSignInSearch(href);
  if (!target) return undefined;
  return target.invite ? `${target.redirect}?invite=${target.invite}` : target.redirect;
}

/** Sign-in search fields. The invite is separate so a nested ? is not stripped from the URL. */
export function caseSignInSearch(
  href: string | undefined,
): { redirect: string; invite?: string } | undefined {
  if (!href || !href.startsWith("/") || href.startsWith("//")) return undefined;
  let url: URL;
  try {
    url = new URL(href, "http://local");
  } catch {
    return undefined;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || parts[0] !== "cases") return undefined;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(parts[1] ?? "")) return undefined;
  const rawInvite = url.searchParams.get("invite");
  const invite =
    rawInvite && /^[A-HJ-NP-Z2-9]{10,40}$/.test(rawInvite) ? rawInvite : undefined;
  const redirect = `/cases/${parts[1]}`;
  return invite ? { redirect, invite } : { redirect };
}

const PENDING_KEY = "hear.pendingCaseInvite";

/** Keeps the case invitation across the sign-in page even if the query string is dropped. */
export function rememberCaseInvite(href: string | undefined) {
  if (typeof sessionStorage === "undefined") return;
  const target = caseSignInSearch(href);
  if (!target?.invite) return;
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(target));
}

export function storedCaseInvite(caseId?: string): string | undefined {
  if (typeof sessionStorage === "undefined") return undefined;
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { redirect?: string; invite?: string };
    if (!parsed.invite || !parsed.redirect) return undefined;
    if (caseId && parsed.redirect !== `/cases/${caseId}`) return undefined;
    return /^[A-HJ-NP-Z2-9]{10,40}$/.test(parsed.invite) ? parsed.invite : undefined;
  } catch {
    return undefined;
  }
}

export function clearPendingCaseInvite() {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(PENDING_KEY);
}

export function storedCaseReturn(): { redirect: string; invite: string } | undefined {
  if (typeof sessionStorage === "undefined") return undefined;
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { redirect?: string; invite?: string };
    if (!parsed.invite || !parsed.redirect) return undefined;
    if (!/^\/cases\/[A-Za-z0-9_-]{1,40}$/.test(parsed.redirect)) return undefined;
    if (!/^[A-HJ-NP-Z2-9]{10,40}$/.test(parsed.invite)) return undefined;
    return { redirect: parsed.redirect, invite: parsed.invite };
  } catch {
    return undefined;
  }
}

/** The product tour must not replace a case invitation with the dashboard. */
export function tourShouldWait(href: string | undefined): boolean {
  return Boolean(caseSignInSearch(href)?.invite || storedCaseInvite());
}
