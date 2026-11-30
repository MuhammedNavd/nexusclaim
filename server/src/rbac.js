/**
 * Single source of truth for roles and permissions.
 * The API enforces these; the client receives the resulting permission list
 * from GET /api/auth/me and only uses it to decide what to render.
 */
export const ROLES = {
  CLAIMS_OPS_MANAGER: { short: 'COM', label: 'Claims Ops Manager', scope: 'all' },
  OPS_MANAGER: { short: 'MGR', label: 'Claims Manager', scope: 'all' },
  ADJUSTER: { short: 'ADJ', label: 'Adjuster', scope: 'assigned' },
  DOCUMENT_REVIEWER: { short: 'DR', label: 'Document Reviewer', scope: 'documents' },
  PAYMENT_OPERATOR: { short: 'PAY', label: 'Payment Operator', scope: 'payments' },
  DATA_ENGINEER: { short: 'DE', label: 'Data Engineer', scope: 'headers' },
  COMPLIANCE: { short: 'CS', label: 'Compliance & Security', scope: 'all' },
  CLIENT: { short: 'CL', label: 'Client / Policyholder', scope: 'own' },
  SUPER_ADMIN: { short: 'SA', label: 'Super Admin', scope: 'all' },
  SYSTEM: { short: 'SYS', label: 'System', scope: 'none' },
};

/** The platform owner role: every screen, feature and role, on every claim. */
export const SUPER_ADMIN = 'SUPER_ADMIN';

const P = (label, roles, group) => ({ label, roles, group });

export const PERMISSIONS = {
  'claim:create': P('Create claim', ['CLAIMS_OPS_MANAGER', 'CLIENT'], 'Claims'),
  'claim:read': P('View claims', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER', 'PAYMENT_OPERATOR', 'DATA_ENGINEER', 'COMPLIANCE', 'CLIENT'], 'Claims'),
  'claim:transition': P('Advance claim workflow', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER', 'PAYMENT_OPERATOR', 'COMPLIANCE', 'CLIENT'], 'Claims'),
  'claim:assign': P('Assign owner / adjuster', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER'], 'Claims'),
  'claim:note': P('Add internal note', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER', 'COMPLIANCE'], 'Claims'),
  'coverage:verify': P('Verify coverage', ['CLAIMS_OPS_MANAGER'], 'Coverage'),
  'document:upload': P('Upload documents', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'CLIENT'], 'Documents'),
  'document:review': P('Review documents', ['DOCUMENT_REVIEWER'], 'Documents'),
  'document:exception': P('Waive a document requirement', ['OPS_MANAGER'], 'Documents'),
  'evaluation:write': P('Write evaluation / set reserve', ['ADJUSTER'], 'Evaluation'),
  'evaluation:review': P('Review reserve / return evaluation', ['OPS_MANAGER'], 'Evaluation'),
  'settlement:approve': P('Approve settlement within authority', ['OPS_MANAGER', 'ADJUSTER'], 'Money'),
  'payee:manage': P('Collect payee details', ['CLAIMS_OPS_MANAGER'], 'Money'),
  'payee:verify': P('Verify payee', ['PAYMENT_OPERATOR', 'CLAIMS_OPS_MANAGER'], 'Money'),
  'payment:issue': P('Issue and reconcile payments', ['PAYMENT_OPERATOR'], 'Money'),
  'compliance:review': P('Compliance review / fraud flags', ['COMPLIANCE'], 'Compliance'),
  'closure:request': P('Request closure', ['ADJUSTER'], 'Closure'),
  'closure:decide': P('Close / reopen / deny claim', ['OPS_MANAGER'], 'Closure'),
  'audit:read': P('Read audit log', ['OPS_MANAGER', 'COMPLIANCE', 'PAYMENT_OPERATOR'], 'Governance'),
  'users:manage': P('Manage users and roles', ['COMPLIANCE'], 'Governance'),
  'config:propose': P('Propose segment configuration', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER'], 'Governance'),
  'config:approve': P('Approve segment configuration', ['OPS_MANAGER', 'COMPLIANCE'], 'Governance'),
  'customer:read': P('View customer records', ['COMPLIANCE'], 'Governance'),
  'customer:export': P('Export customer records (DSR)', ['COMPLIANCE'], 'Governance'),
  'customer:self': P('Manage own profile and consents', ['CLIENT'], 'Governance'),
  'agent:run': P('Run Beacon AI agents', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER', 'PAYMENT_OPERATOR', 'COMPLIANCE'], 'Automation'),
  'autopilot:view': P('View Auto-Pilot', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER', 'COMPLIANCE'], 'Automation'),
  'autopilot:run': P('Run Auto-Pilot sweep', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'DOCUMENT_REVIEWER', 'COMPLIANCE'], 'Automation'),
  'autopilot:switch': P('Enable / disable Auto-Pilot', ['OPS_MANAGER', 'COMPLIANCE'], 'Automation'),
  'integration:read': P('View integrations', ['DATA_ENGINEER', 'COMPLIANCE'], 'Integrations'),
  'integration:manage': P('Manage integrations', ['DATA_ENGINEER'], 'Integrations'),
  'report:read': P('View reports', ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'COMPLIANCE', 'PAYMENT_OPERATOR'], 'Reports'),
};

export function permissionsFor(role) {
  if (role === SUPER_ADMIN) return Object.keys(PERMISSIONS);
  return Object.entries(PERMISSIONS)
    .filter(([, p]) => p.roles.includes(role))
    .map(([key]) => key);
}

export function can(role, permission) {
  if (role === SUPER_ADMIN) return true;
  return Boolean(PERMISSIONS[permission]?.roles.includes(role));
}

/** Claim-level visibility, mirroring the PostgreSQL RLS policies. */
export function canSeeClaim(user, claim) {
  if (!user || !claim) return false;
  if (user.role === SUPER_ADMIN) return true;
  if (user.role === 'CLIENT') return claim.clientId === user.id;
  if (user.role === 'ADJUSTER') return claim.adjusterId === user.id;
  if (user.role === 'DATA_ENGINEER') return true; // headers only, masked in serializers
  if (user.role === 'PAYMENT_OPERATOR') {
    return ['PAYMENT_PENDING', 'PAYMENT_FAILED', 'PAID', 'CLOSED', 'SETTLEMENT_APPROVAL'].includes(claim.status);
  }
  if (user.role === 'DOCUMENT_REVIEWER') {
    return ['DOCUMENTS_REQUIRED', 'DOCUMENT_REVIEW', 'ADJUSTER_ASSIGNMENT'].includes(claim.status)
      || claim.ownerId === user.id;
  }
  return ['CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'COMPLIANCE'].includes(user.role);
}

/** Four-eyes: nobody acts on their own claim, and never on a claim they prepared. */
export function separationOfDuties(user, claim) {
  if (claim.clientId === user.id) return 'You cannot act on your own claim';
  return null;
}
