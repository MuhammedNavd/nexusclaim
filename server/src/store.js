/**
 * Reference data store.
 *
 * The API talks to this module only, so production can swap the in-memory
 * collections for Neon PostgreSQL (see docs/ARCHITECTURE.md §Data). Seeded
 * data is deterministic so demos, screenshots and reviews are reproducible.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from './auth.js';
import { env } from './env.js';
import { seededVerification } from './documents.js';
import { SEED_VERSION, databaseEnabled, ensureSchema, getMeta, loadState, saveState, setMeta, withMigrationLock } from './db.js';

const DAY = 864e5;
const now = () => Date.now();
const iso = (t) => new Date(t).toISOString();
const daysAgo = (d) => now() - d * DAY;

export const DEMO_PASSWORD = 'Nexus@2026';

const STAFF = [
  { name: 'Aisha Rahman', role: 'CLAIMS_OPS_MANAGER', title: 'Claims Ops Manager · Personal lines' },
  { name: 'Daniel Okafor', role: 'OPS_MANAGER', title: 'Claims Manager · Portfolio oversight' },
  { name: 'Priya Nair', role: 'ADJUSTER', title: 'Adjuster · Motor & Property' },
  { name: 'Marcus Lee', role: 'ADJUSTER', title: 'Adjuster · Health & Liability' },
  { name: 'Sonia Verma', role: 'DOCUMENT_REVIEWER', title: 'Document Reviewer · Intake quality' },
  { name: 'Tomás Rivera', role: 'PAYMENT_OPERATOR', title: 'Payment Operator · Settlements' },
  { name: 'Elena Petrova', role: 'COMPLIANCE', title: 'Compliance & Security Lead' },
  { name: 'Ravi Menon', role: 'DATA_ENGINEER', title: 'Data Engineer · Integrations' },
];

const FIRST = ['Aditi', 'Rohan', 'Meera', 'Kabir', 'Sara', 'Vikram', 'Nina', 'Arjun', 'Leila', 'Omar', 'Tara', 'Dev', 'Zoya', 'Ishaan', 'Anya', 'Kabira', 'Neel', 'Riya', 'Samir', 'Maya', 'Farah', 'Karan', 'Irene', 'Luca', 'Hana', 'Noah', 'Amara', 'Yusuf', 'Elin', 'Marco', 'Asha', 'Theo'];
const LAST = ['Kapoor', 'Iyer', 'Sharma', 'Bose', 'Khan', 'Rao', 'Fernandes', 'Patel', 'Haddad', 'Silva', 'Menon', 'Chandra', 'Ali', 'Nguyen', 'Costa', 'Osei'];
const CITIES = ['Mumbai', 'Bengaluru', 'Delhi', 'Pune', 'Hyderabad', 'Chennai', 'Kochi', 'Jaipur', 'Kolkata', 'Ahmedabad'];
const PRODUCTS = [
  { product: 'Motor Comprehensive', segment: 'personal', claimType: 'Motor' },
  { product: 'Home Protect', segment: 'personal', claimType: 'Property' },
  { product: 'Family Health', segment: 'personal', claimType: 'Health' },
  { product: 'Travel Secure', segment: 'personal', claimType: 'Travel' },
  { product: 'Commercial Property', segment: 'commercial', claimType: 'Property' },
  { product: 'Fleet Motor', segment: 'commercial', claimType: 'Motor' },
  { product: 'Public Liability', segment: 'commercial', claimType: 'Liability' },
  { product: 'Group Health', segment: 'commercial', claimType: 'Health' },
];

const ARTIFACTS = {
  Motor: ['Proof of loss', 'Vehicle photographs', 'Repair estimate'],
  Property: ['Proof of loss', 'Property photographs', 'Purchase invoice'],
  Health: ['Medical report', 'Hospital invoice'],
  Travel: ['Proof of loss', 'Travel invoice', 'Boarding pass'],
  Liability: ['Proof of loss', 'Third-party correspondence'],
};

const FRAUD_TAXONOMY = [
  'Late notification', 'Duplicate suspected', 'High value', 'Rapid claim after inception',
  'Inconsistent statements', 'Document tampering', 'Duplicate document image',
  'Image predates loss', 'Shared bank account', 'Premises not found', 'Correlated ring timing',
];

const RANK = {
  DRAFT: 0, SUBMITTED: 1, POLICY_VERIFICATION: 2, DOCUMENTS_REQUIRED: 3, DOCUMENT_REVIEW: 4,
  ADJUSTER_ASSIGNMENT: 5, INVESTIGATION: 6, RESERVE_APPROVAL: 7, COMPLIANCE_REVIEW: 8,
  SETTLEMENT_APPROVAL: 9, PAYMENT_PENDING: 10, PAYMENT_FAILED: 10, PAID: 11, CLOSED: 12,
  REJECTED: 4, REOPENED: 6, ON_HOLD: 6,
};

const CHAIN = ['DRAFT', 'SUBMITTED', 'POLICY_VERIFICATION', 'DOCUMENTS_REQUIRED', 'DOCUMENT_REVIEW',
  'ADJUSTER_ASSIGNMENT', 'INVESTIGATION', 'RESERVE_APPROVAL', 'COMPLIANCE_REVIEW',
  'SETTLEMENT_APPROVAL', 'PAYMENT_PENDING', 'PAID', 'CLOSED'];

const CLAIM_SPECS = [
  ['SUBMITTED', 0, 'Motor', 48500, 0, 0],
  ['SUBMITTED', 1, 'Property', 82000, 0, 0],
  ['POLICY_VERIFICATION', 2, 'Health', 31500, 1, 0],
  ['POLICY_VERIFICATION', 3, 'Motor', 96000, 1, 22],
  ['DOCUMENTS_REQUIRED', 4, 'Travel', 17800, 3, 0],
  ['DOCUMENTS_REQUIRED', 5, 'Motor', 41200, 4, 0],
  ['DOCUMENTS_REQUIRED', 6, 'Property', 126000, 5, 35],
  ['DOCUMENT_REVIEW', 7, 'Health', 68000, 2, 0],
  ['DOCUMENT_REVIEW', 8, 'Motor', 24500, 3, 0],
  ['DOCUMENT_REVIEW', 9, 'Travel', 9600, 6, 0],
  ['ADJUSTER_ASSIGNMENT', 10, 'Property', 156000, 4, 0],
  ['INVESTIGATION', 11, 'Motor', 27800, 7, 0],
  ['INVESTIGATION', 12, 'Health', 41000, 9, 0],
  ['INVESTIGATION', 13, 'Liability', 88000, 8, 18],
  ['RESERVE_APPROVAL', 14, 'Motor', 62000, 10, 0],
  ['RESERVE_APPROVAL', 15, 'Property', 184000, 12, 0],
  ['COMPLIANCE_REVIEW', 16, 'Health', 73500, 14, 28],
  ['SETTLEMENT_APPROVAL', 17, 'Motor', 19000, 15, 0],
  ['PAYMENT_PENDING', 18, 'Travel', 12400, 16, 0],
  ['PAYMENT_FAILED', 19, 'Motor', 15200, 18, 0],
  ['PAID', 20, 'Property', 52000, 22, 0],
  ['PAID', 21, 'Health', 26500, 25, 0],
  ['CLOSED', 22, 'Motor', 38000, 40, 0],
  ['REJECTED', 23, 'Property', 21000, 30, 12],
  ['ON_HOLD', 24, 'Motor', 47000, 12, 45],
  ['CLOSED', 25, 'Travel', 8900, 55, 0],
];

function auditEntry(db, entry) {
  const prev = db.auditLogs[0];
  const seq = (prev?.seq ?? 0) + 1;
  const body = {
    seq,
    at: entry.at ?? iso(now()),
    actor: entry.actor,
    actorType: entry.actorType ?? 'USER',
    role: entry.role ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    requestId: entry.requestId ?? 'seed',
    diff: entry.diff ?? null,
    prevHash: prev?.hash ?? 'GENESIS',
  };
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const row = { ...body, hash };
  db.auditLogs.unshift(row);
  return row;
}

export function appendAudit(db, entry) {
  return auditEntry(db, entry);
}

const slug = (name) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, '.');

function seedTasks(db, claim) {
  const postStage = {
    SUBMITTED: ['Acknowledge and start verification', 'CLAIMS_OPS_MANAGER', 24],
    POLICY_VERIFICATION: ['Confirm coverage and collect payee', 'CLAIMS_OPS_MANAGER', 48],
    DOCUMENTS_REQUIRED: ['Chase outstanding documents from client', 'CLAIMS_OPS_MANAGER', 72],
    DOCUMENT_REVIEW: ['Review uploaded documents', 'DOCUMENT_REVIEWER', 48],
    ADJUSTER_ASSIGNMENT: ['Assign an adjuster', 'CLAIMS_OPS_MANAGER', 24],
    INVESTIGATION: ['Complete investigation and submit evaluation', 'ADJUSTER', 120],
    RESERVE_APPROVAL: ['Approve or return reserve', 'OPS_MANAGER', 24],
    COMPLIANCE_REVIEW: ['Compliance review and clear', 'COMPLIANCE', 72],
    SETTLEMENT_APPROVAL: ['Approve settlement within authority', 'OPS_MANAGER', 48],
    PAYMENT_PENDING: ['Verify payee and issue payment', 'PAYMENT_OPERATOR', 48],
    PAYMENT_FAILED: ['Resolve failed payment and retry', 'PAYMENT_OPERATOR', 24],
    PAID: ['Request closure', 'ADJUSTER', 120],
    REJECTED: ['Send approved denial letter', 'OPS_MANAGER', 48],
    ON_HOLD: ['Resolve hold and resume claim', 'OPS_MANAGER', 48],
    REOPENED: ['Re-investigate reopened claim', 'ADJUSTER', 48],
  };
  const spec = postStage[claim.status];
  if (!spec) return;
  const [title, role, hours] = spec;
  const dueAt = iso(new Date(claim.statusEnteredAt).getTime() + hours * 36e5);
  db.tasks.push({
    id: randomUUID(),
    claimId: claim.id,
    claimNumber: claim.number,
    title,
    ownerRole: role,
    ownerId: role === 'ADJUSTER' ? claim.adjusterId : null,
    dueAt,
    status: 'OPEN',
    blocking: ['DOCUMENT_REVIEW', 'RESERVE_APPROVAL', 'COMPLIANCE_REVIEW', 'SETTLEMENT_APPROVAL', 'PAID'].includes(claim.status),
    stage: claim.status,
    createdAt: claim.statusEnteredAt,
  });
}

export async function seedStore() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const db = {
    users: [], policies: [], claims: [], tasks: [], notifications: [], consents: [],
    auditLogs: [], autopilotActions: [], integrations: { runs: [], xref: [], precedence: [] },
    dsr: [],
    config: {
      autopilot: { enabled: true, provider: 'beacon', maxLoss: 25000, switchBy: null },
      authorityLimits: {
        ADJUSTER: { personal: 15000, commercial: 30000 },
        OPS_MANAGER: { personal: 250000, commercial: 1000000 },
        PAYMENT_OPERATOR: { personal: 10000, commercial: 25000 },
        SUPER_ADMIN: { personal: 1000000000, commercial: 1000000000 },
      },
      segments: {
        personal: {
          requiredArtifacts: ARTIFACTS,
          slaHours: { SUBMITTED: 24, POLICY_VERIFICATION: 48, DOCUMENTS_REQUIRED: 336, DOCUMENT_REVIEW: 48, ADJUSTER_ASSIGNMENT: 24, INVESTIGATION: 240, RESERVE_APPROVAL: 24, COMPLIANCE_REVIEW: 72, SETTLEMENT_APPROVAL: 48, PAYMENT_PENDING: 48, PAYMENT_FAILED: 24, PAID: 120, REOPENED: 48 },
          fraudReviewThreshold: 60,
          escalationHours: 12,
          pendingApproval: null,
        },
        commercial: {
          requiredArtifacts: ARTIFACTS,
          slaHours: { SUBMITTED: 24, POLICY_VERIFICATION: 72, DOCUMENTS_REQUIRED: 504, DOCUMENT_REVIEW: 48, ADJUSTER_ASSIGNMENT: 24, INVESTIGATION: 480, RESERVE_APPROVAL: 48, COMPLIANCE_REVIEW: 120, SETTLEMENT_APPROVAL: 72, PAYMENT_PENDING: 48, PAYMENT_FAILED: 24, PAID: 240, REOPENED: 48 },
          fraudReviewThreshold: 60,
          escalationHours: 24,
          pendingApproval: null,
        },
      },
    },
  };

  STAFF.forEach((s, i) => {
    db.users.push({
      id: randomUUID(),
      name: s.name,
      email: `${slug(s.name)}@harborpoint.example`,
      role: s.role,
      title: s.title,
      passwordHash,
      active: true,
      createdAt: iso(daysAgo(400)),
      authority: s.role === 'ADJUSTER' ? { personal: 15000, commercial: 30000 } : null,
      lastLoginAt: iso(daysAgo(i % 4)),
      mfa: false,
    });
  });

  // Platform owner: every screen, feature and role. The password comes from
  // ADMIN_INITIAL_PASSWORD, or is generated once and printed to the server log.
  db.users.push(await superAdminUser());

  const clients = [];
  for (let i = 0; i < 32; i += 1) {
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`;
    const client = {
      id: randomUUID(),
      name,
      email: `${slug(name)}.${i}@example.com`,
      role: 'CLIENT',
      title: i < 4 ? 'Commercial policyholder' : 'Personal policyholder',
      passwordHash,
      active: true,
      city: CITIES[i % CITIES.length],
      createdAt: iso(daysAgo(300 + i * 4)),
      lastLoginAt: iso(daysAgo(i % 21)),
      phoneEnc: null,
      mfa: i % 3 === 0,
    };
    clients.push(client);
    db.users.push(client);
  }

  clients.forEach((client, i) => {
    const p = PRODUCTS[i % PRODUCTS.length];
    const sumInsured = p.segment === 'commercial' ? 2500000 + i * 90000 : 300000 + i * 45000;
    const policy = {
      id: randomUUID(),
      number: `POL-2026-${String(4100 + i)}`,
      clientId: client.id,
      product: p.product,
      segment: p.segment,
      claimType: p.claimType,
      sumInsured,
      used: Math.round(sumInsured * (0.06 + ((i * 7) % 20) / 100)),
      status: 'ACTIVE',
      startDate: iso(daysAgo(240 + i)),
      endDate: iso(daysAgo(-125 + i)),
      deductibles: { personal: 2500, commercial: 5000 },
    };
    db.policies.push(policy);
  });

  const com = db.users.find((u) => u.role === 'CLAIMS_OPS_MANAGER');
  const mgr = db.users.find((u) => u.role === 'OPS_MANAGER');
  const dr = db.users.find((u) => u.role === 'DOCUMENT_REVIEWER');
  const pay = db.users.find((u) => u.role === 'PAYMENT_OPERATOR');
  const cs = db.users.find((u) => u.role === 'COMPLIANCE');
  const adjusters = db.users.filter((u) => u.role === 'ADJUSTER');

  CLAIM_SPECS.forEach(([status, clientIdx, claimType, amount, age, fraudScore], idx) => {
    const client = clients[clientIdx];
    const policy = db.policies.find((p) => p.clientId === client.id);
    const adjuster = adjusters[idx % adjusters.length];
    const rank = RANK[status];
    const reported = daysAgo(age);
    const limit = db.config.authorityLimits.ADJUSTER[policy.segment];
    const reserveAmount = rank >= 7 ? Math.max(limit + 25000, Math.round(amount * 0.82)) : Math.min(limit - 500, Math.round(amount * 0.8));
    const fraudReasons = fraudScore ? FRAUD_TAXONOMY.filter((_, i) => (idx + i) % 5 === 0).slice(0, fraudScore > 40 ? 3 : 1) : [];
    const claim = {
      id: randomUUID(),
      number: `HPC-2026-${String(100 + idx).padStart(6, '0')}`,
      policyId: policy.id,
      policyNumber: policy.number,
      policyEligible: true,
      declarationAccepted: true,
      clientId: client.id,
      clientName: client.name,
      clientCity: client.city,
      segment: policy.segment,
      claimType,
      status,
      heldStatus: status === 'ON_HOLD' ? 'INVESTIGATION' : null,
      lossDate: iso(daysAgo(age + 2)),
      reportedAt: iso(reported),
      statusEnteredAt: iso(reported + 2 * 36e5),
      location: `${CITIES[idx % CITIES.length]} — ${['Andheri East', 'Indiranagar', 'Connaught Place', 'Baner', 'Banjara Hills', 'T. Nagar'][idx % 6]}`,
      amountClaimed: amount,
      severity: amount > 200000 ? 'High' : amount > 50000 ? 'Medium' : 'Low',
      complexity: 1 + (idx % 4),
      fraudScore,
      fraudReasons,
      authorityLimit: limit,
      ownerId: com.id,
      adjusterId: rank >= 6 ? adjuster.id : rank === 5 ? null : null,
      coverage: rank >= 2 || status === 'REJECTED'
        ? { outcome: status === 'REJECTED' ? 'NOT_COVERED' : 'COVERED', clauses: status === 'REJECTED' ? ['EXC-5.4'] : ['COV-2.1', 'DED-1.1'], checks: [{ check: 'Policy active', result: 'PASS' }, { check: 'Within sum insured', result: 'PASS' }], checkedAt: iso(reported + 3 * 36e5), by: com.name, confidence: 0.72 }
        : { outcome: 'PENDING', clauses: [], checks: [], checkedAt: null, by: null },
      intakeChecklist: {
        coverage: rank >= 2, payee: rank >= 3, documents: rank >= 4,
        route: rank >= 6, reviewed: rank >= 6,
      },
      payee: {
        name: client.name,
        bankMasked: `•••• ${String(4200 + idx * 7).slice(-4)}`,
        bankHash: createHash('sha256').update(`acct-${idx % 5}`).digest('hex').slice(0, 12),
        verified: rank >= 3,
        verifiedBy: rank >= 3 ? pay.name : null,
        changedBy: null,
      },
      artifacts: (ARTIFACTS[claimType] ?? ['Proof of loss']).map((name, i) => ({
        id: `${idx}-${i}`,
        name,
        status: rank >= 5 ? 'ACCEPTED' : rank >= 3 && i === 0 ? 'ACCEPTED' : 'PENDING',
        requestedAt: iso(reported + 4 * 36e5),
        dueAt: iso(reported + (policy.segment === 'personal' ? 14 : 21) * DAY),
        waived: false,
      })),
      documents: (ARTIFACTS[claimType] ?? ['Proof of loss']).map((name, i) => ({
        id: randomUUID(),
        name: `${name.toLowerCase().replace(/ /g, '-')}-${idx}-${i}.pdf`,
        artifact: name,
        sizeKb: 240 + idx * 13 + i * 40,
        status: rank >= 5 ? 'ACCEPTED' : rank >= 3 && i === 0 ? 'ACCEPTED' : 'PENDING',
        uploadedBy: client.name,
        uploadedAt: iso(reported + (i + 1) * 6 * 36e5),
        forensicRisk: fraudScore >= 30 && i === 0 ? 'High' : 'Low',
        ocrConfidence: 0.82 + ((idx + i) % 12) / 100,
        relevance: idx === 9 && i === 2 ? 'UNRELATED' : 'RELEVANT',
        unreadable: false,
        reviewNote: rank >= 5 ? 'Accepted by reviewer — legible, matches claim' : null,
      })),
      evaluation: rank >= 6 ? {
        status: 'SUBMITTED',
        lossValue: amount,
        liabilityPercent: 85 + (idx % 3) * 5,
        recommendedSettlement: Math.round(amount * 0.9),
        findings: 'Damage consistent with the reported loss. Photographs and estimate reviewed. Deductible applied.',
        preparedBy: adjuster.name,
        submittedAt: iso(reported + 5 * DAY),
        version: 1,
        checklist: { siteVisit: true, evidence: true, liability: true, deductible: true },
      } : { status: 'DRAFT', version: 0 },
      reserve: {
        amount: rank >= 6 ? reserveAmount : 0,
        status: rank >= 8 ? 'APPROVED' : rank === 7 ? 'PENDING_APPROVAL' : rank >= 6 ? 'WITHIN_AUTHORITY' : 'NOT_SET',
        requestedBy: rank >= 6 ? adjuster.name : null,
        reviewedBy: rank >= 8 ? mgr.name : null,
        reviewedAt: rank >= 8 ? iso(reported + 6 * DAY) : null,
        history: rank >= 6 ? [{ type: 'POST', amount: reserveAmount, at: iso(reported + 5 * DAY), by: adjuster.name }] : [],
      },
      compliance: {
        cleared: rank >= 8,
        hold: status === 'ON_HOLD',
        holdReason: status === 'ON_HOLD' ? 'Image forensics flagged edits after capture — pending ring review' : null,
        reviewedBy: rank >= 8 ? cs.name : null,
        flagged: fraudScore >= 60,
        notes: fraudScore ? 'Fraud reason codes on file; score never decides the claim.' : null,
      },
      approvals: rank >= 9 ? [{
        amount: Math.round(amount * 0.9),
        preparedBy: adjuster.name,
        approvedBy: mgr.name,
        approvedAt: iso(reported + 8 * DAY),
        status: 'APPROVED',
        withinAuthority: true,
      }] : [],
      payments: rank >= 10 ? [{
        id: randomUUID(),
        reference: `SIM-${2026}${String(idx).padStart(4, '0')}`,
        amount: Math.round(amount * 0.9),
        status: status === 'PAYMENT_FAILED' ? 'FAILED' : status === 'PAYMENT_PENDING' ? 'PENDING' : 'PAID',
        issuedBy: status === 'PAYMENT_PENDING' ? null : pay.name,
        issuedAt: rank >= 11 ? iso(reported + 10 * DAY) : null,
        failureReason: status === 'PAYMENT_FAILED' ? 'Beneficiary account name mismatch — retry after correction' : null,
        reconciled: status === 'PAID' || status === 'CLOSED',
        adapter: 'simulated',
      }] : [],
      blocks: status === 'PAYMENT_FAILED' ? [{
        id: randomUUID(), reason: 'Beneficiary name mismatch at the payment portal',
        openedAt: iso(reported + 11 * DAY), resolvedAt: null, owner: pay.name,
      }] : [],
      recovery: status === 'CLOSED' ? {
        target: 'Third-party transporter', expected: Math.round(amount * 0.25),
        deadline: iso(now() + 900 * DAY), status: 'OPEN', createdBy: adjuster.name,
      } : null,
      closure: status === 'CLOSED' ? { requestedBy: adjuster.name, decidedBy: mgr.name, decidedAt: iso(reported + 20 * DAY), reason: 'Settlement complete, recoveries tracked' } : null,
      denial: status === 'REJECTED' ? {
        reason: 'Loss falls under gradual deterioration exclusion EXC-5.4',
        letterApprovedBy: mgr.name,
        letter: 'Dear policyholder, after review against clause EXC-5.4 the claim is not admissible.',
      } : null,
      aiRuns: [],
      notes: fraudScore ? [{
        id: randomUUID(), body: 'Fraud reason codes recorded. Score is advisory only.', by: cs.name, at: iso(reported + 2 * DAY), internal: true,
      }] : [],
      timeline: [],
      blockingTasks: 0,
      precomputed: null,
    };

    // Timeline: walk the canonical chain to the current status.
    const chainIndex = status === 'REJECTED' ? 8 : status === 'ON_HOLD' ? 6 : status === 'PAID' || status === 'CLOSED' ? 12 : rank;
    const path = CHAIN.slice(0, Math.max(1, Math.min(chainIndex, 12)));
    if (status === 'ON_HOLD') path.push('ON_HOLD');
    if (status === 'REJECTED') path.push('REJECTED');
    const span = Math.max(1, (now() - reported) / Math.max(1, path.length));
    path.forEach((step, i) => {
      claim.timeline.unshift({
        at: iso(reported + i * span),
        from: i === 0 ? null : path[i - 1],
        to: step,
        actor: i < 2 ? client.name : i < 5 ? com.name : step === 'DOCUMENT_REVIEW' ? dr.name : adjusters[idx % 2].name,
        role: i < 2 ? 'CLIENT' : i < 5 ? 'CLAIMS_OPS_MANAGER' : 'ADJUSTER',
        reason: step === 'ON_HOLD' ? claim.compliance.holdReason : null,
      });
    });
    claim.statusEnteredAt = claim.timeline[0]?.at ?? iso(reported);

    // AI runs staged by lifecycle position.
    const agentFor = rank >= 8 ? 'payee-anomaly' : rank >= 6 ? 'reserve-recommender' : rank >= 4 ? 'triage-router' : 'coverage-checker';
    claim.aiRuns.push({
      id: randomUUID(),
      agent: agentFor,
      agentLabel: agentFor.replace(/-/g, ' '),
      version: 'beacon-v3.1',
      confidence: 0.72 + (idx % 15) / 100,
      summary: agentFor === 'coverage-checker'
        ? 'Coverage: one clause names the loss, no exclusion matched. Human confirmation required.'
        : agentFor === 'triage-router'
          ? `Severity ${claim.severity}, complexity ${claim.complexity}, fraud score ${fraudScore}, suggested adjuster ${adjuster.name}.`
          : agentFor === 'reserve-recommender'
            ? `Reserve range ${Math.round(reserveAmount * 0.7)}–${Math.round(reserveAmount * 1.15)} with point estimate.`
            : 'Payee screened: no shared-account match; draft request prepared.',
      humanDecision: idx % 3 === 0 ? 'ACCEPTED' : idx % 3 === 1 ? 'PENDING' : 'DISCARDED',
      decidedBy: idx % 3 === 0 ? com.name : null,
      createdAt: iso(reported + 5 * 36e5),
      provider: 'beacon',
      fields: {},
    });

    claim.documents.forEach((doc) => {
      doc.mime = 'application/pdf';
      doc.hasContent = false;
      doc.sha256 = createHash('sha256').update(`${claim.number}:${doc.name}`).digest('hex');
      doc.verification = seededVerification(doc, claim);
      // A document that fails forensics never stays cleared.
      if (doc.verification.status === 'FRAUD') doc.status = 'PENDING';
    });

    db.claims.push(claim);
    seedTasks(db, claim);
  });

  db.tasks.forEach((t) => {
    const claim = db.claims.find((c) => c.id === t.claimId);
    if (claim && t.blocking && t.status === 'OPEN') claim.blockingTasks += 1;
  });

  // Notifications
  const attention = db.claims.filter((c) => ['RESERVE_APPROVAL', 'COMPLIANCE_REVIEW', 'SETTLEMENT_APPROVAL', 'PAYMENT_FAILED', 'ON_HOLD'].includes(c.status));
  attention.slice(0, 5).forEach((c) => {
    db.notifications.push({
      id: randomUUID(),
      userId: c.status === 'COMPLIANCE_REVIEW' ? cs.id : mgr.id,
      title: `${c.number} needs your decision`,
      body: `${c.claimType} claim for ${c.clientName} is at ${c.status.replace(/_/g, ' ').toLowerCase()}.`,
      claimId: c.id,
      read: false,
      at: iso(daysAgo(1)),
    });
  });

  // Consents (privacy by design — purpose-bound, revocable)
  clients.slice(0, 12).forEach((c, i) => {
    db.consents.push(
      { id: randomUUID(), userId: c.id, purpose: 'claims_processing', granted: true, basis: 'contract', updatedAt: iso(daysAgo(30)) },
      { id: randomUUID(), userId: c.id, purpose: 'fraud_prevention', granted: true, basis: 'legal_obligation', updatedAt: iso(daysAgo(30)) },
      { id: randomUUID(), userId: c.id, purpose: 'marketing', granted: i % 4 === 0, basis: 'consent', updatedAt: iso(daysAgo(12)) },
    );
  });

  // Audit trail: creation + latest transition per claim, then governance actions.
  db.claims.forEach((c, i) => {
    auditEntry(db, {
      actor: c.clientName, role: 'CLIENT', entity: 'claim', entityId: c.id,
      action: 'CLAIM_CREATED', at: c.reportedAt, diff: { amountClaimed: c.amountClaimed, claimType: c.claimType },
    });
    auditEntry(db, {
      actor: c.timeline[0]?.actor ?? com.name, role: c.timeline[0]?.role ?? 'CLAIMS_OPS_MANAGER',
      entity: 'claim', entityId: c.id, action: `STATUS_${c.status}`, at: c.statusEnteredAt,
      diff: { from: c.timeline[1]?.to ?? null, to: c.status },
    });
    if (i % 5 === 0) {
      auditEntry(db, {
        actor: adjusters[i % 2].name, role: 'ADJUSTER', entity: 'reserve', entityId: c.id,
        action: 'RESERVE_POSTED', at: iso(daysAgo(3 + i)), diff: { amount: c.reserve.amount },
      });
    }
  });
  auditEntry(db, { actor: cs.name, role: 'COMPLIANCE', entity: 'user', action: 'ROLE_GRANTED', diff: { role: 'DOCUMENT_REVIEWER', user: dr.name } });
  auditEntry(db, { actor: mgr.name, role: 'OPS_MANAGER', entity: 'config', action: 'SEGMENT_CONFIG_APPROVED', diff: { segment: 'commercial', slaHours: 480 } });
  auditEntry(db, { actor: 'Beacon Auto-Pilot', actorType: 'AGENT', role: null, entity: 'autopilot', action: 'AI_AUTOPILOT_SWEEP', diff: { automated: 6 } });

  // Auto-Pilot action history
  const stages = ['Intake', 'Documents', 'Routing', 'Adjuster pre-work', 'Payee shield'];
  db.claims.slice(0, 14).forEach((c, i) => {
    db.autopilotActions.push({
      id: randomUUID(), claimId: c.id, claimNumber: c.number,
      stage: stages[i % stages.length],
      action: i % 5 === 0
        ? 'Escalated: high-risk signal left for a person'
        : stages[i % stages.length] === 'Documents'
          ? 'Auto-accepted a clean, relevant document'
          : stages[i % stages.length] === 'Routing'
            ? 'Assigned the least-loaded adjuster'
            : 'Precomputed a reserve recommendation',
      actor: 'AGENT', at: iso(daysAgo(i % 6)),
    });
  });
  db.autopilot = {
    enabled: true, provider: 'beacon', maxLoss: 25000,
    lastRunAt: iso(daysAgo(0.2)), lastActor: com.name,
    sweepCount: 4,
  };

  // Integration data (headers only)
  db.integrations = {
    runs: [
      { id: randomUUID(), source: 'policy-admin', at: iso(daysAgo(0.4)), records: 18240, failures: 0, status: 'SUCCESS' },
      { id: randomUUID(), source: 'legacy-claims', at: iso(daysAgo(1.1)), records: 612, failures: 3, status: 'PARTIAL' },
      { id: randomUUID(), source: 'dms', at: iso(daysAgo(2)), records: 940, failures: 0, status: 'SUCCESS' },
    ],
    xref: db.claims.slice(0, 6).map((c, i) => ({
      claimNumber: c.number,
      legacyRef: `LC-${88000 + i}`,
      method: ['EXACT', 'RULE', 'MANUAL'][i % 3],
      confidence: [0.99, 0.82, 1][i % 3],
    })),
    precedence: [
      { fieldGroup: 'Policy', rule: 'SOURCE_WINS', source: 'policy-admin' },
      { fieldGroup: 'Claim status', rule: 'HUB_WINS', source: 'hub' },
      { fieldGroup: 'Payee', rule: 'MANUAL_REVIEW', source: 'hub' },
      { fieldGroup: 'Documents', rule: 'LATEST_WINS', source: 'dms' },
    ],
  };

  return db;
}

/** The owner account, created once and reused on every boot that needs it. */
async function superAdminUser() {
  const password = env.adminPassword || randomBytes(18).toString('base64url');
  if (!env.adminPassword) {
    console.warn(`[seed] SUPER_ADMIN "${env.adminUsername}" created with this one-time password: ${password}`);
    console.warn('[seed] Set ADMIN_INITIAL_PASSWORD to choose it yourself.');
  }
  return {
    id: randomUUID(),
    username: env.adminUsername.toLowerCase(),
    email: env.adminEmail.toLowerCase(),
    name: env.adminName,
    role: 'SUPER_ADMIN',
    title: 'Super Admin · all screens, roles and features',
    passwordHash: await hashPassword(password),
    active: true,
    city: null,
    phoneEnc: null,
    createdAt: iso(daysAgo(1)),
    lastLoginAt: null,
    mfa: false,
    authority: null,
    requestedRole: null,
    mustChangePassword: false,
  };
}

/** Adds the owner account to an existing dataset (idempotent). */
export async function ensureSuperAdmin(target) {
  const exists = target.users.some(
    (u) => (u.username && u.username.toLowerCase() === env.adminUsername.toLowerCase())
      || u.email.toLowerCase() === env.adminEmail.toLowerCase(),
  );
  if (exists) return false;
  target.users.push(await superAdminUser());
  return true;
}

export let db = null;
export let storageMode = 'memory';

export async function initStore() {
  if (!databaseEnabled()) {
    db = await seedStore();
    storageMode = 'memory';
    console.warn('[store] DATABASE_URL is not set — using the in-memory reference store (state resets on restart).');
    return db;
  }

  await ensureSchema();
  let changed = false;

  // Held while checking and seeding so two instances cannot seed at once.
  await withMigrationLock(async () => {
    const seeded = await getMeta('seed_version');
    if (!seeded) {
      console.log('[store] empty database — seeding the reference dataset');
      db = await seedStore();
      await saveState(db, { force: true });
      await setMeta('seed_version', SEED_VERSION);
    } else {
      db = await loadState();
      changed = await ensureSuperAdmin(db);
    }
  });

  if (!db.config) {
    db.config = (await seedStore()).config;
    changed = true;
  }
  const limits = db.config.authorityLimits ?? (db.config.authorityLimits = {});
  if (!limits.SUPER_ADMIN) {
    limits.SUPER_ADMIN = { personal: 1_000_000_000, commercial: 1_000_000_000 };
    changed = true;
  }
  if (changed) await saveState(db);

  storageMode = 'postgres';
  console.log(`[store] Neon PostgreSQL: ${db.claims.length} claims, ${db.users.length} accounts, ${db.auditLogs.length} audit rows`);
  return db;
}

export function getDb() {
  return db;
}
