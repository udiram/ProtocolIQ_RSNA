// Types mirror protocoliq/models.py and protocoliq/server.py responses.

export type Decision = "ok" | "precautions" | "high_risk" | "needs_data" | "not_needed";
export type Agent = "iodinated" | "none";

export interface Lab {
  value: number;
  unit?: string | null;
  date?: string | null;
  loinc?: string | null;
  resource_ref?: string | null;
  /** Other values recorded at the very same time: a conflict in the source record. The worse one is `value`. */
  also?: number[];
}

export interface RuleHit {
  rule_id: string;
  message: string;
  citation_key: string;
  severity: "info" | "caution" | "stop";
  citation_id?: string | null;
  quote?: string | null;
  source?: string | null;
}

export interface ContrastDecision {
  agent: Agent;
  decision: Decision;
  hits: RuleHit[];
  /** A STAT order: the manual's emergency-setting passages were applied. */
  emergent?: boolean;
}

export interface Cited<T> {
  value: T;
  citation_id: string | null;
  quote: string | null;
  status: "supported" | "unsupported";
}

export interface AcrRow {
  procedure: string;
  category: string;
  rating: number | null;
  soe?: string | null;
  adult_rrl?: string | null;
  passage_id: string;
  is_ordered: boolean;
  is_recommended: boolean;
}

export interface ProtocolRef {
  id: string;
  name: string;
  ge_numbers: string;
  first_page: number;
  last_page: number;
}

export interface Phase {
  name: string;
  delay_seconds: number | null;
  coverage?: string | null;
}

export interface Recommendation {
  order_id: string;
  /** The order names no body region or protocol: nothing is proposed, and this says what to do instead. */
  needs_clarification?: string | null;
  acr_topic: Cited<string | null>;
  acr_variant: Cited<string | null>;
  acr_table: AcrRow[];
  ordered_rating: Cited<AcrRow | null>;
  exam: Cited<AcrRow | null>;
  change_suggested: boolean;
  ordered_same_exam: boolean;
  order_covers_pick: boolean;
  out_of_scope_note: string | null;
  contrast_ordered: ContrastDecision | null;
  contrast: ContrastDecision;
  protocol: Cited<ProtocolRef | null>;
  phases: Cited<Phase[] | null>;
  settings: Cited<{ label: string; value: string }>[];
  protocol_alternatives: ProtocolRef[];
  rationale: string;
}

export interface Passage {
  id: string;
  doc: string;
  section?: string | null;
  page?: number | null;
  url?: string | null;
  text: string;
}

export interface RecResult {
  recommendation: Recommendation;
  passages: Record<string, Passage>;
  candidates: { acr: { id: string; topic: string; variant: string }[]; uw: ProtocolRef[] };
  model: string;
  usage: Record<string, number>;
  elapsed_ms: number;
  cached: boolean;
  created_at: string;
  /** Set when the live run failed and this saved proposal is shown instead. */
  fallback_reason?: string | null;
}

export interface Order {
  order_id: string;
  patient_id: string;
  text: string;
  reason?: string | null;
  authored?: string | null;
  priority?: "stat" | "asap" | "urgent" | "routine" | null;
  requester?: string | null;
  setting?: string | null;
}

export interface ApprovalRecord {
  at: string;
  exam: string;
  protocol?: string | null;
  ge_numbers?: string | null;
  contrast: string;
  note?: string | null;
  approver?: string | null;
  /** The high-risk contrast findings the approver confirmed having reviewed. */
  contrast_risk?: string[];
  /** What the proposal could not ground (no ACR scenario, a quote not found) and the approver reviewed by hand. */
  evidence_gaps?: string[];
  fhir: { ok: boolean; /** the order was written but its Provenance was not */ partial?: boolean; service_request?: string; version?: string; provenance?: string; server?: string; error?: string };
  resource: Record<string, unknown>;
}

export interface Brief {
  order: Order;
  status: "pending" | "approved";
  approval: ApprovalRecord | null;
  patient: {
    id: string;
    name: string;
    sex?: string | null;
    age?: number | null;
    egfr: Lab | null;
    contrast: Decision;
    /** Why, when the label alone would look wrong beside the eGFR ("dialysis"). */
    contrast_note?: string | null;
    agent: Agent;
  } | null;
}

export interface Allergy {
  substance: string;
  category: string[];
  criticality?: string | null;
  reactions: string[];
  reaction_severity?: string | null;
  is_iodinated_contrast: boolean;
  is_gadolinium_contrast: boolean;
}

export interface PatientSummary {
  patient_id: string;
  name: string;
  display_name: string;
  birth_date?: string | null;
  sex?: string | null;
  conditions: { display: string; date?: string | null }[];
  allergies: Allergy[];
  egfr: Lab | null;
  creatinine: Lab | null;
  medications: { display: string }[];
  on_metformin: boolean;
  on_dialysis: boolean;
  has_acute_kidney_injury: boolean;
  prior_imaging: { date?: string | null; description: string; modality?: string | null }[];
  mrn?: string | null;
  weight_kg?: number | null;
  height_cm?: number | null;
  bmi?: number | null;
  weight_date?: string | null;
}

export interface PatientResponse {
  patient: PatientSummary;
  contrast: ContrastDecision;
  passages: Record<string, Passage>;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, {
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    ...init,
  });
  if (!r.ok) {
    let msg = r.statusText;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
    } catch {
      /* not json */
    }
    throw new ApiError(r.status, msg);
  }
  return r.json() as Promise<T>;
}

// The chart and the plugin both need the same patient within moments of each other: share one request.
const patientReqs = new Map<string, { at: number; p: Promise<PatientResponse> }>();
function patientOnce(id: string): Promise<PatientResponse> {
  const hit = patientReqs.get(id);
  if (hit && Date.now() - hit.at < 10_000) return hit.p;
  const p = req<PatientResponse>(`/api/patients/${encodeURIComponent(id)}`);
  patientReqs.set(id, { at: Date.now(), p });
  p.catch(() => patientReqs.delete(id));
  return p;
}

export const api = {
  session: () => req<{ authed: boolean; password_required: boolean }>("/api/session"),
  login: (password: string) => req<{ ok: boolean }>("/api/login", { method: "POST", body: JSON.stringify({ password }) }),
  orders: () => req<Brief[]>("/api/orders"),
  createOrder: (b: { patient_id: string; text: string; reason?: string }) =>
    req<Brief>("/api/orders", { method: "POST", body: JSON.stringify(b) }),
  cancelOrder: (id: string) => req<{ ok: boolean }>(`/api/orders/${encodeURIComponent(id)}`, { method: "DELETE" }),
  patient: patientOnce,
  searchPatients: (q: string) =>
    req<{ id: string; name: string; birthDate?: string; sex?: string }[]>(`/api/patients?q=${encodeURIComponent(q)}`),
  saved: (id: string) => req<RecResult | null>(`/api/orders/${encodeURIComponent(id)}/recommendation`),
  approve: (id: string, body: Record<string, unknown>) =>
    req<ApprovalRecord>(`/api/orders/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify(body) }),
  unapprove: (id: string) => req<{ ok: boolean }>(`/api/orders/${encodeURIComponent(id)}/approve`, { method: "DELETE" }),
  about: () => req<AboutInfo>("/api/about"),
  status: () => req<{ fhir: "live" | "snapshot" | "unknown"; server: string; today: string }>("/api/status"),
  census: () => req<CensusPatient[]>("/api/census"),
  patientOrders: (pid: string) => req<Brief[]>(`/api/patients/${encodeURIComponent(pid)}/orders`),
  labs: (pid: string) => req<{ egfr: LabPoint[]; creatinine: LabPoint[] }>(`/api/patients/${encodeURIComponent(pid)}/labs`),
  /** `noContrast`: the program for a non-contrast exam (no post-contrast series, no injector). */
  program: (protoId: string, noContrast = false) => req<ScanProgram>(`/api/protocols/${encodeURIComponent(protoId)}/program${noContrast ? "?contrast=none" : ""}`),
  /** The same CDS Hooks call an outside EHR makes, with our FHIR server as the EHR's. */
  cdsOrderSelect: (patientId: string, exam: string, reason: string) =>
    req<{ cards: CdsCard[] }>("/cds-services/protocoliq-order-select", {
      method: "POST",
      body: JSON.stringify({
        hook: "order-select",
        hookInstance: crypto.randomUUID(),
        fhirServer: FHIR_BASE,
        context: {
          userId: "Practitioner/demo",
          patientId,
          selections: ["ServiceRequest/draft-1"],
          draftOrders: {
            resourceType: "Bundle",
            type: "collection",
            entry: [{ resource: { resourceType: "ServiceRequest", id: "draft-1", status: "draft", intent: "order",
              subject: { reference: `Patient/${patientId}` }, code: { text: exam }, reasonCode: reason ? [{ text: reason }] : [] } }],
          },
        },
      }),
    }),
};

export const FHIR_BASE = "https://hackathon.siim.org/fhir";

export interface AboutInfo {
  acr_topics: number;
  acr_scenarios: number;
  acr_ct_rows: number;
  uw_protocols: number;
  uw_pages?: number;
  contrast_rules: number;
  orders: number;
  eval: { correct: number; total: number; cited: number; median_seconds: number | null; ran?: string | null } | null;
  cds_discovery: string;
  fhir_server: string;
}

export interface CensusPatient {
  id: string;
  name: string | null;
  sex?: string | null;
  age?: number | null;
  egfr: Lab | null;
  contrast_allergy: boolean;
  source: "siim" | "ehr";
  orders: number;
  pending: number;
}

export interface LabPoint {
  date: string;
  value: number;
  /** Another result of the same test was recorded for the very same time with a different value. */
  conflict?: boolean;
}

export interface CdsCard {
  uuid: string;
  summary: string;
  detail: string;
  indicator: "info" | "warning" | "critical";
  source: { label: string; url?: string };
  /** `summary` is capped at 140 characters by the CDS Hooks spec; our own shell shows the uncut sentence. */
  extension?: { protocoliq?: { summary?: string } };
  suggestions?: { label: string; uuid: string; isRecommended?: boolean; actions: { type: string; description: string; resource: { code?: { text?: string } } }[] }[];
}

export interface Leaf {
  value: string;
  page: number;
  verified: boolean;
}

export type LeafMap = Record<string, Leaf | string>;

export interface ScanProgram {
  protocol: ProtocolRef;
  pages: number[];
  patient: LeafMap;
  prep: LeafMap;
  contrast: LeafMap;
  scout: LeafMap;
  series: { name: string; groups: LeafMap[] }[];
  recons: LeafMap[];
  reformats: LeafMap[];
  notes: string[];
  /** Present on the non-contrast program: what the manual lists for the with-contrast exam and was left out. */
  omitted?: { groups: string[]; recons: number; injector: boolean; untimed: string[] };
}

export type Partial =
  | { kind: "exam"; change: boolean; ordered_same_exam: boolean; order_covers_pick: boolean; topic: string | null; variant: string | null; ordered: AcrBrief | null; recommended: AcrBrief | null; contrast: ContrastDecision }
  | { kind: "protocol"; protocol: ProtocolRef }
  | { kind: "phases"; phases: Phase[] }
  | { kind: "rationale"; text: string };

export interface AcrBrief {
  procedure: string;
  rating: number | null;
  category: string;
}

export interface StreamHandlers {
  onPartial?: (p: Partial) => void;
  onStage: (s: { step: string; label: string }) => void;
  onCandidates: (c: { label: string; acr: { id: string; topic: string; variant: string }[]; uw: ProtocolRef[] }) => void;
  onResult: (r: RecResult) => void;
  onError: (msg: string) => void;
}

/** Runs the recommender and streams progress. Returns a cancel function. */
export function streamRecommendation(orderId: string, fresh: boolean, h: StreamHandlers): () => void {
  const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/recommend${fresh ? "?fresh=1" : ""}`);
  let done = false;
  const finish = () => {
    done = true;
    es.close();
  };
  es.addEventListener("stage", (e) => h.onStage(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("candidates", (e) => h.onCandidates(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("partial", (e) => h.onPartial?.(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("result", (e) => {
    finish();
    h.onResult(JSON.parse((e as MessageEvent).data));
  });
  es.addEventListener("error", (e) => {
    const data = (e as MessageEvent).data;
    if (data) {
      finish();
      h.onError(JSON.parse(data).message);
    } else if (!done) {
      finish();
      h.onError("Lost the connection to the server. Try again.");
    }
  });
  return () => {
    done = true;
    es.close();
  };
}
