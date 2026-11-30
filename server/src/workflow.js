/** Claim lifecycle: nine stages, 18 statuses, one authoritative state machine. */

export const STATUS = {
  DRAFT: { label: 'Draft', stage: 'FNOL', tone: 'slate' },
  SUBMITTED: { label: 'Submitted', stage: 'FNOL', tone: 'violet' },
  POLICY_VERIFICATION: { label: 'Policy verification', stage: 'Coverage', tone: 'violet' },
  DOCUMENTS_REQUIRED: { label: 'Documents required', stage: 'Documents', tone: 'amber' },
  DOCUMENT_REVIEW: { label: 'Document review', stage: 'Documents', tone: 'violet' },
  ADJUSTER_ASSIGNMENT: { label: 'Adjuster assignment', stage: 'Triage & assignment', tone: 'violet' },
  INVESTIGATION: { label: 'Investigation', stage: 'Investigation', tone: 'violet' },
  RESERVE_APPROVAL: { label: 'Reserve approval', stage: 'Reserve', tone: 'amber' },
  COMPLIANCE_REVIEW: { label: 'Compliance review', stage: 'Compliance', tone: 'violet' },
  SETTLEMENT_APPROVAL: { label: 'Settlement approval', stage: 'Settlement', tone: 'violet' },
  PAYMENT_PENDING: { label: 'Payment pending', stage: 'Payment', tone: 'amber' },
  PAYMENT_FAILED: { label: 'Payment failed', stage: 'Payment', tone: 'rose' },
  PAID: { label: 'Paid', stage: 'Closure', tone: 'green' },
  CLOSED: { label: 'Closed', stage: 'Closure', tone: 'green' },
  REJECTED: { label: 'Rejected', stage: 'Closure', tone: 'rose' },
  REOPENED: { label: 'Reopened', stage: 'Closure', tone: 'amber' },
  ON_HOLD: { label: 'On hold', stage: 'Hold', tone: 'slate' },
};

export const STAGES = [
  'FNOL',
  'Coverage',
  'Documents',
  'Triage & assignment',
  'Investigation',
  'Reserve',
  'Compliance',
  'Settlement',
  'Payment',
  'Closure',
];

export const OPEN_STATUSES = Object.keys(STATUS).filter(
  (s) => !['DRAFT', 'CLOSED', 'REJECTED', 'PAID'].includes(s),
);

const STAFF_ADVANCE = ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER', 'PAYMENT_OPERATOR', 'COMPLIANCE', 'SUPER_ADMIN'];

/** The platform owner performs any step; everyone else must be named in the row. */
const roleAllowed = (roles, role) => role === 'SUPER_ADMIN' || roles.includes(role);

/** Guard helpers — every returning string blocks the transition with that reason. */
const g = {
  policyEligible: (c) => (c.policyEligible ? null : 'Policy is not eligible for this loss'),
  declaration: (c) => (c.declarationAccepted ? null : 'Claimant declaration must be accepted'),
  coverageConfirmed: (c) => (c.coverage?.outcome === 'COVERED' ? null : 'Coverage has not been confirmed as Covered'),
  intakeComplete: (c) => (c.intakeChecklist?.coverage && c.intakeChecklist?.payee ? null : 'Intake checklist is incomplete'),
  payeeVerified: (c) => (c.payee?.verified ? null : 'Payee must be verified before documents can clear'),
  docsComplete: (c) =>
    c.artifacts.every((a) => a.status === 'ACCEPTED' || a.status === 'WAIVED')
      ? null
      : 'Required documents are still outstanding',
  adjuster: (c) => (c.adjusterId ? null : 'An adjuster must be assigned'),
  evaluation: (c) => (c.evaluation?.status === 'SUBMITTED' ? null : 'Evaluation must be submitted'),
  reserveAboveAuthority: (c) => (c.reserve?.amount > c.authorityLimit ? true : null),
  reserveWithinAuthority: (c) => (c.reserve?.amount <= c.authorityLimit ? true : 'Reserve exceeds adjuster authority — manager approval required'),
  reserveApproved: (c) => (c.reserve?.status === 'APPROVED' ? null : 'Reserve is not approved'),
  noHold: (c) => (c.compliance?.hold ? 'A compliance hold is active' : null),
  complianceCleared: (c) => (c.compliance?.cleared ? null : 'Compliance has not cleared the claim'),
  allApprovals: (c) => (c.approvals.length && c.approvals.every((a) => a.status === 'APPROVED') ? null : 'Settlement approvals are incomplete'),
  paid: (c) => (c.payments.some((p) => p.status === 'PAID') ? null : 'No completed payment on this claim'),
  noBlockingTasks: (c) => (c.blockingTasks > 0 ? `${c.blockingTasks} blocking task(s) remain open` : null),
  payee: (c) => (c.payee?.name ? null : 'Payee details are missing'),
};

/**
 * Transition table. `perm` is the business permission; `roles` narrows it.
 * Guards are evaluated in order and fail closed.
 */
export const TRANSITIONS = [
  { from: ['DRAFT'], to: 'SUBMITTED', roles: ['CLIENT', 'CLAIMS_OPS_MANAGER'], label: 'Submit claim', guards: [g.policyEligible, g.declaration] },
  { from: ['SUBMITTED'], to: 'POLICY_VERIFICATION', roles: ['CLAIMS_OPS_MANAGER'], label: 'Start policy verification' },
  { from: ['POLICY_VERIFICATION'], to: 'DOCUMENTS_REQUIRED', roles: ['CLAIMS_OPS_MANAGER'], label: 'Request documents', guards: [g.coverageConfirmed, g.payeeVerified] },
  { from: ['POLICY_VERIFICATION'], to: 'DOCUMENT_REVIEW', roles: ['CLAIMS_OPS_MANAGER'], label: 'Send straight to document review', guards: [g.coverageConfirmed, g.intakeComplete, g.payeeVerified] },
  { from: ['DOCUMENTS_REQUIRED'], to: 'DOCUMENT_REVIEW', roles: ['CLIENT', 'CLAIMS_OPS_MANAGER', 'DOCUMENT_REVIEWER'], label: 'Send documents for review' },
  { from: ['DOCUMENT_REVIEW'], to: 'DOCUMENTS_REQUIRED', roles: ['DOCUMENT_REVIEWER', 'CLAIMS_OPS_MANAGER'], label: 'Re-request documents', requiresReason: true },
  { from: ['DOCUMENT_REVIEW'], to: 'ADJUSTER_ASSIGNMENT', roles: ['DOCUMENT_REVIEWER', 'CLAIMS_OPS_MANAGER'], label: 'Documents complete — assign adjuster', guards: [g.docsComplete] },
  { from: ['ADJUSTER_ASSIGNMENT'], to: 'INVESTIGATION', roles: ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER'], label: 'Begin investigation', guards: [g.adjuster] },
  { from: ['INVESTIGATION'], to: 'RESERVE_APPROVAL', roles: ['ADJUSTER'], label: 'Submit reserve for approval', guards: [g.evaluation, g.reserveAboveAuthority] },
  { from: ['INVESTIGATION'], to: 'COMPLIANCE_REVIEW', roles: ['ADJUSTER'], label: 'Submit evaluation (reserve within authority)', guards: [g.evaluation, g.reserveWithinAuthority] },
  { from: ['RESERVE_APPROVAL'], to: 'COMPLIANCE_REVIEW', roles: ['OPS_MANAGER'], label: 'Approve reserve', guards: [g.evaluation] },
  { from: ['RESERVE_APPROVAL'], to: 'INVESTIGATION', roles: ['OPS_MANAGER'], label: 'Return evaluation', requiresReason: true },
  { from: ['COMPLIANCE_REVIEW'], to: 'SETTLEMENT_APPROVAL', roles: ['COMPLIANCE'], label: 'Clear compliance', guards: [g.complianceCleared, g.noHold] },
  { from: ['COMPLIANCE_REVIEW'], to: 'INVESTIGATION', roles: ['COMPLIANCE'], label: 'Return to investigation', requiresReason: true },
  { from: ['SETTLEMENT_APPROVAL'], to: 'PAYMENT_PENDING', roles: ['ADJUSTER', 'OPS_MANAGER'], label: 'Release to payment', guards: [g.allApprovals, g.noHold] },
  { from: ['PAYMENT_PENDING'], to: 'PAID', roles: ['SYSTEM'], label: 'Payment completed', guards: [g.payee] },
  { from: ['PAYMENT_PENDING'], to: 'PAYMENT_FAILED', roles: ['SYSTEM'], label: 'Payment failed' },
  { from: ['PAYMENT_FAILED'], to: 'PAYMENT_PENDING', roles: ['PAYMENT_OPERATOR'], label: 'Retry payment', guards: [g.noHold] },
  { from: ['PAID'], to: 'CLOSED', roles: ['OPS_MANAGER'], label: 'Close claim', guards: [g.paid, g.noBlockingTasks, g.noHold] },
  { from: ['POLICY_VERIFICATION', 'DOCUMENTS_REQUIRED', 'INVESTIGATION', 'RESERVE_APPROVAL', 'COMPLIANCE_REVIEW', 'SETTLEMENT_APPROVAL'], to: 'REJECTED', roles: ['OPS_MANAGER'], label: 'Deny claim', requiresReason: true },
  { from: ['REJECTED', 'CLOSED'], to: 'REOPENED', roles: ['OPS_MANAGER'], label: 'Reopen claim', requiresReason: true },
  { from: ['REOPENED'], to: 'INVESTIGATION', roles: ['OPS_MANAGER'], label: 'Resume investigation' },
];

export const HOLDABLE = OPEN_STATUSES.filter((s) => s !== 'ON_HOLD');

export function transitionsFor(claim) {
  return TRANSITIONS.filter((t) => t.from.includes(claim.status));
}

export function availableTransitions(claim, user) {
  const resume = claim.status === 'ON_HOLD'
    ? [{
      to: claim.heldStatus,
      label: 'Resume claim',
      allowed: user.role !== 'CLIENT',
      reason: user.role === 'CLIENT' ? 'Only staff can resume a held claim' : null,
    }]
    : [];
  const direct = transitionsFor(claim)
    .filter((t) => t.to !== 'ON_HOLD')
    .map((t) => {
      const reasons = t.guards ? t.guards.map((fn) => fn(claim)).filter(Boolean) : [];
      const roleOk = roleAllowed(t.roles, user.role);
      return {
        to: t.to,
        label: t.label,
        permission: t.perm,
        requiresReason: Boolean(t.requiresReason),
        allowed: roleOk && reasons.length === 0,
        reason: !roleOk
          ? `Only ${t.roles.map((r) => r.toLowerCase().replace(/_/g, ' ')).join(', ')} can do this`
          : reasons[0] ?? null,
      };
    });
  const holds = claim.status !== 'ON_HOLD' && HOLDABLE.includes(claim.status) && STAFF_ADVANCE.includes(user.role)
    ? [{ to: 'ON_HOLD', label: 'Place on hold', requiresReason: true, allowed: true, reason: null }]
    : [];
  return [...direct, ...holds, ...resume];
}

const reject = (message) => {
  const err = new Error(message);
  err.status = 422;
  err.code = 'WORKFLOW_REJECTED';
  return err;
};

/** Applies a transition in place and returns the status-history entry. */
export function applyTransition(claim, to, user, reason) {
  const from = claim.status;
  if (!to) throw reject('Transition target is required');
  if (to === 'ON_HOLD') {
    if (!HOLDABLE.includes(from)) throw reject('Claim cannot be held from this status');
    if (!reason) throw reject('A reason is required to place a claim on hold');
    claim.heldStatus = from;
    claim.status = 'ON_HOLD';
  } else if (from === 'ON_HOLD') {
    if (claim.heldStatus !== to) throw reject('A held claim can only resume to its held status');
    claim.status = to;
    claim.heldStatus = null;
  } else {
    const t = TRANSITIONS.find((x) => x.to === to && x.from.includes(from));
    if (!t) throw reject(`Transition ${from} → ${to} is not permitted`);
    if (!roleAllowed(t.roles, user.role)) throw reject(`Your role cannot perform ${t.label}`);
    if (t.requiresReason && !reason) throw reject('A reason is required for this transition');
    const blocked = (t.guards ?? []).map((fn) => fn(claim)).filter(Boolean);
    if (blocked.length) throw reject(blocked[0]);
    claim.status = to;
  }
  claim.statusEnteredAt = new Date().toISOString();
  const entry = {
    at: claim.statusEnteredAt,
    from,
    to: claim.status,
    actor: user.name ?? 'System',
    role: user.role,
    reason: reason ?? null,
  };
  claim.timeline.unshift(entry);
  return entry;
}

export function stageProgress(status) {
  const stage = STATUS[status]?.stage ?? 'FNOL';
  const index = STAGES.indexOf(stage);
  return { stage, index: index < 0 ? 0 : index, stages: STAGES };
}
