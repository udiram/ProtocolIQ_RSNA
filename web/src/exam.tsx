// Exam names, set the way a pharmacy sets look-alike drug names: the words that change what is done to the
// patient (WITH / WITHOUT contrast, ANGIO) are in tall-man capitals, everything else in sentence case.
// EHR order names arrive in capitals with abbreviations ("CT CHEST W/ O IV CONTRAST W/CAD"); the original
// string is kept as the tooltip.
import { Fragment } from "react";

const KEEP = new Set(["CT", "CTA", "CTV", "CTPA", "IV", "PE", "CAD", "GI", "MR", "MRI", "PET", "US", "ED", "AAA", "TAVR", "HCC", "ILD", "KUB", "IVC", "SVC", "ACR", "GE", "UW", "HRCT", "MIP", "DE"]);

type Part = { t: string; tall?: boolean };

/** Contrast wording and angiography, in the abbreviations orders use and the words ACR uses. */
const TALL: [RegExp, string][] = [
  [/\bW\s*(?:&|and|\/)\s*W\/?\s?O\b(?=\s+(?:IV\s+)?CONTRAST)/i, "WITH and WITHOUT"],
  [/\bW\/?\s?O\s*(?:&|and|\/)\s*W\b(?=\s+(?:IV\s+)?CONTRAST)/i, "WITHOUT and WITH"],
  [/\bwithout\s+and\s+with\b/i, "WITHOUT and WITH"],
  [/\bwith\s+and\s+without\b/i, "WITH and WITHOUT"],
  [/\b(?:W\/\s?O|WO|without)\b(?=\s+(?:IV\s+)?CONTRAST)/i, "WITHOUT"],
  [/\b(?:W|with)\b(?=\s+(?:IV\s+)?CONTRAST)/i, "WITH"],
  [/\bCT\s?ANGIO(?:GRAPHY|GRAM)?\b/i, "CT ANGIO"],
  [/\bCTA\b/i, "CTA"],
];

function sentence(s: string, first: boolean): string {
  if (/[a-z]/.test(s)) return s; // already mixed case (ACR and UW names): leave it alone
  const out = s.toLowerCase().replace(/\bw\/(?=\w)/g, "with ").replace(/\bw\b/g, "with").replace(/[a-z]+/g, (w) => (KEEP.has(w.toUpperCase()) ? w.toUpperCase() : w));
  return first ? out.replace(/[a-z]/i, (c) => c.toUpperCase()) : out;
}

export function examParts(raw: string): Part[] {
  const text = raw.replace(/\s+/g, " ").trim().replace(/\s*-\s+(?=CT\b)/i, ": ");
  const parts: Part[] = [];
  let rest = text;
  while (rest) {
    let best: { i: number; len: number; out: string } | null = null;
    for (const [re, out] of TALL) {
      const m = re.exec(rest);
      if (m && (!best || m.index < best.i)) best = { i: m.index, len: m[0].length, out };
    }
    if (!best) { parts.push({ t: sentence(rest, !parts.length) }); break; }
    if (best.i > 0) parts.push({ t: sentence(rest.slice(0, best.i), !parts.length) });
    parts.push({ t: best.out, tall: true });
    rest = rest.slice(best.i + best.len);
  }
  return parts;
}

export function ExamName({ text, className }: { text: string; className?: string }) {
  const parts = examParts(text);
  return (
    <span className={className} title={text}>
      {parts.map((p, i) => (p.tall
        ? <span key={i} className="tall">{p.t.split(" and ").map((w, j) => <Fragment key={j}>{j > 0 && <span className="font-medium lowercase tracking-normal"> and </span>}{w}</Fragment>)}</span>
        : <Fragment key={i}>{p.t}</Fragment>))}
    </span>
  );
}
