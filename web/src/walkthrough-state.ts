const SEEN_KEY = "piq-walkthrough-v1-seen";

/** Private and embedded browsers can deny storage. Onboarding must never block the app. */
export function hasSeenWalkthrough(): boolean {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try { if (window[name].getItem(SEEN_KEY) === "1") return true; } catch { /* storage is optional */ }
  }
  return false;
}

export function rememberWalkthrough() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try { window[name].setItem(SEEN_KEY, "1"); } catch { /* storage is optional */ }
  }
}
