import { isInlineSurface, reportAppError } from './report';

const TOKEN_KEY = 'nexusclaim.token';
const SIGN_OUT_REASON_KEY = 'nexusclaim.signout-reason';

export const session = {
  token: () => sessionStorage.getItem(TOKEN_KEY) ?? '',
  set: (token: string) => sessionStorage.setItem(TOKEN_KEY, token),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
  /** Kept across the redirect so the sign-in screen can explain the sign-out. */
  rememberReason: (reason: string) => sessionStorage.setItem(SIGN_OUT_REASON_KEY, reason),
};

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  /** Set once the failure has been reported, so it is never reported twice. */
  reported?: boolean;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = session.token();
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    reportAppError({
      kind: 'network',
      silent: isInlineSurface(),
      code: 'NETWORK_ERROR',
      message: 'Cannot reach the NexusClaim API. Check your connection, then try again.',
      detail: cause instanceof Error ? cause.stack : String(cause),
    });
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the NexusClaim API.');
  }

  const text = await res.text();
  let payload: { error?: { code?: string; message?: string; details?: unknown; requestId?: string } } | null = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      // A proxy or hosting layer answered with HTML (bad gateway, auth wall).
      payload = null;
    }
  }

  if (res.status === 401 && path !== '/auth/login') {
    // The server ends an idle session; say so rather than dropping the user on
    // the sign-in screen with no explanation.
    if (payload?.error?.code === 'SESSION_EXPIRED') session.rememberReason('SESSION_EXPIRED');
    session.clear();
    window.dispatchEvent(new Event('nexusclaim:signed-out'));
  }

  if (!res.ok) {
    const failure = new ApiError(
      res.status,
      payload?.error?.code ?? (payload ? 'REQUEST_FAILED' : 'NON_JSON_RESPONSE'),
      payload?.error?.message ?? `Request failed (${res.status}).`,
      payload?.error?.details,
    );
    failure.reported = true;
    // A 401 other than a rejected sign-in already redirects; anything else is
    // surfaced in the global pop-up as well as thrown for the page to handle.
    if (!(res.status === 401 && path !== '/auth/login')) {
      reportAppError({
        kind: 'api',
        silent: isInlineSurface(),
        status: res.status,
        code: failure.code,
        message: failure.message,
        requestId: payload?.error?.requestId,
        detail: failure.details ? JSON.stringify(failure.details) : undefined,
      });
    }
    throw failure;
  }

  return payload as T;
}

export const http = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
};

export type Role =
  | 'CLAIMS_OPS_MANAGER' | 'OPS_MANAGER' | 'ADJUSTER' | 'DOCUMENT_REVIEWER'
  | 'PAYMENT_OPERATOR' | 'DATA_ENGINEER' | 'COMPLIANCE' | 'CLIENT' | 'SUPER_ADMIN';

export interface User {
  id: string;
  name: string;
  email: string;
  username?: string | null;
  role: Role;
  title?: string | null;
  active: boolean;
  city?: string | null;
  mfa?: boolean;
  lastLoginAt?: string | null;
  authority?: Record<string, number> | null;
  requestedRole?: string | null;
  pending?: boolean;
}

/** One live sign-in, as listed in the Active sessions dialog. */
export interface ActiveSession {
  id: string;
  current: boolean;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface RegisterInput {
  name: string;
  email: string;
  username?: string;
  password: string;
  accountType: 'CLIENT' | 'STAFF';
  role?: string;
}

export type RegisterResult =
  | { pending: true; user: User; message: string }
  | { pending: false; token: string; user: User; permissions: string[]; expiresInHours: number; idleTimeoutMinutes: number };

export interface Sla {
  hours: number;
  dueAt: string;
  remainingHours: number;
  breached: boolean;
}

export interface ClaimSummary {
  id: string;
  number: string;
  clientName: string;
  clientId: string;
  claimType: string;
  segment: 'personal' | 'commercial';
  status: string;
  statusLabel: string;
  amountClaimed: number;
  reserve: number;
  fraudScore: number;
  fraudBand: string;
  adjuster: string | null;
  adjusterId: string | null;
  reportedAt: string;
  lossDate: string;
  severity: string;
  sla: Sla;
}

export interface Task {
  id: string;
  claimId: string;
  claimNumber: string;
  title: string;
  ownerRole: string;
  ownerId: string | null;
  dueAt: string;
  status: 'OPEN' | 'DONE' | 'CANCELLED';
  blocking: boolean;
  stage: string;
  createdAt: string;
  overdue?: boolean;
  completedAt?: string | null;
  claim?: ClaimSummary | null;
}

export interface VerificationSignal {
  id: string;
  severity: 'pass' | 'info' | 'warn' | 'critical';
  label: string;
  detail: string;
}

export interface DocumentVerification {
  status: 'VERIFIED' | 'SUSPICIOUS' | 'FRAUD';
  score: number;
  engine: string;
  checkedAt: string;
  signals: VerificationSignal[];
  fraudSignals: string[];
  duplicateOf: string | null;
  ocr: {
    engine: string;
    source: 'text-layer' | 'none';
    confidence: number;
    characters: number;
    text: string;
    fields: { documentType?: string; amounts?: string[]; dates?: string[]; words?: number };
    complete: boolean;
  };
}

// Roles with a headers-only scope (Data Engineer) receive a reduced document
// row, so everything beyond identity and status is optional here.
export interface DocumentRow {
  id: string;
  name: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  artifact?: string;
  sizeKb?: number;
  uploadedBy?: string;
  uploadedAt?: string;
  mime?: string;
  sha256?: string | null;
  hasContent?: boolean;
  forensicRisk?: 'High' | 'Medium' | 'Low';
  ocrConfidence?: number;
  relevance?: 'RELEVANT' | 'UNRELATED';
  unreadable?: boolean;
  reviewNote?: string | null;
  verification?: DocumentVerification;
}

export interface Artifact {
  id: string;
  name: string;
  status: 'PENDING' | 'ACCEPTED' | 'WAIVED';
  requestedAt: string;
  dueAt: string;
  waived: boolean;
}

export interface AiRun {
  id: string;
  agent: string;
  agentLabel: string;
  version: string;
  confidence: number;
  summary: string;
  humanDecision: 'PENDING' | 'ACCEPTED' | 'DISCARDED';
  decidedBy: string | null;
  createdAt: string;
  rationale?: string[];
  fields?: Record<string, unknown>;
}

export interface Reserve {
  amount: number;
  status: string;
  requestedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  history: { type: string; amount: number; at: string; by: string }[];
}

export interface Evaluation {
  status: string;
  lossValue?: number;
  liabilityPercent?: number;
  recommendedSettlement?: number;
  findings?: string;
  preparedBy?: string;
  submittedAt?: string;
  version: number;
  checklist?: Record<string, boolean>;
}

export interface Approval {
  amount: number;
  preparedBy: string;
  approvedBy: string;
  approvedAt: string;
  status: string;
  withinAuthority: boolean;
}

export interface Payment {
  id: string;
  reference: string;
  amount: number;
  status: 'PENDING' | 'PAID' | 'FAILED';
  issuedBy: string | null;
  issuedAt: string | null;
  failureReason?: string;
  reconciled?: boolean;
  adapter?: string;
}

export interface PaymentBlock {
  id: string;
  reason: string;
  openedAt: string;
  resolvedAt: string | null;
  owner: string;
  resolvedBy?: string;
}

export interface NextStep {
  to: string | null;
  label: string;
  requiresReason?: boolean;
  allowed: boolean;
  reason: string | null;
}

export interface ClaimDetail {
  id: string;
  number: string;
  status: string;
  statusLabel: string;
  claimType: string;
  segment: 'personal' | 'commercial';
  clientId: string;
  clientName: string;
  clientCity: string;
  policyNumber: string;
  policyId: string;
  lossDate: string;
  reportedAt: string;
  statusEnteredAt: string;
  location: string;
  description?: string;
  amountClaimed: number;
  severity: string;
  complexity: number;
  fraudScore?: number;
  fraudReasons?: string[];
  authorityLimit?: number;
  ownerId: string;
  adjusterId: string | null;
  coverage: { outcome: string; clauses: string[]; checks: { check: string; result: string }[]; checkedAt: string | null; by: string | null; confidence?: number };
  intakeChecklist: Record<string, boolean>;
  payee: { name?: string; bankMasked?: string; verified: boolean; verifiedBy?: string | null; changedBy?: string | null };
  artifacts: Artifact[];
  documents: DocumentRow[];
  evaluation: Evaluation;
  reserve: Reserve;
  compliance: { cleared: boolean; hold: boolean; holdReason: string | null; reviewedBy: string | null; flagged: boolean; notes: string | null };
  approvals: Approval[];
  payments: Payment[];
  blocks: PaymentBlock[];
  recovery: { target: string; expected: number; deadline: string; status: string; createdBy: string } | null;
  closure: { requestedBy: string; decidedBy: string; decidedAt: string; reason: string } | null;
  denial: { reason: string; letter: string; letterApprovedBy: string | null } | null;
  aiRuns: AiRun[];
  notes: { id: string; body: string; by: string; at: string; internal: boolean }[];
  timeline: { at: string; from: string | null; to: string; actor: string; role: string; reason: string | null }[];
  tasks: Task[];
  blockingTasks: number;
  sla: Sla;
  stageProgress: { stage: string; index: number; stages: string[] };
  nextSteps: NextStep[];
  agents: string[];
}

export interface QueueRow extends ClaimSummary {}

export interface DashboardPayload {
  kpis: {
    activeMembers: number; openClaims: number; pendingClaims: number; totalClaims: number;
    reserveAvailable: number; paidToDate: number; avgClaimAmount: number; cycleDays: number;
    slaCompliance: number; aiAcceptance: number;
  };
  claimsBreakdown: { name: string; value: number; color: string }[];
  consumption: { name: string; value: number }[];
  weekly: { day: string; average: number; median: number }[];
  attention: ClaimSummary[];
  automation: {
    enabled: boolean; automated: number; escalated: number; straightThroughRate: number;
    minutesSaved: number; sweeps: number; byStage: Record<string, number>; lastRunAt: string | null;
  };
  activity: { action: string; actor: string; role: string | null; entity: string; at: string }[];
  myTasks: Task[];
}

export interface Policy {
  id: string;
  number: string;
  clientId: string;
  client?: string | null;
  product: string;
  segment: 'personal' | 'commercial';
  claimType: string;
  sumInsured: number;
  used: number;
  available?: number;
  status: string;
  startDate: string;
  endDate: string;
}

export interface AuditRow {
  seq: number;
  at: string;
  actor: string;
  actorType: string;
  role: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  requestId: string;
  hash: string;
  prevHash: string;
  diff: Record<string, unknown> | null;
}

export interface AutopilotAction {
  id?: string;
  claimId: string;
  claimNumber: string;
  stage: string;
  action: string;
  actor: string;
  at: string;
}

export const Api = {
  // auth + session
  login: (email: string, password: string) =>
    http.post<{ token: string; user: User; permissions: string[]; expiresInHours: number; idleTimeoutMinutes: number }>('/auth/login', { email, password }),
  register: (body: RegisterInput) => http.post<RegisterResult>('/auth/register', body),
  changePassword: (currentPassword: string, newPassword: string) =>
    http.post<{ ok: boolean; revokedSessions: number }>('/auth/password', { currentPassword, newPassword }),
  sessions: () =>
    http.get<{ sessions: ActiveSession[]; idleTimeoutMinutes: number }>('/auth/sessions'),
  logout: () => http.post<{ ok: boolean }>('/auth/logout'),
  me: () => http.get<{ user: User; permissions: string[]; role: { label: string; short: string }; idleTimeoutMinutes: number }>('/auth/me'),
  httpConsents: () => http.get<{ consents: { purpose: string; granted: boolean; basis?: string; updatedAt?: string }[] }>('/auth/me/consents'),
  httpSetConsent: (purpose: string, granted: boolean) =>
    http.post<{ consents: { purpose: string; granted: boolean }[] }>('/auth/me/consents', { purpose, granted }),
  demoAccounts: () => http.get<{ accounts: { email: string; name: string; role: Role; title: string }[] }>('/auth/demo-accounts'),
  meta: () => http.get<{ statuses: Record<string, { label: string; stage: string; tone: string }>; stages: string[]; roles: Record<string, { label: string; short: string }>; permissions: Record<string, { label: string; group: string }>; agents: { key: string; label: string; stage: string; version: string }[]; segments: string[] }>('/meta'),

  // dashboard + reports
  dashboard: () => http.get<DashboardPayload>('/dashboard'),
  reports: () => http.get<{
    stageCounts: { stage: string; claims: number }[];
    workload: { name: string; open: number; resolved: number }[];
    totals: { open: number; closed: number; rejected: number; paid: number; reserve: number; fraudFlags: number; recoveries: number };
    slaBreached: number;
    autopilot: { enabled: boolean; automated: number; escalated: number; straightThroughRate: number; minutesSaved: number };
  }>('/reports/summary'),

  // policies
  policies: () => http.get<{ data: Policy[] }>('/policies'),

  // claims
  claims: (params = '') => http.get<{ data: ClaimSummary[]; total: number; counts: Record<string, number> }>(`/claims${params}`),
  claim: (id: string) => http.get<ClaimDetail>(`/claims/${id}`),
  createClaim: (body: Record<string, unknown>) => http.post<{ claim: ClaimDetail }>('/claims', body),
  transition: (id: string, to: string, reason?: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/transitions`, { to, reason }),
  note: (id: string, body: string) => http.post<{ note: ClaimDetail['notes'][number] }>(`/claims/${id}/notes`, { body }),
  assign: (id: string, adjusterId: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/assign`, { adjusterId }),
  assignees: () => http.get<{ assignees: (User & { load: number })[] }>('/assignments/assignees'),
  coverageCheck: (id: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/coverage-check`),
  recordCoverage: (id: string, outcome: string, clauses: string[]) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/coverage`, { outcome, clauses }),
  waiveArtifact: (id: string, artifactId: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/artifacts/${artifactId}/waive`),
  uploadDocument: (claimId: string, body: { name: string; artifact: string; sizeKb: number; contentBase64?: string; mime?: string }) =>
    http.post<{ document: DocumentRow; claim: ClaimDetail }>(`/claims/${claimId}/documents`, body),
  reviewDocument: (id: string, decision: 'ACCEPT' | 'REJECT', reason?: string) => http.post<{ claim: ClaimDetail }>(`/documents/${id}/review`, { decision, reason }),
  documentFile: async (id: string) => {
    const token = session.token();
    const res = await fetch(`/api/documents/${id}/content`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) {
      const failure = new ApiError(res.status, 'DOCUMENT_UNAVAILABLE', 'Could not open this document');
      failure.reported = true;
      reportAppError({ kind: 'api', silent: true, status: res.status, code: failure.code, message: failure.message });
      throw failure;
    }
    return { url: URL.createObjectURL(await res.blob()), type: res.headers.get('content-type') ?? '' };
  },
  submitEvaluation: (id: string, body: Record<string, unknown>) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/evaluations`, body),
  reviewReserve: (id: string, body: { decision: 'APPROVE' | 'RETURN' | 'MODIFY'; amount?: number; reason?: string }) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/reserve/review`, body),
  complianceDecision: (id: string, decision: 'CLEAR' | 'HOLD' | 'RELEASE', reason?: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/compliance`, { decision, reason }),
  approveSettlement: (id: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/settlement/approve`),
  verifyPayee: (id: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/payee/verify`),
  issuePayment: (id: string) => http.post<{ claim: ClaimDetail; payment: Payment }>(`/claims/${id}/payments`),
  reconcile: (paymentId: string) => http.post<{ payment: Payment }>(`/payments/${paymentId}/reconcile`),
  resolveBlock: (id: string, blockId: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/blocks/${blockId}/resolve`),
  closeClaim: (id: string) => http.post<{ claim: ClaimDetail }>(`/claims/${id}/closure`),
  runAgent: (id: string, agent: string) => http.post<{ run: AiRun; claim: ClaimDetail }>(`/claims/${id}/agents/${agent}`),
  applyRun: (runId: string) => http.post<{ claim: ClaimDetail; run: AiRun }>(`/agent-runs/${runId}/apply`),
  discardRun: (runId: string) => http.post<{ run: AiRun }>(`/agent-runs/${runId}/discard`),

  // automation + queues
  automationStatus: () => http.get<{ autopilot: { enabled: boolean; lastRunAt: string | null; lastActor: string | null }; summary: DashboardPayload['automation']; agents: { key: string; label: string; stage: string; version: string }[] }>('/automation/status'),
  automationSummary: () => http.get<{ summary: DashboardPayload['automation']; actions: AutopilotAction[] }>('/automation/summary'),
  sweep: () => http.post<{ result: { intake: number; documents: number; routing: number; precomputed: number; escalated: number } }>('/automation/autopilot/run'),
  setAutopilot: (enabled: boolean) => http.put<{ autopilot: { enabled: boolean } }>('/automation/autopilot', { enabled }),
  queue: (name: string) => http.get<{ data: QueueRow[]; total: number }>(`/queues/${name}`),

  // tasks + notifications
  tasks: (scope = 'mine') => http.get<{ data: Task[] }>(`/tasks?scope=${scope}`),
  updateTask: (id: string, status: 'OPEN' | 'DONE' | 'CANCELLED') => http.patch<{ task: Task }>(`/tasks/${id}`, { status }),
  notifications: () => http.get<{ data: { id: string; title: string; body: string; read: boolean; at: string }[]; unread: number }>('/notifications'),
  readAll: () => http.post<{ ok: boolean }>('/notifications/read-all'),

  // governance
  audit: (page = 1) => http.get<{ data: AuditRow[]; total: number }>(`/audit-logs?page=${page}&pageSize=40`),
  verifyAudit: () => http.get<{ valid: boolean; entries: number; firstBrokenSeq: number | null; verifiedAt: string }>('/audit-logs/verify'),
  users: () => http.get<{ data: (User & { openClaims: number })[] }>('/admin/users'),
  createUser: (body: { name: string; email: string; username?: string; role: string; title?: string; password: string }) =>
    http.post<{ user: User }>('/admin/users', body),
  updateUser: (id: string, body: { active?: boolean; role?: string; password?: string }) => http.patch<{ user: User }>(`/admin/users/${id}`, body),
  permissions: () => http.get<{ roles: Record<string, { label: string; short: string }>; permissions: Record<string, { label: string; roles: string[]; group: string }> }>('/admin/permissions'),
  segments: () => http.get<{ segments: Record<string, { slaHours: Record<string, number>; fraudReviewThreshold: number; escalationHours: number; pendingApproval: { proposedBy: string; changes: Record<string, unknown> } | null }> }>('/config/segments'),
  proposeSegment: (segment: string, body: Record<string, unknown>) => http.post<{ segment: unknown }>(`/config/segments/${segment}`, body),
  decideSegment: (segment: string, decision: 'APPROVE' | 'REJECT') => http.post(`/config/segments/${segment}/decision`, { decision }),
  customers: () => http.get<{ data: (User & { claims: number; policies: number; consents: { purpose: string; granted: boolean }[]; possibleDuplicate: boolean })[]; total: number }>('/customers'),
  consents: () => http.get<{ data: { purpose: string; granted: boolean; user: string; updatedAt: string; basis: string }[] }>('/consents'),
  integrations: () => http.get<{
    runs: { id: string; source: string; at: string; records: number; failures: number; status: string }[];
    xref: { claimNumber: string; legacyRef: string; method: string; confidence: number }[];
    precedence: { fieldGroup: string; rule: string; source: string }[];
  }>('/integrations'),
  system: () => http.get<Record<string, unknown>>('/system'),
  errors: (limit = 50) => http.get<{
    data: { id: string; at: string; source: string; status: number; code: string; message: string; method: string | null; path: string | null; requestId: string | null; actor: string | null }[];
    stats: { total: number; retained: number; lastAt: string | null; lastErrorReported: string | null };
    at: string;
  }>(`/errors/recent?limit=${limit}`),
  health: () => http.get<{ status: string }>('/health'),
};

export async function downloadCustomersCsv() {
  const token = session.token();
  const res = await fetch('/api/customers/export', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, 'EXPORT_FAILED', 'Could not export customer records');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'nexusclaim-dsr-export.csv';
  anchor.click();
  URL.revokeObjectURL(url);
}
