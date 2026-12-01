import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight, Banknote, Check, ChevronRight, FilePlus2, FileText, Inbox, ShieldCheck, Sparkles, Upload,
} from 'lucide-react';
import { Api, ApiError, type ClaimDetail, type ClaimSummary, type Policy } from '../lib/api';
import { useSession } from '../lib/session';
import { withInlineErrors } from '../lib/report';
import { Badge, Card, Empty, Field, Modal, Notice, PageHeader, Progress, Spinner, StatCard, Toggle } from '../components/ui';
import { compactMoney, dateShort, money, relative, statusTone, titleCase } from '../lib/format';
import { readFileAsBase64 } from '../lib/files';

const PROGRESS: Record<string, number> = {
  SUBMITTED: 8, POLICY_VERIFICATION: 18, DOCUMENTS_REQUIRED: 32, DOCUMENT_REVIEW: 42,
  ADJUSTER_ASSIGNMENT: 50, INVESTIGATION: 62, RESERVE_APPROVAL: 70, COMPLIANCE_REVIEW: 78,
  SETTLEMENT_APPROVAL: 86, PAYMENT_PENDING: 92, PAYMENT_FAILED: 92, PAID: 100, CLOSED: 100,
  REJECTED: 100, ON_HOLD: 50,
};

const CONSENTS: { purpose: string; label: string; body: string }[] = [
  { purpose: 'claims_processing', label: 'Claims processing', body: 'Share your claim details with the claims team and, where needed, the adjuster.' },
  { purpose: 'fraud_prevention', label: 'Fraud prevention', body: 'Use claim and payee data for fraud screening. Required where the law obliges us.' },
  { purpose: 'marketing', label: 'Product updates', body: 'Occasional product news. You can withdraw this at any time; claims are unaffected.' },
];

export default function Portal() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [claims, setClaims] = useState<ClaimSummary[]>([]);
  const [details, setDetails] = useState<ClaimDetail[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [consents, setConsents] = useState<{ purpose: string; granted: boolean }[]>([]);
  const [loading, setLoading] = useState(true);
  const [wizard, setWizard] = useState(false);
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    policyId: '', claimType: 'Motor', lossDate: new Date().toISOString().slice(0, 10),
    location: '', amountClaimed: 0, description: '', declaration: false,
  });

  const load = useCallback(async () => {
    try {
      const [claimList, policyList, consentList] = await withInlineErrors(() =>
        Promise.all([Api.claims('?pageSize=50'), Api.policies(), Api.httpConsents()]),
      );
      setClaims(claimList.data);
      setPolicies(policyList.data);
      setConsents(consentList.consents);
      const own = await withInlineErrors(() => Promise.all(claimList.data.slice(0, 5).map((row) => Api.claim(row.id))));
      setDetails(own);
      if (policyList.data[0] && !form.policyId) {
        setForm((prev) => ({ ...prev, policyId: policyList.data[0].id, claimType: policyList.data[0].claimType }));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your portal');
    } finally {
      setLoading(false);
    }
  }, [form.policyId]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleConsent = async (purpose: string, granted: boolean) => {
    try {
      const res = await withInlineErrors(() => Api.httpSetConsent(purpose, granted));
      setConsents(res.consents);
      setNotice('Consent updated. Withdrawing marketing consent never affects a claim.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update consent');
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await withInlineErrors(() => Api.createClaim({
        policyId: form.policyId,
        claimType: form.claimType,
        lossDate: new Date(form.lossDate).toISOString(),
        location: form.location,
        description: form.description,
        amountClaimed: Number(form.amountClaimed),
        declarationAccepted: true,
      }));
      setWizard(false);
      navigate(`/claims/${res.claim.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit the claim');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner label="Opening your portal" />;

  const open = claims.filter((claim) => !['CLOSED', 'REJECTED'].includes(claim.status));
  const requests = details.flatMap((claim) => claim.artifacts.filter((a) => a.status === 'PENDING').map((artifact) => ({ claim, artifact })));
  const payments = details.flatMap((claim) => claim.payments.map((payment) => ({ claim, payment })));
  const nextAction = details.find((claim) => ['DOCUMENTS_REQUIRED', 'ON_HOLD'].includes(claim.status));
  const policy = policies.find((row) => row.id === form.policyId) ?? policies[0];

  return (
    <>
      <PageHeader
        eyebrow="Policyholder"
        title={`Hello, ${user?.name.split(' ')[0]}`}
        subtitle="Track your claim in plain language, upload what we ask for, and see payments without calling anyone."
        actions={
          <>
            <button type="button" className="btn-ghost" onClick={() => navigate('/claims')}>My claims</button>
            <button type="button" className="btn-primary" onClick={() => { setWizard(true); setStep(1); }}>
              <FilePlus2 size={15} /> File a claim
            </button>
          </>
        }
      />

      {notice && <Notice tone="green" onClose={() => setNotice(null)}>{notice}</Notice>}
      {error && <Notice tone="rose" onClose={() => setError(null)}>{error}</Notice>}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open claims" value={open.length} icon={Inbox} tone="violet" hint="in progress" />
        <StatCard label="Awaiting you" value={requests.length} icon={Upload} tone="amber" hint="documents to upload" />
        <StatCard label="Paid to you" value={compactMoney(payments.filter((row) => row.payment.status === 'PAID').reduce((sum, row) => sum + row.payment.amount, 0))} icon={Banknote} tone="green" hint="settled claims" />
        <StatCard label="Policies" value={policies.length} icon={FileText} tone="pink" hint="active covers" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="overflow-hidden lg:col-span-8">
          <div className="bg-[linear-gradient(135deg,#4b2378,#2a1a52_60%,#1b1740)] p-5 text-white">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10.5px] uppercase tracking-[0.18em] text-white/50">Your next step</p>
                <h2 className="mt-1 font-display text-xl font-semibold">
                  {nextAction ? `We need ${nextAction.artifacts.filter((a) => a.status === 'PENDING').length} document(s) on ${nextAction.number}` : open.length ? 'Your claims are moving' : 'Nothing needs you right now'}
                </h2>
                <p className="mt-1 max-w-md text-[12px] leading-relaxed text-white/60">
                  {nextAction
                    ? 'Upload the requested files and the claim moves to document review automatically.'
                    : 'We will notify you at each stage. Every claim shows a plain-language status, never internal fraud signals.'}
                </p>
              </div>
              <span className="grid size-10 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/20"><Sparkles size={18} /></span>
            </div>
          </div>
          <div className="p-5">
            <h3 className="section-title">Your claims</h3>
            <div className="mt-3 space-y-3">
              {claims.length === 0 && <Empty icon={FileText} title="No claims yet" hint="File your first claim with the button above." />}
              {claims.map((claim) => (
                <button
                  key={claim.id}
                  type="button"
                  onClick={() => navigate(`/claims/${claim.id}`)}
                  className="w-full rounded-xl border border-line p-3.5 text-left transition hover:border-brand/40"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-[13px] font-semibold">{claim.number} <Badge tone={statusTone(claim.status)}>{claim.statusLabel}</Badge></div>
                      <div className="mt-0.5 text-[11.5px] text-muted">{claim.claimType} · reported {dateShort(claim.reportedAt)} · {money(claim.amountClaimed)}</div>
                    </div>
                    <ChevronRight size={16} className="text-muted" />
                  </div>
                  <div className="mt-2.5">
                    <Progress value={PROGRESS[claim.status] ?? 10} tone={claim.status === 'REJECTED' ? 'rose' : claim.status === 'PAID' || claim.status === 'CLOSED' ? 'green' : 'violet'} />
                    <div className="mt-1 flex justify-between text-[10px] text-muted">
                      <span>Reported</span><span>Documents</span><span>Decision</span><span>Paid</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </Card>

        <div className="space-y-4 lg:col-span-4">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h3 className="section-title">Requests</h3>
              <Badge tone={requests.length ? 'amber' : 'green'}>{requests.length} open</Badge>
            </div>
            <div className="mt-3 space-y-2">
              {requests.length === 0 && <p className="text-[12px] text-muted">No outstanding requests. We never ask for documents by email.</p>}
              {requests.map(({ claim, artifact }) => (
                <label key={artifact.id} className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2.5 text-left hover:bg-brand-soft/50">
                  <span>
                    <span className="block text-[12px] font-semibold">{artifact.name}</span>
                    <span className="block text-[10.5px] text-muted">{claim.number} · due {dateShort(artifact.dueAt)}</span>
                  </span>
                  <span className="flex items-center gap-1 text-[10.5px] font-semibold text-brand"><Upload size={14} /> Upload</span>
                  <input
                    type="file"
                    className="hidden"
                    accept=".pdf,.docx,.jpg,.jpeg,.png,.webp"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      if (file.size > 10 * 1024 * 1024) {
                        setError('Documents must be 10 MB or smaller.');
                        return;
                      }
                      try {
                        const contentBase64 = await readFileAsBase64(file).catch(() => undefined);
                        await withInlineErrors(() =>
                          Api.uploadDocument(claim.id, {
                            name: file.name,
                            artifact: artifact.name,
                            sizeKb: Math.max(1, Math.round(file.size / 1024) || 320),
                            contentBase64,
                            mime: file.type || undefined,
                          }),
                        );
                        setNotice(`${file.name} uploaded. We will review it and tell you if anything else is needed.`);
                        await load();
                      } catch (err) {
                        setError(err instanceof ApiError ? err.message : 'Upload failed');
                      }
                    }}
                  />
                </label>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="section-title">Payments</h3>
            <div className="mt-3 space-y-2">
              {payments.length === 0 && <p className="text-[12px] text-muted">No payments yet.</p>}
              {payments.map(({ claim, payment }) => (
                <div key={payment.id} className="flex items-center justify-between rounded-xl bg-canvas px-3 py-2.5">
                  <div>
                    <div className="text-[12px] font-semibold">{money(payment.amount)}</div>
                    <div className="text-[10.5px] text-muted">{claim.number} · {payment.reference}</div>
                  </div>
                  <Badge tone={payment.status === 'PAID' ? 'green' : payment.status === 'FAILED' ? 'rose' : 'amber'}>{payment.status}</Badge>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-center gap-1.5"><ShieldCheck size={14} className="text-brand" /><h3 className="section-title">Your privacy choices</h3></div>
            <div className="mt-3 space-y-3">
              {CONSENTS.map((consent) => {
                const current = consents.find((row) => row.purpose === consent.purpose);
                return (
                  <div key={consent.purpose} className="rounded-xl border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold">{consent.label}</span>
                      <Toggle checked={Boolean(current?.granted)} onChange={(next) => void toggleConsent(consent.purpose, next)} label="" />
                    </div>
                    <p className="mt-1 text-[10.5px] leading-relaxed text-muted">{consent.body}</p>
                  </div>
                );
              })}
              <p className="text-[10px] text-muted">You can also request a copy, correction or erasure of your personal data from the claims team.</p>
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="section-title">Your policies</h3>
            <div className="mt-3 space-y-2">
              {policies.map((row) => (
                <div key={row.id} className="rounded-xl border border-line p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-semibold">{row.product}</span>
                    <Badge tone={row.status === 'ACTIVE' ? 'green' : 'slate'}>{titleCase(row.status)}</Badge>
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-muted">{row.number} · sum insured {money(row.sumInsured)}</div>
                  <div className="mt-2"><Progress value={Math.min(100, (row.used / row.sumInsured) * 100)} /></div>
                  <div className="mt-1 flex justify-between text-[10px] text-muted"><span>{money(row.used)} used</span><span>{money(Math.max(0, row.sumInsured - row.used))} available</span></div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={wizard}
        onClose={() => setWizard(false)}
        title="File a claim"
        description={`Step ${step} of 3 · saved as a draft until you submit`}
        wide
        footer={
          <>
            {step > 1 && <button type="button" className="btn-ghost" onClick={() => setStep(step - 1)}>Back</button>}
            {step < 3 ? (
              <button
                type="button"
                className="btn-primary"
                disabled={(step === 1 && !form.policyId) || (step === 2 && (form.location.length < 2 || form.amountClaimed <= 0 || form.description.length < 10))}
                onClick={() => setStep(step + 1)}
              >
                Continue <ArrowRight size={15} />
              </button>
            ) : (
              <button type="button" className="btn-primary" disabled={!form.declaration || busy} onClick={() => void submit()}>
                {busy ? 'Submitting…' : 'Submit claim'}
              </button>
            )}
          </>
        }
      >
        {step === 1 && (
          <div className="space-y-3">
            <Field label="Policy" hint="Only active policies you own are eligible">
              <select
                className="input"
                value={form.policyId}
                onChange={(event) => {
                  const selected = policies.find((row) => row.id === event.target.value);
                  setForm({ ...form, policyId: event.target.value, claimType: selected?.claimType ?? form.claimType });
                }}
              >
                {policies.map((row) => (
                  <option key={row.id} value={row.id}>{row.product} · {row.number}</option>
                ))}
              </select>
            </Field>
            <Field label="Loss type">
              <select className="input" value={form.claimType} onChange={(event) => setForm({ ...form, claimType: event.target.value })}>
                {['Motor', 'Property', 'Health', 'Travel', 'Liability'].map((type) => <option key={type}>{type}</option>)}
              </select>
            </Field>
            {policy && (
              <div className="rounded-xl bg-canvas p-3 text-[11.5px] text-muted">
                Coverage {policy.product} · {titleCase(policy.segment)} · sum insured {money(policy.sumInsured)} · {money(policy.used)} already used.
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Loss date">
              <input type="date" className="input" value={form.lossDate} max={new Date().toISOString().slice(0, 10)} onChange={(event) => setForm({ ...form, lossDate: event.target.value })} />
            </Field>
            <Field label="Estimated loss (₹)">
              <input type="number" min={1} className="input" value={form.amountClaimed || ''} onChange={(event) => setForm({ ...form, amountClaimed: Number(event.target.value) })} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Where did it happen?">
                <input className="input" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} placeholder="Area, city" />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="What happened?" hint="At least 10 characters. Plain facts are enough.">
                <textarea className="input min-h-[110px]" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
              </Field>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3">
            <div className="rounded-xl border border-line p-4">
              <div className="text-[11px] uppercase tracking-wide text-muted">Summary</div>
              <div className="mt-2 space-y-1 text-[12.5px]">
                <div className="flex justify-between"><span className="text-muted">Policy</span><span className="font-medium">{policy?.number}</span></div>
                <div className="flex justify-between"><span className="text-muted">Loss</span><span className="font-medium">{form.claimType} · {form.lossDate}</span></div>
                <div className="flex justify-between"><span className="text-muted">Location</span><span className="font-medium">{form.location}</span></div>
                <div className="flex justify-between"><span className="text-muted">Estimated loss</span><span className="font-medium">{money(form.amountClaimed)}</span></div>
              </div>
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted">{form.description}</p>
            </div>
            <label className="flex items-start gap-2.5 rounded-xl bg-brand-soft/60 p-3.5 text-[12px]">
              <input type="checkbox" checked={form.declaration} onChange={(event) => setForm({ ...form, declaration: event.target.checked })} className="mt-0.5 size-4 accent-[#5b3df5]" />
              <span>
                I declare the information is true and complete. I understand my data is used to assess this claim, prevent fraud and meet legal obligations, and that I can withdraw marketing consent at any time.
              </span>
            </label>
            <div className="flex items-center gap-1.5 text-[10.5px] text-muted"><Check size={12} className="text-emerald-500" /> Duplicate loss reports are detected automatically; you can confirm a separate claim if prompted.</div>
          </div>
        )}
      </Modal>
    </>
  );
}
