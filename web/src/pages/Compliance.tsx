import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Fingerprint, KeyRound, ScrollText, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Api, ApiError, downloadCustomersCsv, type AuditRow, type ClaimDetail } from '../lib/api';
import { Badge, Card, Empty, Notice, PageHeader, Spinner, Tabs } from '../components/ui';
import { dateTime, relative, titleCase } from '../lib/format';

export default function Compliance() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('audit');
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [consents, setConsents] = useState<{ purpose: string; granted: boolean; user: string; updatedAt: string; basis: string }[]>([]);
  const [holds, setHolds] = useState<ClaimDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [verification, setVerification] = useState<{ valid: boolean; entries: number; firstBrokenSeq: number | null; verifiedAt: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'green' | 'rose'; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [auditRes, consentRes, holdList] = await Promise.all([
        Api.audit(1),
        Api.consents(),
        Api.claims('?status=ON_HOLD&pageSize=50'),
      ]);
      setAudit(auditRes.data);
      setConsents(consentRes.data);
      setHolds(await Promise.all(holdList.data.map((row) => Api.claim(row.id))));
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not load compliance data' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const verify = async () => {
    setBusy(true);
    try {
      const res = await Api.verifyAudit();
      setVerification(res);
      setNotice({ tone: res.valid ? 'green' : 'rose', message: res.valid ? `Hash chain verified across ${res.entries} entries.` : `Chain broken at entry ${res.firstBrokenSeq}.` });
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Verification failed' });
    } finally {
      setBusy(false);
    }
  };

  const marketing = consents.filter((row) => row.purpose === 'marketing');

  return (
    <>
      <PageHeader
        eyebrow="Governance"
        title="Compliance & audit"
        subtitle="Hash-chained audit trail, purpose-bound consent, compliance holds and data-subject rights."
        actions={
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void verify()}>
            <Fingerprint size={15} /> {busy ? 'Verifying…' : 'Verify audit chain'}
          </button>
        }
      />

      {notice && <Notice tone={notice.tone} onClose={() => setNotice(null)}>{notice.message}</Notice>}

      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        {[
          ['Audit entries', audit.length ? `${audit.length}+` : '0'],
          ['Chain status', verification ? (verification.valid ? 'Verified' : 'Broken') : 'Not checked'],
          ['Active holds', holds.length],
          ['Marketing consents off', `${marketing.filter((row) => !row.granted).length}/${marketing.length}`],
        ].map(([label, value]) => (
          <Card key={String(label)} className="p-4">
            <div className="text-[10.5px] uppercase tracking-wide text-muted">{label}</div>
            <div className="mt-1 font-display text-lg font-semibold">{value}</div>
          </Card>
        ))}
      </div>

      <Tabs
        items={[
          { key: 'audit', label: 'Audit log' },
          { key: 'consents', label: 'Consent register' },
          { key: 'holds', label: 'Holds', count: holds.length },
          { key: 'dsr', label: 'Data subject rights' },
        ]}
        value={tab}
        onChange={setTab}
        className="mb-3 mt-4"
      />

      {loading ? (
        <Spinner label="Loading compliance records" />
      ) : tab === 'audit' ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
            <div>
              <h2 className="section-title">Append-only audit log</h2>
              <p className="mt-0.5 text-[11.5px] text-muted">Every action stores actor, role, entity, request ID and a SHA-256 link to the previous entry.</p>
            </div>
            <Badge tone={verification?.valid ? 'green' : 'slate'}>{verification ? `verified ${relative(verification.verifiedAt)}` : 'not verified'}</Badge>
          </div>
          <div className="table-wrap">
            <table className="w-full min-w-[900px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">#</th>
                  <th className="th">Action</th>
                  <th className="th">Actor</th>
                  <th className="th">Entity</th>
                  <th className="th">When</th>
                  <th className="th">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {audit.map((row) => (
                  <tr key={row.hash} className="hover:bg-canvas/60">
                    <td className="td text-[11.5px] text-muted">{row.seq}</td>
                    <td className="td font-medium">{titleCase(row.action)}</td>
                    <td className="td">
                      <div className="text-[12px]">{row.actor}</div>
                      <div className="text-[10.5px] text-muted">{row.role ? titleCase(row.role) : row.actorType}</div>
                    </td>
                    <td className="td text-[11.5px] text-muted">{row.entity}{row.entityId ? ` · ${row.entityId.slice(0, 8)}` : ''}</td>
                    <td className="td text-[11.5px] text-muted">{dateTime(row.at)}</td>
                    <td className="td"><code className="rounded bg-canvas px-1.5 py-0.5 text-[10px] text-muted">{row.hash.slice(0, 12)}…</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : tab === 'consents' ? (
        <Card className="overflow-hidden">
          <div className="border-b border-line px-5 py-4">
            <h2 className="section-title">Consent register</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">Each purpose records a lawful basis and a timestamp; withdrawal is immediate and never blocks a claim.</p>
          </div>
          {consents.length === 0 ? (
            <Empty icon={KeyRound} title="No consent records" hint="Consents are created when a policyholder uses the portal." />
          ) : (
            <div className="table-wrap">
              <table className="w-full min-w-[760px]">
                <thead className="bg-canvas/60">
                  <tr>
                    <th className="th">Customer</th>
                    <th className="th">Purpose</th>
                    <th className="th">Basis</th>
                    <th className="th">State</th>
                    <th className="th">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {consents.slice(0, 60).map((row, index) => (
                    <tr key={`${row.user}-${row.purpose}-${index}`}>
                      <td className="td font-medium">{row.user}</td>
                      <td className="td text-[12px]">{titleCase(row.purpose)}</td>
                      <td className="td text-[11.5px] text-muted">{titleCase(row.basis)}</td>
                      <td className="td"><Badge tone={row.granted ? 'green' : 'slate'}>{row.granted ? 'Granted' : 'Withdrawn'}</Badge></td>
                      <td className="td text-[11.5px] text-muted">{dateTime(row.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : tab === 'holds' ? (
        <Card className="overflow-hidden">
          <div className="border-b border-line px-5 py-4">
            <h2 className="section-title">Compliance holds</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">A hold blocks settlement and payment until released; the claim resumes only to its held status.</p>
          </div>
          {holds.length === 0 ? (
            <Empty icon={ShieldCheck} title="No active holds" />
          ) : (
            <div className="divide-y divide-line">
              {holds.map((claim) => (
                <button key={claim.id} type="button" onClick={() => navigate(`/claims/${claim.id}`)} className="flex w-full flex-wrap items-center justify-between gap-2 px-5 py-4 text-left hover:bg-canvas/60">
                  <div>
                    <div className="flex items-center gap-2 text-[13px] font-semibold">{claim.number} <Badge tone="rose"><ShieldAlert size={11} /> Hold</Badge></div>
                    <div className="mt-0.5 text-[11.5px] text-muted">{claim.clientName} · {claim.compliance.holdReason ?? 'Reason recorded in the audit log'}</div>
                  </div>
                  <span className="text-[11px] text-brand">Open claim</span>
                </button>
              ))}
            </div>
          )}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 section-title"><ScrollText size={16} className="text-brand" /> Data subject rights</h2>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              Access, rectification, erasure, restriction, portability and objection are handled by Compliance & Security. Claim evidence is retained for the statutory period after closure; erasure requests are honoured for everything outside that obligation.
            </p>
            <button
              type="button"
              className="btn-primary mt-4"
              onClick={async () => {
                try {
                  await downloadCustomersCsv();
                  setNotice({ tone: 'green', message: 'DSR export generated and audit-logged.' });
                } catch (err) {
                  setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Export failed' });
                }
              }}
            >
              <Download size={15} /> Generate DSR export
            </button>
            <p className="mt-2 text-[10.5px] text-muted">Exports include consent state per purpose and claim counts. Identity is verified before release in production.</p>
          </Card>
          <Card className="p-5">
            <h2 className="section-title">Privacy by design checklist</h2>
            <div className="mt-3 space-y-2.5">
              {[
                ['Purpose limitation', 'Each consent names a purpose and lawful basis.'],
                ['Minimisation', 'Roles see only the fields their work needs; clients never see fraud scores.'],
                ['Encryption', 'TLS in transit, AES-256-GCM field encryption for bank details and contacts.'],
                ['Retention', 'Partitioned audit and AI tables, pruned on a schedule with documented retention.'],
                ['Accountability', 'Hash-chained audit, four-eyes config approval, DSR export logging.'],
                ['AI transparency', 'Every suggestion stores model version, confidence and rationale.'],
              ].map(([title, body]) => (
                <div key={title} className="flex gap-2.5">
                  <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-500" />
                  <div>
                    <div className="text-[12px] font-semibold">{title}</div>
                    <div className="text-[11px] leading-snug text-muted">{body}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
