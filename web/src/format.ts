import type { Agent, Decision, Lab } from "./api";

export type Tone = "ok" | "warn" | "risk" | "info" | "neutral" | "accent";

export const DECISION: Record<Decision, { label: string; short: string; tone: Tone }> = {
  ok: { label: "Contrast OK", short: "OK", tone: "ok" },
  precautions: { label: "With precautions", short: "Precautions", tone: "warn" },
  needs_data: { label: "Needs current labs", short: "Needs labs", tone: "warn" },
  high_risk: { label: "High risk", short: "High risk", tone: "risk" },
  not_needed: { label: "No IV contrast", short: "No contrast", tone: "neutral" },
};

export const AGENT: Record<Agent, string> = {
  iodinated: "IV iodinated contrast",
  none: "No IV contrast",
};

export function ratingTone(r: number | null | undefined): Tone {
  if (r == null) return "neutral";
  if (r >= 7) return "ok";
  if (r >= 4) return "warn";
  return "risk";
}

export function egfrTone(lab: Lab | null | undefined): Tone {
  if (!lab) return "warn";
  if (lab.value < 30) return "risk";
  if (lab.value < 45) return "warn";
  return "ok";
}

export function daysSince(iso?: string | null): number | null {
  if (!iso) return null;
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  return Math.floor((Date.now() - d.getTime()) / 86_400_000);
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function fmtAge(days: number | null): string {
  if (days == null) return "";
  if (days < 1) return "today";
  if (days < 60) return `${days} d ago`;
  if (days < 730) return `${Math.round(days / 30)} mo ago`;
  return `${(days / 365).toFixed(1)} y ago`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
}

export function sexShort(s?: string | null): string {
  return s ? s[0].toUpperCase() : "";
}

export function ageFrom(birth?: string | null): number | null {
  if (!birth) return null;
  return Math.floor((Date.now() - new Date(birth).getTime()) / (365.25 * 86_400_000));
}

/** Short label for where a passage comes from, for citation chips. */
export function sourceLabel(passageId: string | null | undefined, page?: number | null): string {
  if (!passageId) return "No source";
  if (passageId.startsWith("acr:")) {
    const v = passageId.split(":")[2];
    return `ACR AC · ${v?.replace("v", "Variant ") ?? ""}`;
  }
  if (passageId.startsWith("acrcm:")) return `Contrast Manual${page ? ` p.${page}` : ""}`;
  if (passageId.startsWith("uw:")) {
    const m = passageId.match(/:p(\d+)$/);
    if (m) return `UW manual p.${m[1]}`;
    return "UW · Clinical instructions";
  }
  return "Source";
}
