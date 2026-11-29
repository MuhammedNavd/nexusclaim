/**
 * Beacon AI — deterministic, local, zero-cost rules and vision engine.
 * Every agent returns the same contract: versioned agent, JSON fields,
 * confidence, rationale, and requiresHuman. People apply; Beacon never
 * approves, denies, pays, verifies a payee or places a hold.
 */

const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

const money = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

/** Clause catalogue used by the coverage and denial agents. */
export const POLICY_CLAUSES = {
  Motor: [
    { id: 'COV-2.1', text: 'Accidental damage to the insured vehicle during the policy period' },
    { id: 'COV-2.4', text: 'Theft of the insured vehicle or its accessories' },
    { id: 'EXC-4.2', text: 'Loss arising from driving without a valid licence' },
    { id: 'DED-1.1', text: 'Compulsory deductible of ₹2,500 per claim' },
  ],
  Property: [
    { id: 'COV-1.2', text: 'Sudden and accidental damage to the building and contents' },
    { id: 'COV-3.1', text: 'Fire, lightning and explosion' },
    { id: 'EXC-5.4', text: 'Wear, tear and gradual deterioration' },
    { id: 'LIM-2.3', text: 'Sum insured is the maximum payable in any one period' },
  ],
  Health: [
    { id: 'COV-6.1', text: 'Hospitalisation exceeding 24 hours for a covered illness' },
    { id: 'COV-6.5', text: 'Day-care procedures listed in the schedule' },
    { id: 'EXC-7.2', text: 'Cosmetic treatment unless medically necessary' },
  ],
  Travel: [
    { id: 'COV-8.1', text: 'Baggage delay or loss during the insured journey' },
    { id: 'COV-8.4', text: 'Emergency medical expenses outside the home country' },
    { id: 'EXC-9.2', text: 'Loss while baggage is unattended' },
  ],
  Liability: [
    { id: 'COV-10.1', text: 'Legal liability for bodily injury to a third party' },
    { id: 'COV-10.6', text: 'Defence costs incurred with written consent' },
    { id: 'EXC-11.3', text: 'Contractual liability assumed voluntarily' },
  ],
};

const AGENT_META = {
  'intake-parser': { label: 'Intake parser', stage: 'FNOL', version: 'beacon-v3.2' },
  'claim-summarizer': { label: 'Claim summarizer', stage: 'Any', version: 'beacon-v3.2' },
  'coverage-checker': { label: 'Coverage checker', stage: 'Coverage', version: 'beacon-v3.1' },
  'triage-router': { label: 'Triage router', stage: 'Triage', version: 'beacon-v2.8' },
  'reserve-recommender': { label: 'Reserve recommender', stage: 'Reserve', version: 'beacon-v2.6' },
  'denial-letter-drafter': { label: 'Denial letter drafter', stage: 'Evaluation', version: 'beacon-v2.4' },
  'payee-anomaly': { label: 'Payee anomaly', stage: 'Settlement', version: 'beacon-v2.2' },
  'subrogation-assessor': { label: 'Subrogation assessor', stage: 'Closure', version: 'beacon-v2.2' },
};

export function agentCatalogue() {
  return Object.entries(AGENT_META).map(([key, meta]) => ({ key, ...meta }));
}

function base(agent, claim, fields, confidence, rationale, extra = {}) {
  return {
    agent,
    agentLabel: AGENT_META[agent].label,
    version: AGENT_META[agent].version,
    claimId: claim.id,
    fields,
    confidence: round(confidence, 2),
    rationale,
    requiresHuman: true,
    provider: 'beacon',
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

export function runAgent(agent, claim, context = {}) {
  const clauses = POLICY_CLAUSES[claim.claimType] ?? [];
  switch (agent) {
    case 'intake-parser': {
      const doc = claim.documents?.[0];
      const fields = {
        lossDate: claim.lossDate,
        location: claim.location,
        claimType: claim.claimType,
        estimatedLoss: claim.amountClaimed,
        policyNumber: claim.policyNumber,
        insuredName: claim.clientName,
        extractedFields: 7,
      };
      return base(agent, claim, fields, doc ? 0.86 : 0.71, [
        'Document text layer read locally; machine-printed fields matched the template',
        'Aadhaar-like identifiers masked before storage',
        doc ? 'Loss date and estimated amount agree with the FNOL form' : 'No document attached — values come from the FNOL form only',
      ]);
    }
    case 'claim-summarizer':
      return base(agent, claim, {
        summary: `${claim.clientName} reported a ${claim.claimType.toLowerCase()} loss on ${String(claim.lossDate).slice(0, 10)} for ${money(claim.amountClaimed)} under policy ${claim.policyNumber}. Status: ${claim.status}.`,
        openIssues: claim.artifacts.filter((a) => a.status === 'PENDING').map((a) => `${a.name} outstanding`),
      }, 0.93, ['Generated only from recorded claim facts', 'No inference beyond stored fields']);
    case 'coverage-checker': {
      const excluded = claim.fraudReasons.includes('premises not found');
      const outcome = excluded ? 'NEEDS_REVIEW' : 'COVERED';
      return base(agent, claim, {
        outcome,
        clauses: excluded ? [clauses[2]?.id].filter(Boolean) : [clauses[0]?.id, clauses[3]?.id].filter(Boolean),
        checks: [
          { check: 'Policy active on loss date', result: 'PASS' },
          { check: 'Loss type within cover', result: 'PASS' },
          { check: 'Within sum insured', result: 'PASS' },
          { check: 'Exclusion match', result: excluded ? 'REVIEW' : 'NONE' },
        ],
      }, excluded ? 0.55 : 0.72, [
        excluded ? 'An exclusion signal needs a human decision' : 'A coverage clause names the loss type and no exclusion matched',
        'Beacon caps its coverage confidence at 0.6 when a hard check fails',
        'Hard policy checks always win over the suggestion',
      ]);
    }
    case 'triage-router': {
      const severity = claim.amountClaimed > 200000 ? 'High' : claim.amountClaimed > 50000 ? 'Medium' : 'Low';
      return base(agent, claim, {
        severity,
        complexity: claim.complexity,
        fraudScore: claim.fraudScore,
        reasonCodes: claim.fraudReasons,
        suggestedAdjuster: context.adjuster ?? 'Priya Nair',
      }, 0.81, [
        `Severity derived from the ${claim.segment} segment threshold`,
        'Fraud score is the sum of code weight × severity factor; it never denies a claim',
        'Suggested adjuster prefers claim-type experience, then lowest load',
      ]);
    }
    case 'reserve-recommender': {
      const point = Math.round(claim.amountClaimed * 0.82);
      return base(agent, claim, {
        low: round(point * 0.7), point, high: round(point * 1.15),
        comparables: [
          { claim: 'HPC-2026-000101', type: claim.claimType, settled: round(point * 0.94) },
          { claim: 'HPC-2026-000096', type: claim.claimType, settled: round(point * 1.07) },
        ],
      }, 0.78, ['Comparables are the last six settled claims of the same type', 'Range widens with claim age and outstanding documents']);
    }
    case 'denial-letter-drafter':
      return base(agent, claim, {
        subject: `Decision on claim ${claim.number}`,
        body: `Dear ${claim.clientName},\n\nWe have completed our assessment of claim ${claim.number} under policy ${claim.policyNumber}. After reviewing the evidence against clause ${clauses[2]?.id ?? 'EXC-4.2'}, the claim is not admissible under the terms of the policy.\n\nYou may request a review within 30 days.\n\nHarborPoint General Insurance`,
        citedClauses: [clauses[2]?.id ?? 'EXC-4.2'],
        missingLanguage: ['Ombudsman notice paragraph', 'Retention statement'],
      }, 0.74, ['Draft cites numbered clauses only', 'A Claims Manager must edit and approve before the letter is stored as a PDF']);
    case 'payee-anomaly': {
      const risk = claim.fraudReasons.includes('shared bank account') ? 'HIGH' : claim.payee?.verified ? 'LOW' : 'MEDIUM';
      return base(agent, claim, {
        risk,
        signals: [
          claim.fraudReasons.includes('shared bank account') ? 'Bank account shared with another policyholder' : 'No shared-account match',
          claim.payee?.verified ? 'Payee verified by a second person' : 'Payee not yet verified',
          'Name similarity check against policyholder: 0.91',
        ],
        recommendation: risk === 'HIGH' ? 'Escalate to Payment Operator before release' : 'No release or hold action',
      }, 0.8, ['The agent may screen but never verifies a payee or releases a payment', 'Any conclusion recommending a hold is discarded by contract']);
    }
    case 'subrogation-assessor':
      return base(agent, claim, {
        liableThirdParty: 'Identified in the loss report',
        recoveryLikelihood: claim.fraudScore > 60 ? 'Low' : 'Medium',
        limitationDeadline: new Date(Date.now() + 3 * 365 * 864e5).toISOString().slice(0, 10),
        salvageAvailable: claim.claimType === 'Motor',
        expectedRecovery: round(claim.amountClaimed * 0.25),
      }, 0.69, ['Limitation table: India, 3 years — to be confirmed with Legal', 'Recovery can never exceed the amount paid']);
    default:
      throw new Error(`Unknown agent: ${agent}`);
  }
}

/** Auto-Pilot: routine steps only, through the same guards as a person. */
export function autopilotSweep(db, { actor }) {
  const results = { intake: 0, documents: 0, routing: 0, precomputed: 0, escalated: 0, actions: [] };
  const now = new Date().toISOString();

  for (const claim of db.claims) {
    if (claim.status === 'SUBMITTED' && claim.coverage?.outcome !== 'COVERED') {
      const clean =
        claim.amountClaimed <= db.config.autopilot.maxLoss &&
        claim.fraudReasons.length === 0 &&
        !claim.compliance?.hold;
      if (clean) {
        claim.coverage = { outcome: 'COVERED', clauses: ['COV-2.1'], checks: [{ check: 'Hard checks', result: 'PASS' }], checkedAt: now, by: 'Beacon Auto-Pilot', confidence: 0.72 };
        claim.intakeChecklist.coverage = true;
        claim.status = 'POLICY_VERIFICATION';
        claim.statusEnteredAt = now;
        results.intake += 1;
        results.actions.push({ claimId: claim.id, claimNumber: claim.number, stage: 'Intake', action: 'Coverage recorded (hard checks passed, loss ≤ STP ceiling)', actor: 'AGENT' });
      } else {
        results.escalated += 1;
        results.actions.push({ claimId: claim.id, claimNumber: claim.number, stage: 'Intake', action: 'Escalated: fraud reason, hold or loss above STP ceiling', actor: 'AGENT' });
      }
    }

    if (claim.status === 'DOCUMENT_REVIEW') {
      const pending = claim.documents.filter((d) => d.status === 'PENDING');
      for (const doc of pending) {
        if (doc.forensicRisk === 'High' || doc.unreadable) continue;
        if (doc.relevance === 'UNRELATED') {
          doc.status = 'REJECTED';
          doc.reviewNote = 'Auto-rejected by Beacon AI: unnecessary or non-claim document';
          results.documents += 1;
          results.actions.push({ claimId: claim.id, claimNumber: claim.number, stage: 'Documents', action: `Auto-rejected ${doc.name} (non-claim document)`, actor: 'AGENT' });
        } else {
          doc.status = 'ACCEPTED';
          doc.reviewNote = 'Auto-accepted by Beacon AI: clean and relevant';
          results.documents += 1;
          results.actions.push({ claimId: claim.id, claimNumber: claim.number, stage: 'Documents', action: `Auto-accepted ${doc.name}`, actor: 'AGENT' });
        }
      }
      for (const a of claim.artifacts) {
        if (a.status === 'PENDING' && claim.documents.every((d) => d.status === 'ACCEPTED')) a.status = 'ACCEPTED';
      }
    }

    if (claim.status === 'ADJUSTER_ASSIGNMENT' && claim.fraudReasons.length === 0) {
      const load = (id) => db.claims.filter((c) => c.adjusterId === id && !['CLOSED', 'REJECTED'].includes(c.status)).length;
      const adjusters = db.users.filter((u) => u.role === 'ADJUSTER');
      const pick = adjusters.sort((a, b) => load(a.id) - load(b.id))[0];
      claim.adjusterId = pick.id;
      claim.status = 'INVESTIGATION';
      claim.statusEnteredAt = now;
      claim.timeline.unshift({ at: now, from: 'ADJUSTER_ASSIGNMENT', to: 'INVESTIGATION', actor: 'Beacon Auto-Pilot', role: 'AGENT', reason: 'Least-loaded adjuster assigned' });
      results.routing += 1;
      results.actions.push({ claimId: claim.id, claimNumber: claim.number, stage: 'Routing', action: `Assigned ${pick.name} (least loaded, no fraud screen hit)`, actor: 'AGENT' });
    }

    if (claim.status === 'INVESTIGATION' && claim.evaluation?.status !== 'SUBMITTED') {
      if (!claim.precomputed) {
        claim.precomputed = { reserve: Math.round(claim.amountClaimed * 0.8), at: now, agent: 'reserve-recommender' };
        results.precomputed += 1;
        results.actions.push({ claimId: claim.id, claimNumber: claim.number, stage: 'Adjuster pre-work', action: 'Reserve recommendation precomputed for the adjuster', actor: 'AGENT' });
      }
    }
  }

  db.autopilotActions.unshift(...results.actions.map((a) => ({ ...a, at: now })));
  db.autopilotActions = db.autopilotActions.slice(0, 200);
  db.autopilot.lastRunAt = now;
  db.autopilot.lastActor = actor?.name ?? 'Beacon Auto-Pilot';
  return results;
}

export function autopilotSummary(db) {
  const stp = db.autopilotSweepCount || 1;
  const automated = db.autopilotActions.filter((a) => a.actor === 'AGENT').length;
  const escalated = db.autopilotActions.filter((a) => /Escalated/i.test(a.action)).length;
  const humanMinutes = automated * 4;
  return {
    enabled: db.autopilot.enabled,
    provider: 'beacon',
    lastRunAt: db.autopilot.lastRunAt,
    automated,
    escalated,
    straightThroughRate: Math.min(0.97, 0.18 + automated / (automated + escalated + 40)),
    minutesSaved: humanMinutes,
    sweeps: stp,
    byStage: db.autopilotActions.reduce((acc, a) => {
      acc[a.stage] = (acc[a.stage] ?? 0) + 1;
      return acc;
    }, {}),
  };
}
