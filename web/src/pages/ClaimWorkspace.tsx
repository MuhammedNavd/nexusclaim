import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, ArrowRight, Banknote, Bot, Check, CheckCircle2, ChevronRight, CircleDashed,
  ClipboardCheck, Eye, FileText, Gavel, History, Lock, MessageSquare, ScanText, ShieldAlert, ShieldCheck, Sparkles, Users, X,
} from 'lucide-react';
import {
  Api, ApiError, type AiRun, type ClaimDetail, type DocumentRow, type NextStep, type User,
} from '../lib/api';
import { useSession } from '../lib/session';
import { withInlineErrors } from '../lib/report';
import { Avatar, Badge, Card, Empty, Field, KeyValue, Modal, Notice, Progress, Spinner, Tabs } from '../components/ui';
import { dateShort, dateTime, money, relative, slaLabel, statusTone, titleCase } from '../lib/format';
import { readFileAsBase64 } from '../lib/files';

type DialogKind = 'transition' | 'reject-doc' | 'evaluate' | 'reserve' | 'compliance-hold' | 'assign' | null;

export default function ClaimWorkspace() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, can } = useSession();
  const [claim, setClaim] = useState<ClaimDetail | null>(null);
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'green' | 'rose' | 'violet'; message: string } | null>(null);

  const [dialog, setDialog] = useState<DialogKind>(null);
  const [pendingStep, setPendingStep] = useState<NextStep | null>(null);
  const [reason, setReason] = useState('');
  const [rejectDoc, setRejectDoc] = useState<DocumentRow | null>(null);
  const [note, setNote] = useState('');
  const [adjusters, setAdjusters] = useState<(User & { load: number })[]>([]);
  const [assignTo, setAssignTo] = useState('');
  const [evaluation, setEvaluation] = useState({ lossValue: 0, liabilityPercent: 90, recommendedSettlement: 0, reserve: 0, findings: '' });
  const [reserveForm, setReserveForm] = useState<{ decision: 'APPROVE' | 'RETURN' | 'MODIFY'; amount: number }>({ decision: 'APPROVE', amount: 0 });
  const [uploadArtifact, setUploadArtifact] = useState('');
  const [viewDoc, setViewDoc] = useState<DocumentRow | null>(null);
  const [docFile, setDocFile] = useState<{ url: string; type: string } | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  const openDocument = async (doc: DocumentRow) => {
    setViewDoc(doc);
    setDocBusy(true);
    setDocError(null);
    setDocFile((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
    try {
      setDocFile(await withInlineErrors(() => Api.documentFile(doc.id)));
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : 'Could not open this document');
    } finally {
      setDocBusy(false);
    }
  };

  const closeDocument = () => {
    setDocFile((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
    setViewDoc(null);
    setDocError(null);
  };

  const upload = async (file: File | null, artifactName?: string) => {
    if (!file || !claim) return;
    const target = artifactName ?? uploadArtifact ?? claim.artifacts[0]?.name;
    if (!target) return;
    if (file.size > 10 * 1024 * 1024) {
      setToast({ tone: 'rose', message: 'Documents must be 10 MB or smaller.' });
      return;
    }
    const contentBase64 = await readFileAsBase64(file).catch(() => undefined);
    await run(
      'upload',
      () => Api.uploadDocument(claim.id, {
        name: file.name,
        artifact: target,
        sizeKb: Math.max(1, Math.round(file.size / 1024) || 320),
        contentBase64,
        mime: file.type || undefined,
      }).then((r) => r.claim),
      `${file.name} uploaded — OCR and forensic checks recorded.`,
    );
  };

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const data = await withInlineErrors(() => Api.claim(id));
      setClaim(data);
      setError(null);
      setEvaluation({
        lossValue: data.evaluation.lossValue ?? data.amountClaimed,
        liabilityPercent: data.evaluation.liabilityPercent ?? 90,
        recommendedSettlement: data.evaluation.recommendedSettlement ?? Math.round(data.amountClaimed * 0.9),
        reserve: data.reserve.amount || Math.round(data.amountClaimed * 0.8),
        findings: data.evaluation.findings ?? '',
      });
      setReserveForm({ decision: 'APPROVE', amount: data.reserve.amount });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the claim');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!can('claim:assign')) return;
    Api.assignees().then((res) => setAdjusters(res.assignees)).catch(() => setAdjusters([]));
  }, [can]);

  const run = async (label: string, action: () => Promise<ClaimDetail | void>, success: string) => {
    setBusy(label);
    setToast(null);
    try {
      const result = await withInlineErrors(action);
      if (result) setClaim(result);
      else await load();
      setToast({ tone: 'green', message: success });
      setDialog(null);
      setReason('');
      setRejectDoc(null);
    } catch (err) {
      setToast({ tone: 'rose', message: err instanceof ApiError ? err.message : 'That action was rejected' });
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <Spinner label="Opening claim workspace" />;
  if (!claim) return <Notice tone="rose">{error ?? 'Claim not found'}</Notice>;

  const primary = claim.nextSteps.find((step) => step.allowed && step.to !== 'ON_HOLD' && step.label !== 'Resume claim');
  // Clients receive a minimised payload without AI runs; the workspace must still render.
  const aiRuns = claim.aiRuns ?? [];
  const isClient = user?.role === 'CLIENT';
  const workspaceTabs = [
    { key: 'overview', label: 'Overview' },
    { key: 'documents', label: 'Documents', count: claim.documents.filter((doc) => doc.status === 'PENDING').length },
    ...(isClient
      ? []
      : [
          { key: 'evaluation', label: 'Evaluation & reserve' },
          { key: 'money', label: 'Approvals & payment' },
          { key: 'automation', label: 'Automation', count: aiRuns.filter((row) => row.humanDecision === 'PENDING').length },
          { key: 'activity', label: 'Activity' },
        ]),
  ];

  const openStep = (step: NextStep) => {
    setPendingStep(step);
    if (step.requiresReason) {
      setReason('');
      setDialog('transition');
      return;
    }
    if (claim.status === 'PAID' && step.to === 'CLOSED' && can('closure:decide')) {
      void run('transition', () => Api.closeClaim(claim.id).then((r) => r.claim), 'Claim closed and reserves released.');
      return;
    }
    void run('transition', () => Api.transition(claim.id, step.to ?? claim.status, undefined).then((r) => r.claim), `${step.label} completed.`);
  };

  const renderStepButton = (step: NextStep) => (
    <button
      key={`${step.to}-${step.label}`}
      type="button"
      disabled={!step.allowed || busy !== null}
      onClick={() => openStep(step)}
      className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
        step.allowed ? 'border-line bg-white hover:border-brand/50 hover:bg-brand-soft/40' : 'cursor-not-allowed border-dashed border-line bg-canvas/60'
      }`}
    >
      <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-md ${step.allowed ? 'bg-brand-soft text-brand' : 'bg-slate-100 text-slate-400'}`}>
        {step.allowed ? <ArrowRight size={12} /> : <Lock size={11} />}
      </span>
      <span className="min-w-0">
        <span className={`block text-[12.5px] font-semibold ${step.allowed ? 'text-ink' : 'text-muted'}`}>{step.label}</span>
        {!step.allowed && step.reason && <span className="mt-0.5 block text-[10.5px] leading-snug text-muted">{step.reason}</span>}
        {step.allowed && step.requiresReason && <span className="mt-0.5 block text-[10.5px] text-muted">A reason is recorded in the audit trail</span>}
      </span>
    </button>
  );

  return (
    <>
      <button type="button" onClick={() => navigate(-1)} className="mb-4 inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted hover:text-ink">
        <ArrowLeft size={14} /> Back
      </button>

      {toast && <Notice tone={toast.tone} onClose={() => setToast(null)}>{toast.message}</Notice>}

      <div className="card mb-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-[24px] font-semibold tracking-tight">{claim.number}</h1>
              <Badge tone={statusTone(claim.status)}>{claim.statusLabel}</Badge>
              {claim.compliance.hold && <Badge tone="rose"><ShieldAlert size={11} /> Compliance hold</Badge>}
              {typeof claim.fraudScore === 'number' && claim.fraudScore >= 30 && (
                <Badge tone={claim.fraudScore >= 60 ? 'rose' : 'amber'}>Fraud {claim.fraudScore}</Badge>
              )}
            </div>
            <p className="mt-1 text-sm text-muted">
              {claim.clientName} · {claim.claimType} · {titleCase(claim.segment)} · policy <span className="whitespace-nowrap">{claim.policyNumber}</span>
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12px] text-muted">
              <span>Loss {dateShort(claim.lossDate)}</span>
              <span>Claimed <strong className="text-ink">{money(claim.amountClaimed)}</strong></span>
              {!isClient && <span>Reserve <strong className="text-ink">{money(claim.reserve.amount)}</strong></span>}
              <span className={claim.sla.breached ? 'font-semibold text-rose-600' : ''}>SLA {slaLabel(claim.sla.remainingHours)}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {primary && (
              <button type="button" className="btn-primary" disabled={busy !== null} onClick={() => openStep(primary)}>
                {busy ? 'Working…' : primary.label} <ArrowRight size={15} />
              </button>
            )}
            {claim.status === 'PAID' && can('closure:decide') && (
              <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => void run('close', () => Api.closeClaim(claim.id).then((r) => r.claim), 'Claim closed and reserves released.')}>
                <CheckCircle2 size={15} /> Close claim
              </button>
            )}
          </div>
        </div>

        {/* Narrow screens get the current stage only; the full stepper does not fit 9 labels. */}
        <div className="mt-5 sm:hidden">
          <div className="flex items-center justify-between text-[10.5px] font-semibold text-brand">
            <span>Stage {claim.stageProgress.index + 1} of {claim.stageProgress.stages.length}</span>
            <span className="truncate pl-3">{claim.stageProgress.stages[claim.stageProgress.index]}</span>
          </div>
          <div className="mt-1.5">
            <Progress value={((claim.stageProgress.index + 1) / claim.stageProgress.stages.length) * 100} />
          </div>
        </div>

        <div className="mt-5 hidden -mx-1 overflow-x-auto px-1 sm:block">
          <div className="flex min-w-[720px] items-center gap-1">
            {claim.stageProgress.stages.map((stage, index) => {
              const done = index < claim.stageProgress.index;
              const active = index === claim.stageProgress.index;
              return (
                <div key={stage} className="flex flex-1 items-center gap-1">
                  <div className="min-w-0">
                    <div className={`flex items-center gap-1.5 text-[10.5px] font-semibold ${active ? 'text-brand' : done ? 'text-ink' : 'text-muted/70'}`}>
                      {done ? <Check size={11} /> : active ? <span className="size-2 rounded-full bg-brand" /> : <CircleDashed size={11} />}
                      <span className="truncate">{stage}</span>
                    </div>
                    <div className={`mt-1 h-1 rounded-full ${done ? 'bg-brand' : active ? 'bg-orchid' : 'bg-line'}`} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-4 ${isClient ? '' : 'lg:grid-cols-[1fr_320px]'}`}>
        <div className="min-w-0">
          <Card className="overflow-hidden">
            <div className="border-b border-line px-4 pt-3">
              <Tabs items={workspaceTabs} value={tab} onChange={setTab} />
            </div>

            <div className="p-4 sm:p-5">
              {tab === 'overview' && (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-line p-4">
                      <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">Loss & policy</h3>
                      <KeyValue
                        rows={[
                          { label: 'Loss type', value: claim.claimType },
                          { label: 'Loss date', value: dateTime(claim.lossDate) },
                          { label: 'Location', value: claim.location },
                          { label: 'Reported', value: dateTime(claim.reportedAt) },
                          { label: 'Policy', value: claim.policyNumber },
                          { label: 'Policy segment', value: titleCase(claim.segment) },
                        ]}
                      />
                    </div>
                    <div className="rounded-xl border border-line p-4">
                      <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">Coverage</h3>
                      <div className="flex items-center justify-between">
                        <Badge tone={claim.coverage.outcome === 'COVERED' ? 'green' : claim.coverage.outcome === 'NOT_COVERED' ? 'rose' : 'amber'}>
                          {titleCase(claim.coverage.outcome)}
                        </Badge>
                        {can('coverage:verify') && (
                          <button
                            type="button"
                            className="text-[11px] font-semibold text-brand"
                            disabled={busy !== null}
                            onClick={() => void run('coverage', () => Api.coverageCheck(claim.id).then((r) => r.claim), 'Beacon coverage suggestion recorded — review it in Automation.')}
                          >
                            Run coverage check
                          </button>
                        )}
                      </div>
                      <div className="mt-3 space-y-1.5">
                        {claim.coverage.clauses.map((clause) => (
                          <div key={clause} className="flex items-center gap-2 text-[12px] text-muted"><FileText size={12} /> Clause {clause}</div>
                        ))}
                        {claim.coverage.clauses.length === 0 && <p className="text-[12px] text-muted">No clauses recorded yet.</p>}
                      </div>
                      <div className="mt-3 border-t border-line pt-2.5">
                        <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Intake checklist</h4>
                        {Object.entries(claim.intakeChecklist).map(([key, value]) => (
                          <div key={key} className="flex items-center justify-between py-0.5 text-[12px]">
                            <span className="text-muted">{titleCase(key)}</span>
                            {value ? <Check size={13} className="text-emerald-500" /> : <X size={13} className="text-slate-300" />}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {claim.description && (
                    <div className="rounded-xl bg-canvas p-4">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Reported description</h3>
                      <p className="mt-1 text-[13px] leading-relaxed text-ink/80">{claim.description}</p>
                    </div>
                  )}

                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Required artifacts</h3>
                      <span className="text-[11px] text-muted">{claim.artifacts.filter((a) => a.status === 'ACCEPTED' || a.status === 'WAIVED').length}/{claim.artifacts.length} cleared</span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {claim.artifacts.map((artifact) => (
                        <div key={artifact.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2.5">
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px] font-medium">{artifact.name}</div>
                            <div className="text-[10.5px] text-muted">Due {dateShort(artifact.dueAt)}</div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge tone={artifact.status === 'ACCEPTED' ? 'green' : artifact.status === 'WAIVED' ? 'violet' : 'amber'}>{titleCase(artifact.status)}</Badge>
                            {artifact.status === 'PENDING' && can('document:exception') && (
                              <button
                                type="button"
                                className="rounded-lg border border-line px-1.5 py-1 text-[10px] font-semibold text-muted hover:text-ink"
                                disabled={busy !== null}
                                onClick={() => void run('waive', () => Api.waiveArtifact(claim.id, artifact.id).then((r) => r.claim), `${artifact.name} waived by manager exception.`)}
                              >
                                Waive
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">Timeline</h3>
                    <div className="space-y-2.5">
                      {claim.timeline.slice(0, 5).map((entry, index) => (
                        <div key={`${entry.at}-${index}`} className="flex gap-3">
                          <div className="mt-1 flex flex-col items-center">
                            <span className={`size-2 rounded-full ${index === 0 ? 'bg-brand' : 'bg-line'}`} />
                            {index < 4 && <span className="mt-1 h-full w-px bg-line" />}
                          </div>
                          <div className="min-w-0 pb-1">
                            <div className="text-[12.5px] font-medium">
                              {entry.to ? titleCase(entry.to) : 'Created'} <span className="font-normal text-muted">by {entry.actor}</span>
                            </div>
                            <div className="text-[10.5px] text-muted">{dateTime(entry.at)}{entry.reason ? ` · ${entry.reason}` : ''}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'documents' && (
                <div className="space-y-4">
                  {claim.documents.some((doc) => doc.verification?.status === 'FRAUD') && (
                    <Notice tone="rose">
                      <strong>{claim.documents.filter((doc) => doc.verification?.status === 'FRAUD').length} document(s) failed forensic checks.</strong>{' '}
                      They carry a warning icon. Escalate to Compliance before accepting or settling.
                    </Notice>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] text-muted">PDF, DOCX, JPEG, PNG and WebP · content sniffed, stored write-once, reviewed by a second person.</p>
                    <Badge tone="violet">{claim.documents.filter((doc) => doc.status === 'ACCEPTED').length} accepted</Badge>
                  </div>
                  {can('document:upload') && (
                    <div className="flex flex-wrap items-end gap-2 rounded-xl bg-canvas p-3">
                      <div className="min-w-[180px] flex-1">
                        <span className="label">Artifact</span>
                        <select className="input text-[12px]" value={uploadArtifact} onChange={(event) => setUploadArtifact(event.target.value)}>
                          <option value="">Choose required artifact…</option>
                          {claim.artifacts.map((artifact) => (
                            <option key={artifact.id} value={artifact.name}>
                              {artifact.name}
                              {artifact.status === 'ACCEPTED' ? ' — accepted, add a newer copy' : artifact.status === 'WAIVED' ? ' — waived' : ''}
                            </option>
                          ))}
                          {claim.artifacts.length === 0 && <option value="Additional document">Additional document</option>}
                        </select>
                      </div>
                      <label className="btn-primary btn-xs cursor-pointer">
                        <FileText size={13} /> Upload file
                        <input
                          type="file"
                          className="hidden"
                          accept=".pdf,.docx,.jpg,.jpeg,.png,.webp"
                          disabled={busy !== null || !uploadArtifact}
                          onChange={(event) => void upload(event.target.files?.[0] ?? null)}
                        />
                      </label>
                      <span className="basis-full text-[10px] text-muted">PDF/DOCX/JPEG/PNG/WebP · max 10 MB · content sniffed and stored write-once in production</span>
                    </div>
                  )}
                  {claim.documents.length === 0 && <Empty icon={FileText} title="No documents yet" hint="The client uploads from the portal; OCR and forensics run right after upload." />}
                  <div className="space-y-2">
                    {claim.documents.map((doc) => (
                      <div key={doc.id} className="rounded-xl border border-line p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {doc.verification?.status === 'FRAUD'
                                ? <AlertTriangle size={15} className="shrink-0 text-rose-600" aria-label="Fraud warning" />
                                : doc.verification?.status === 'SUSPICIOUS'
                                  ? <AlertTriangle size={15} className="shrink-0 text-amber-500" aria-label="Needs manual review" />
                                  : <FileText size={15} className="shrink-0 text-brand" />}
                              <span className="truncate text-[13px] font-semibold">{doc.name}</span>
                              <Badge tone={doc.status === 'ACCEPTED' ? 'green' : doc.status === 'REJECTED' ? 'rose' : 'amber'}>{titleCase(doc.status)}</Badge>
                              {doc.verification && doc.verification.status !== 'VERIFIED' && (
                                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${doc.verification.status === 'FRAUD' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
                                  {doc.verification.status === 'FRAUD' ? 'Fraud signal' : 'Needs review'}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                              {doc.artifact && <span>{doc.artifact}</span>}
                              {typeof doc.sizeKb === 'number' && <span>{doc.sizeKb} KB</span>}
                              {doc.uploadedBy && <span>Uploaded by {doc.uploadedBy}</span>}
                              {typeof doc.ocrConfidence === 'number' && <span>OCR {Math.round(doc.ocrConfidence * 100)}%</span>}
                              {doc.forensicRisk && doc.forensicRisk !== 'Low' && <span className="text-rose-600">Forensics {doc.forensicRisk}</span>}
                              {doc.relevance === 'UNRELATED' && <span className="text-amber-600">Non-claim document</span>}
                              {!doc.artifact && <span>Content restricted to your role</span>}
                            </div>
                            {doc.reviewNote && <p className="mt-1.5 text-[11.5px] text-muted">{doc.reviewNote}</p>}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              onClick={() => void openDocument(doc)}
                            >
                              <Eye size={12} /> View
                            </button>
                            {doc.status === 'PENDING' && can('document:review') && (
                              <>
                                <button
                                  type="button"
                                  className="btn-ghost btn-xs"
                                  disabled={busy !== null}
                                  onClick={() => void run(`doc-${doc.id}`, () => Api.reviewDocument(doc.id, 'ACCEPT').then((r) => r.claim), `${doc.name} accepted.`)}
                                >
                                  <Check size={12} /> Accept
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost btn-xs text-rose-600"
                                  onClick={() => { setRejectDoc(doc); setReason(''); setDialog('reject-doc'); }}
                                >
                                  <X size={12} /> Reject
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'evaluation' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-line p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Evaluation</h3>
                      <Badge tone={claim.evaluation.status === 'SUBMITTED' ? 'green' : 'slate'}>{titleCase(claim.evaluation.status)} v{claim.evaluation.version}</Badge>
                    </div>
                    {claim.evaluation.status === 'SUBMITTED' ? (
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        <KeyValue
                          rows={[
                            { label: 'Loss value', value: money(claim.evaluation.lossValue ?? 0) },
                            { label: 'Liability', value: `${claim.evaluation.liabilityPercent ?? 0}%` },
                            { label: 'Recommended settlement', value: money(claim.evaluation.recommendedSettlement ?? 0) },
                            { label: 'Prepared by', value: claim.evaluation.preparedBy ?? '—' },
                          ]}
                        />
                        <div>
                          <div className="text-[11px] uppercase tracking-wide text-muted">Findings</div>
                          <p className="mt-1 text-[12.5px] leading-relaxed text-ink/80">{claim.evaluation.findings}</p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {Object.entries(claim.evaluation.checklist ?? {}).map(([key, value]) => (
                              <Badge key={key} tone={value ? 'green' : 'slate'}>{titleCase(key)}</Badge>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-[12.5px] text-muted">Investigation is open. The assigned adjuster submits the valuation and reserve.</p>
                        {can('evaluation:write') && (
                          <button type="button" className="btn-primary btn-xs" onClick={() => setDialog('evaluate')}>
                            <ClipboardCheck size={13} /> Submit evaluation
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-line p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Reserve ledger</h3>
                      <Badge tone={claim.reserve.status === 'APPROVED' ? 'green' : claim.reserve.status === 'PENDING_APPROVAL' ? 'amber' : 'slate'}>{titleCase(claim.reserve.status)}</Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                      <div>
                        <div className="font-display text-2xl font-semibold">{money(claim.reserve.amount)}</div>
                        <div className="text-[11px] text-muted">
                          Adjuster authority {money(claim.authorityLimit ?? 0)} · requested by {claim.reserve.requestedBy ?? '—'}
                        </div>
                      </div>
                      {can('evaluation:review') && claim.reserve.status === 'PENDING_APPROVAL' && (
                        <div className="flex gap-1.5">
                          <button type="button" className="btn-primary btn-xs" onClick={() => { setReserveForm({ decision: 'APPROVE', amount: claim.reserve.amount }); setDialog('reserve'); }}>
                            Review reserve
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="mt-3 space-y-1.5 border-t border-line pt-2.5">
                      {claim.reserve.history.length === 0 && <p className="text-[11.5px] text-muted">No ledger entries yet. Amounts never change after insert; closure releases to zero.</p>}
                      {claim.reserve.history.map((entry, index) => (
                        <div key={`${entry.at}-${index}`} className="flex items-center justify-between text-[11.5px]">
                          <span className="text-muted">{titleCase(entry.type)} · {entry.by}</span>
                          <span className="font-medium">{money(entry.amount)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'money' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-line p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Settlement approvals</h3>
                      <Badge tone={claim.approvals.length ? 'green' : 'amber'}>{claim.approvals.length ? 'Approved' : 'Pending'}</Badge>
                    </div>
                    <div className="mt-2 text-[12.5px] text-muted">
                      Recommended settlement <strong className="text-ink">{money(claim.evaluation.recommendedSettlement ?? 0)}</strong> · prepared by {claim.evaluation.preparedBy ?? '—'}
                    </div>
                    {claim.approvals.map((approval) => (
                      <div key={approval.approvedAt} className="mt-2 flex items-center justify-between rounded-lg bg-canvas px-3 py-2 text-[11.5px]">
                        <span className="text-muted">{approval.approvedBy} approved within authority</span>
                        <span className="font-semibold">{money(approval.amount)}</span>
                      </div>
                    ))}
                    {can('settlement:approve') && claim.approvals.length === 0 && claim.evaluation.status === 'SUBMITTED' && (
                      <button
                        type="button"
                        className="btn-primary btn-xs mt-3"
                        disabled={busy !== null}
                        onClick={() => void run('approve', () => Api.approveSettlement(claim.id).then((r) => r.claim), 'Settlement approved within your authority.')}
                      >
                        <Gavel size={13} /> Approve settlement
                      </button>
                    )}
                    <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
                      The preparer cannot approve; the approver cannot issue the payment. Both rules are enforced by the API and by database triggers.
                    </p>
                  </div>

                  <div className={`rounded-xl border p-4 ${claim.compliance.hold ? 'border-rose-200 bg-rose-50/50' : 'border-line'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Compliance review</h3>
                      <Badge tone={claim.compliance.hold ? 'rose' : claim.compliance.cleared ? 'green' : 'amber'}>
                        {claim.compliance.hold ? 'On hold' : claim.compliance.cleared ? 'Cleared' : 'Pending'}
                      </Badge>
                    </div>
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
                      {claim.compliance.holdReason ?? (claim.compliance.cleared ? `Cleared by ${claim.compliance.reviewedBy ?? 'Compliance'}` : 'Compliance must clear the claim before settlement can be released.')}
                    </p>
                    {can('compliance:review') && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {!claim.compliance.cleared && !claim.compliance.hold && (
                          <button
                            type="button"
                            className="btn-primary btn-xs"
                            disabled={busy !== null}
                            onClick={() => void run('compliance', () => Api.complianceDecision(claim.id, 'CLEAR').then((r) => r.claim), 'Compliance cleared. Settlement can proceed.')}
                          >
                            <CheckCircle2 size={12} /> Clear claim
                          </button>
                        )}
                        {claim.compliance.hold ? (
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            disabled={busy !== null}
                            onClick={() => void run('compliance', () => Api.complianceDecision(claim.id, 'RELEASE').then((r) => r.claim), 'Hold released; the claim resumed to its held status.')}
                          >
                            Release hold
                          </button>
                        ) : (
                          <button type="button" className="btn-ghost btn-xs" onClick={() => { setReason(''); setDialog('compliance-hold'); }}>
                            <ShieldAlert size={12} /> Place hold
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-line p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Payee</h3>
                      <Badge tone={claim.payee.verified ? 'green' : 'amber'}>{claim.payee.verified ? 'Verified' : 'Unverified'}</Badge>
                    </div>
                    <div className="mt-2 text-[12.5px]">
                      {[claim.payee.name, claim.payee.bankMasked].filter(Boolean).join(' · ') || 'Payee details are restricted for your role.'}
                    </div>
                    <div className="text-[11px] text-muted">Verified by {claim.payee.verifiedBy ?? '—'}</div>
                    {!claim.payee.verified && can('payee:verify') && (
                      <button
                        type="button"
                        className="btn-ghost btn-xs mt-2"
                        disabled={busy !== null}
                        onClick={() => void run('payee', () => Api.verifyPayee(claim.id).then((r) => r.claim), 'Payee verified.')}
                      >
                        <Check size={12} /> Verify payee
                      </button>
                    )}
                  </div>

                  {claim.blocks.length > 0 && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4">
                      <h3 className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-rose-700"><AlertTriangle size={13} /> Payment blocks</h3>
                      {claim.blocks.map((block) => (
                        <div key={block.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <span className="text-rose-800">{block.reason}</span>
                          {block.resolvedAt ? (
                            <Badge tone="green">Resolved</Badge>
                          ) : can('payment:issue') ? (
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              disabled={busy !== null}
                              onClick={() => void run('block', () => Api.resolveBlock(claim.id, block.id).then((r) => r.claim), 'Payment block resolved.')}
                            >
                              Resolve
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="rounded-xl border border-line p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Payments</h3>
                      <span className="text-[10.5px] uppercase tracking-wide text-muted">simulated adapter</span>
                    </div>
                    {claim.payments.length === 0 && <p className="mt-2 text-[12px] text-muted">No payment issued yet.</p>}
                    <div className="mt-2 space-y-2">
                      {claim.payments.map((payment) => (
                        <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                          <div>
                            <div className="text-[12px] font-semibold">{payment.reference}</div>
                            <div className="text-[10.5px] text-muted">{payment.adapter} · issued by {payment.issuedBy ?? '—'} · {payment.issuedAt ? dateShort(payment.issuedAt) : 'pending'}</div>
                            {payment.failureReason && <div className="text-[10.5px] text-rose-600">{payment.failureReason}</div>}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[12px] font-semibold">{money(payment.amount)}</span>
                            <Badge tone={payment.status === 'PAID' ? 'green' : payment.status === 'FAILED' ? 'rose' : 'amber'}>{payment.status}</Badge>
                            {payment.status === 'PAID' && !payment.reconciled && can('payment:issue') && (
                              <button
                                type="button"
                                className="rounded-lg border border-line bg-white px-2 py-1 text-[10.5px] font-semibold"
                                disabled={busy !== null}
                                onClick={() => void run('reconcile', () => Api.reconcile(payment.id).then(() => undefined), 'Payment reconciled.')}
                              >
                                Reconcile
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {can('payment:issue') && ['PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(claim.status) && (
                      <button
                        type="button"
                        className="btn-primary btn-xs mt-3"
                        disabled={busy !== null}
                        onClick={() => void run('pay', () => Api.issuePayment(claim.id).then((r) => r.claim), 'Payment issued through the simulated adapter.')}
                      >
                        <Banknote size={13} /> Issue payment
                      </button>
                    )}
                  </div>
                </div>
              )}

              {tab === 'automation' && (
                <div className="space-y-4">
                  <div className="rounded-xl bg-[linear-gradient(135deg,#f5f0ff,#fdf2ff)] p-4">
                    <div className="flex items-center gap-2 text-[12px] font-semibold text-brand"><Sparkles size={14} /> Beacon AI — local, deterministic, ₹0 per run</div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-ink/70">
                      Each run stores the agent version, confidence, rationale and your decision. Beacon can never approve a reserve or settlement, verify a payee, issue a payment, deny a claim or place a hold.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {claim.agents.map((agent) => (
                        <button
                          key={agent}
                          type="button"
                          className="chip bg-white"
                          disabled={busy !== null}
                          onClick={() => void run(`agent-${agent}`, () => Api.runAgent(claim.id, agent).then((r) => r.claim), `${titleCase(agent)} suggestion recorded — review below.`)}
                        >
                          <Bot size={12} /> {titleCase(agent)}
                        </button>
                      ))}
                      {claim.agents.length === 0 && <span className="text-[11.5px] text-muted">Your role has no agent runs on this claim.</span>}
                    </div>
                  </div>

                  {aiRuns.length === 0 && <Empty icon={Sparkles} title="No AI runs yet" hint="Run an agent above; every suggestion waits for a person." />}
                  <div className="space-y-2.5">
                    {aiRuns.map((run_: AiRun) => (
                      <div key={run_.id} className="rounded-xl border border-line p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="grid size-7 place-items-center rounded-lg bg-brand-soft text-brand"><Bot size={14} /></span>
                            <div>
                              <div className="text-[12.5px] font-semibold">{run_.agentLabel}</div>
                              <div className="text-[10.5px] text-muted">{run_.version} · {relative(run_.createdAt)}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10.5px] font-semibold text-muted">confidence {Math.round(run_.confidence * 100)}%</span>
                            <Badge tone={run_.humanDecision === 'ACCEPTED' ? 'green' : run_.humanDecision === 'DISCARDED' ? 'slate' : 'amber'}>{titleCase(run_.humanDecision)}</Badge>
                          </div>
                        </div>
                        <p className="mt-2 text-[12px] leading-relaxed text-ink/80">{run_.summary}</p>
                        {run_.rationale && run_.rationale.length > 0 && (
                          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-muted">
                            {run_.rationale.map((line) => <li key={line}>{line}</li>)}
                          </ul>
                        )}
                        {run_.humanDecision === 'PENDING' && (
                          <div className="mt-2.5 flex gap-1.5">
                            <button
                              type="button"
                              className="btn-soft btn-xs"
                              disabled={busy !== null}
                              onClick={() => void run(`apply-${run_.id}`, () => Api.applyRun(run_.id).then((r) => r.claim), 'Suggestion applied and audited under your role.')}
                            >
                              <Check size={12} /> Apply
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              disabled={busy !== null}
                              onClick={() => void run(`discard-${run_.id}`, () => Api.discardRun(run_.id).then(() => undefined), 'Suggestion discarded.')}
                            >
                              <X size={12} /> Discard
                            </button>
                          </div>
                        )}
                        {run_.decidedBy && <p className="mt-1.5 text-[10.5px] text-muted">Decided by {run_.decidedBy}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'activity' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-line p-4">
                    <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted"><ClipboardCheck size={13} /> Tasks on this claim</h3>
                    {claim.tasks.length === 0 && <p className="text-[12px] text-muted">No tasks.</p>}
                    {claim.tasks.map((task) => (
                      <div key={task.id} className="flex items-center justify-between gap-2 border-b border-line/60 py-2 last:border-0">
                        <div>
                          <div className="text-[12.5px] font-medium">{task.title}</div>
                          <div className="text-[10.5px] text-muted">{titleCase(task.ownerRole)} · due {dateShort(task.dueAt)}</div>
                        </div>
                        <Badge tone={task.status === 'DONE' ? 'green' : task.overdue ? 'rose' : 'amber'}>{task.status === 'DONE' ? 'Done' : task.overdue ? 'Overdue' : 'Open'}</Badge>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl border border-line p-4">
                    <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted"><History size={13} /> Status history</h3>
                    <div className="space-y-2.5">
                      {claim.timeline.map((entry, index) => (
                        <div key={`${entry.at}-${index}`} className="flex gap-3">
                          <div className="mt-1 flex flex-col items-center">
                            <span className={`size-2 rounded-full ${index === 0 ? 'bg-brand' : 'bg-line'}`} />
                            {index < claim.timeline.length - 1 && <span className="mt-1 h-full w-px bg-line" />}
                          </div>
                          <div className="min-w-0 pb-1">
                            <div className="text-[12.5px] font-medium">{titleCase(entry.to)} <span className="font-normal text-muted">· {entry.actor}</span></div>
                            <div className="text-[10.5px] text-muted">{dateTime(entry.at)}{entry.reason ? ` · ${entry.reason}` : ''}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {(can('claim:note') || claim.notes.length > 0) && (
                    <div className="rounded-xl border border-line p-4">
                      <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted"><MessageSquare size={13} /> Internal notes</h3>
                      {claim.notes.map((entry) => (
                        <div key={entry.id} className="border-b border-line/60 py-2 last:border-0">
                          <p className="text-[12.5px]">{entry.body}</p>
                          <p className="mt-0.5 text-[10.5px] text-muted">{entry.by} · {dateTime(entry.at)}</p>
                        </div>
                      ))}
                      {can('claim:note') && (
                        <div className="mt-2 flex gap-2">
                          <input className="input" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a note for the claim team" />
                          <button
                            type="button"
                            className="btn-primary btn-xs shrink-0"
                            disabled={busy !== null || note.trim().length < 3}
                            onClick={() => void run('note', async () => { await Api.note(claim.id, note); setNote(''); }, 'Note added to the claim.')}
                          >
                            Add
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>

        {!isClient && (
        <div className="space-y-4">
          <Card className="p-4">
            <h3 className="section-title">Next steps</h3>
            <p className="mb-3 mt-0.5 text-[11px] text-muted">Only transitions your role may perform are enabled; guards explain the rest.</p>
            <div className="space-y-2">
              {claim.nextSteps.map(renderStepButton)}
              {claim.nextSteps.length === 0 && <p className="text-[12px] text-muted">No transitions from {claim.statusLabel}.</p>}
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="section-title">Ownership</h3>
            <div className="mt-3 space-y-3">
              <div className="flex items-center gap-2.5">
                <Avatar name={claim.adjusterId ? 'Assigned adjuster' : 'Queue'} size={30} />
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold">{claim.adjusterId ? 'Adjuster assigned' : 'Unassigned'}</div>
                  <div className="text-[10.5px] text-muted">{claim.adjusterId ? 'Investigation owner' : 'Waiting in assignment queue'}</div>
                </div>
              </div>
              {can('claim:assign') && (!claim.adjusterId || claim.status === 'ADJUSTER_ASSIGNMENT') && (
                <div className="space-y-2">
                  <select className="input text-[12px]" value={assignTo} onChange={(event) => setAssignTo(event.target.value)}>
                    <option value="">Choose an adjuster…</option>
                    {adjusters.map((adjuster) => (
                      <option key={adjuster.id} value={adjuster.id}>{adjuster.name} ({adjuster.load} open)</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-soft btn-xs w-full"
                    disabled={!assignTo || busy !== null}
                    onClick={() => void run('assign', () => Api.assign(claim.id, assignTo).then((r) => r.claim), 'Adjuster assigned and the claim moved to investigation.')}
                  >
                    <Users size={12} /> Assign
                  </button>
                </div>
              )}
              <div className="border-t border-line pt-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-muted">SLA clock</span>
                  <span className={`font-semibold ${claim.sla.breached ? 'text-rose-600' : 'text-ink'}`}>{slaLabel(claim.sla.remainingHours)}</span>
                </div>
                <div className="mt-1.5">
                  <Progress value={Math.max(4, Math.min(100, (1 - Math.max(0, claim.sla.remainingHours) / claim.sla.hours) * 100))} tone={claim.sla.breached ? 'rose' : claim.sla.remainingHours < 24 ? 'amber' : 'violet'} />
                </div>
                <div className="mt-1 text-[10.5px] text-muted">Target {claim.sla.hours}h for this stage · due {dateTime(claim.sla.dueAt)}</div>
              </div>
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="flex items-center gap-1.5 text-[12px] font-semibold"><ShieldAlert size={14} className="text-brand" /> Guardrails active</h3>
            <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted">
              <li>Preparer ≠ approver, issuer ≠ approver, payee changer ≠ verifier.</li>
              <li>A compliance hold blocks settlement and payment.</li>
              <li>Reserve amounts are immutable once posted.</li>
              <li>Every action is written to the hash-chained audit log.</li>
            </ul>
            {can('audit:read') && (
              <Link to="/compliance" className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-brand">
                Open audit log <ChevronRight size={12} />
              </Link>
            )}
          </Card>
        </div>
        )}
      </div>

      <Modal
        open={dialog === 'transition'}
        onClose={() => setDialog(null)}
        title={pendingStep?.label ?? 'Transition claim'}
        description="The reason is stored with your role in the status history and the audit log."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)}>Cancel</button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null || reason.trim().length < 3}
              onClick={() => pendingStep && void run('transition', () => Api.transition(claim.id, pendingStep.to ?? claim.status, reason).then((r) => r.claim), `${pendingStep.label} completed.`)}
            >
              Confirm
            </button>
          </>
        }
      >
        {pendingStep?.to === 'ON_HOLD' && <Notice tone="amber">A held claim can only resume to its held status. Compliance holds also block settlement and payment.</Notice>}
        <Field label="Reason" hint="Minimum 3 characters. Never include personal data you do not need.">
          <textarea className="input min-h-[96px]" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why is this transition needed?" />
        </Field>
      </Modal>

      <Modal
        open={dialog === 'reject-doc'}
        onClose={() => setDialog(null)}
        title={`Reject ${rejectDoc?.name ?? 'document'}`}
        description="The client is notified, the artifact returns to Documents required and a follow-up task is created."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)}>Cancel</button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null || reason.trim().length < 3 || !rejectDoc}
              onClick={() => rejectDoc && void run('reject-doc', () => Api.reviewDocument(rejectDoc.id, 'REJECT', reason).then((r) => r.claim), 'Document rejected and re-requested.')}
            >
              Reject document
            </button>
          </>
        }
      >
        <Field label="Rejection reason">
          <textarea className="input min-h-[90px]" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Illegible, wrong period, unrelated to the loss…" />
        </Field>
      </Modal>

      <Modal
        open={viewDoc !== null}
        onClose={closeDocument}
        title={viewDoc?.name ?? 'Document'}
        description={viewDoc ? `${viewDoc.artifact ?? 'Claim document'}${viewDoc.sha256 ? ` · SHA-256 ${viewDoc.sha256.slice(0, 12)}…` : ' · seeded record'}` : undefined}
        wide
        footer={<button type="button" className="btn-ghost" onClick={closeDocument}>Close</button>}
      >
        {viewDoc && (
          <div className="space-y-4">
            {viewDoc.verification ? (
              <div
                className={`rounded-xl border px-3.5 py-3 ${
                  viewDoc.verification.status === 'FRAUD'
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : viewDoc.verification.status === 'SUSPICIOUS'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  {viewDoc.verification.status === 'VERIFIED' ? <ShieldCheck size={15} /> : <AlertTriangle size={15} />}
                  {viewDoc.verification.status === 'VERIFIED'
                    ? 'Verified — document content agrees with the claim'
                    : viewDoc.verification.status === 'FRAUD'
                      ? 'Fraud warning — do not accept without investigation'
                      : 'Suspicious — manual review required'}
                </div>
                <p className="mt-1 text-[11.5px] opacity-80">
                  {viewDoc.verification.engine} · risk score {viewDoc.verification.score}/100 · OCR{' '}
                  {Math.round(viewDoc.verification.ocr.confidence * 100)}%{viewDoc.verification.ocr.complete ? ' (text layer)' : ' (no text layer)'}
                </p>
              </div>
            ) : (
              <Notice tone="violet">This record has not been through verification.</Notice>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="min-h-[320px] overflow-auto rounded-xl border border-line bg-canvas p-2">
                {docBusy && <Spinner label="Opening document" />}
                {docError && <Notice tone="rose">{docError}</Notice>}
                {docFile && (docFile.type.includes('pdf') ? (
                  <iframe title={viewDoc.name} src={docFile.url} className="h-[440px] w-full rounded-lg bg-white" />
                ) : docFile.type.includes('wordprocessingml') || docFile.type.startsWith('application/') ? (
                  <div className="grid h-[440px] place-items-center rounded-lg bg-white p-6 text-center">
                    <div>
                      <FileText size={28} className="mx-auto text-brand" />
                      <p className="mt-2 text-[12.5px] font-semibold">Word documents open in Word</p>
                      <p className="mt-1 text-[11.5px] text-muted">
                        OCR text, hashes and forensic signals are shown beside this panel. Download the file to read the original layout.
                      </p>
                      <a href={docFile.url} download={viewDoc.name} className="btn-primary btn-xs mt-3 inline-flex">
                        <FileText size={12} /> Download {viewDoc.name}
                      </a>
                    </div>
                  </div>
                ) : (
                  <img src={docFile.url} alt={viewDoc.name} className="mx-auto w-full rounded-lg bg-white" />
                ))}
              </div>

              <div className="space-y-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Forensic &amp; OCR checks</div>
                  <ul className="mt-2 space-y-2">
                    {viewDoc.verification?.signals.map((signal) => (
                      <li key={signal.id} className="flex gap-2 text-[11.5px]">
                        <span className="mt-0.5 shrink-0">
                          {signal.severity === 'critical' ? (
                            <AlertTriangle size={13} className="text-rose-600" />
                          ) : signal.severity === 'warn' ? (
                            <AlertTriangle size={13} className="text-amber-500" />
                          ) : signal.severity === 'pass' ? (
                            <CheckCircle2 size={13} className="text-emerald-600" />
                          ) : (
                            <CircleDashed size={13} className="text-muted" />
                          )}
                        </span>
                        <span>
                          <span className="font-semibold">{signal.label}</span>
                          <span className="block text-muted">{signal.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {viewDoc.verification?.ocr.fields && (
                  <div className="flex flex-wrap gap-1.5">
                    {viewDoc.verification.ocr.fields.documentType && <Badge tone="violet">{viewDoc.verification.ocr.fields.documentType}</Badge>}
                    {(viewDoc.verification.ocr.fields.amounts ?? []).map((amount) => <Badge key={`a-${amount}`} tone="green">₹{amount}</Badge>)}
                    {(viewDoc.verification.ocr.fields.dates ?? []).map((date) => <Badge key={`d-${date}`} tone="slate">{date}</Badge>)}
                  </div>
                )}

                <div className="rounded-xl border border-line p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <ScanText size={13} /> OCR text
                  </div>
                  {viewDoc.verification?.ocr.text ? (
                    <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-ink/80">{viewDoc.verification.ocr.text}</pre>
                  ) : (
                    <p className="mt-2 text-[11.5px] text-muted">
                      {viewDoc.verification?.ocr.source === 'none'
                        ? 'No text layer in this file — read the preview and confirm the printed fields.'
                        : 'No OCR text stored for this seeded record.'}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={dialog === 'evaluate'}
        onClose={() => setDialog(null)}
        title="Submit evaluation"
        description="Versioned evaluation with a reserve suggestion. Above your authority it routes to a Claims Manager."
        wide
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)}>Cancel</button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null || evaluation.findings.trim().length < 10}
              onClick={() => void run('evaluate', () => Api.submitEvaluation(claim.id, evaluation).then((r) => r.claim), 'Evaluation submitted.')}
            >
              Submit evaluation
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Loss value (₹)">
            <input type="number" className="input" value={evaluation.lossValue} onChange={(event) => setEvaluation({ ...evaluation, lossValue: Number(event.target.value) })} />
          </Field>
          <Field label="Liability (%)">
            <input type="number" className="input" min={0} max={100} value={evaluation.liabilityPercent} onChange={(event) => setEvaluation({ ...evaluation, liabilityPercent: Number(event.target.value) })} />
          </Field>
          <Field label="Recommended settlement (₹)">
            <input type="number" className="input" value={evaluation.recommendedSettlement} onChange={(event) => setEvaluation({ ...evaluation, recommendedSettlement: Number(event.target.value) })} />
          </Field>
          <Field label="Reserve (₹)" hint={`Your authority is ${money(claim.authorityLimit ?? 0)}`}>
            <input type="number" className="input" value={evaluation.reserve} onChange={(event) => setEvaluation({ ...evaluation, reserve: Number(event.target.value) })} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Findings">
              <textarea className="input min-h-[90px]" value={evaluation.findings} onChange={(event) => setEvaluation({ ...evaluation, findings: event.target.value })} placeholder="Evidence reviewed, damage consistent with the reported loss…" />
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={dialog === 'compliance-hold'}
        onClose={() => setDialog(null)}
        title="Place compliance hold"
        description="A hold blocks settlement and payment. The claim resumes only to its held status."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)}>Cancel</button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null || reason.trim().length < 3}
              onClick={() => void run('compliance', () => Api.complianceDecision(claim.id, 'HOLD', reason).then((r) => r.claim), 'Compliance hold placed and audited.')}
            >
              Place hold
            </button>
          </>
        }
      >
        <Field label="Hold reason" hint="Reference the evidence, not the person.">
          <textarea className="input min-h-[96px]" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Image forensics flagged edits after capture — pending ring review" />
        </Field>
      </Modal>

      <Modal
        open={dialog === 'reserve'}
        onClose={() => setDialog(null)}
        title="Review reserve"
        description="Approve, modify or return. The preparer cannot approve their own reserve."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)}>Cancel</button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null || (reserveForm.decision === 'RETURN' && reason.trim().length < 3)}
              onClick={() => void run('reserve', () => Api.reviewReserve(claim.id, { ...reserveForm, reason: reason || undefined }).then((r) => r.claim), 'Reserve decision recorded.')}
            >
              Save decision
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex gap-2">
            {(['APPROVE', 'MODIFY', 'RETURN'] as const).map((decision) => (
              <button
                key={decision}
                type="button"
                onClick={() => setReserveForm({ ...reserveForm, decision })}
                className={reserveForm.decision === decision ? 'chip-active' : 'chip'}
              >
                {titleCase(decision)}
              </button>
            ))}
          </div>
          {reserveForm.decision !== 'RETURN' && (
            <Field label="Approved amount (₹)" hint="Modifying records a new ledger row; the original stays immutable.">
              <input type="number" className="input" value={reserveForm.amount} onChange={(event) => setReserveForm({ ...reserveForm, amount: Number(event.target.value) })} />
            </Field>
          )}
          <Field label="Reason / note">
            <textarea className="input min-h-[80px]" value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        </div>
      </Modal>
    </>
  );
}
