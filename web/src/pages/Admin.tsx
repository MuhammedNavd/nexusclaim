import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Database, KeyRound, Settings2, ShieldCheck, UserPlus, Users, X } from 'lucide-react';
import { Api, ApiError, type User } from '../lib/api';
import { useSession } from '../lib/session';
import { Badge, Card, Field, KeyValue, Modal, Notice, PageHeader, Spinner, Tabs, Toggle } from '../components/ui';
import { dateShort, relative, titleCase } from '../lib/format';

type AdminUser = User & { openClaims: number };
type Permissions = Awaited<ReturnType<typeof Api.permissions>>;
type Segments = Awaited<ReturnType<typeof Api.segments>>;
type Integrations = Awaited<ReturnType<typeof Api.integrations>>;
type ErrorFeed = Awaited<ReturnType<typeof Api.errors>>;

const ROLE_ORDER = ['SUPER_ADMIN', 'CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER', 'PAYMENT_OPERATOR', 'DATA_ENGINEER', 'COMPLIANCE', 'CLIENT'];
const STAFF_ROLES = ROLE_ORDER.filter((role) => role !== 'CLIENT');
const SLA_FIELDS = ['DOCUMENTS_REQUIRED', 'INVESTIGATION', 'RESERVE_APPROVAL', 'COMPLIANCE_REVIEW', 'SETTLEMENT_APPROVAL', 'PAYMENT_PENDING'];

export default function Admin() {
  const { user: me, can } = useSession();
  const [tab, setTab] = useState('users');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [perms, setPerms] = useState<Permissions | null>(null);
  const [segments, setSegments] = useState<Segments | null>(null);
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const [system, setSystem] = useState<Record<string, unknown> | null>(null);
  const [errors, setErrors] = useState<ErrorFeed | null>(null);
  const [segmentKey, setSegmentKey] = useState<'personal' | 'commercial'>('personal');
  const [sla, setSla] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'green' | 'rose' | 'violet'; message: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newUser, setNewUser] = useState({ name: '', email: '', username: '', title: '', role: 'ADJUSTER', password: '' });

  const load = useCallback(async () => {
    try {
      const [userRes, permRes, segRes, intRes, sysRes, errRes] = await Promise.all([
        Api.users(), Api.permissions(), Api.segments(), Api.integrations(), Api.system(), Api.errors(20),
      ]);
      setUsers(userRes.data);
      setPerms(permRes);
      setSegments(segRes);
      setIntegrations(intRes);
      setSystem(sysRes);
      setErrors(errRes);
      setSla(segRes.segments.personal.slaHours);
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not load administration data' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (segments) setSla(segments.segments[segmentKey].slaHours);
  }, [segmentKey, segments]);

  const patchUser = async (id: string, body: { active?: boolean; role?: string }) => {
    try {
      await Api.updateUser(id, body);
      setNotice({ tone: 'green', message: 'User updated. The change is in the audit trail.' });
      await load();
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Update rejected' });
    }
  };

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await Api.createUser({
        name: newUser.name.trim(),
        email: newUser.email.trim(),
        username: newUser.username.trim() || undefined,
        title: newUser.title.trim() || undefined,
        role: newUser.role,
        password: newUser.password,
      });
      setAddOpen(false);
      setNewUser({ name: '', email: '', username: '', title: '', role: 'ADJUSTER', password: '' });
      setNotice({ tone: 'green', message: 'Account created and enabled. Share the password over a secure channel; they can change it after signing in.' });
      await load();
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not create the account' });
    } finally {
      setSaving(false);
    }
  };

  const pendingUsers = users.filter((row) => row.pending);

  if (loading) return <Spinner label="Loading administration" />;

  const grouped = perms
    ? Object.entries(perms.permissions).reduce<Record<string, { key: string; label: string; roles: string[] }[]>>((acc, [key, value]) => {
      acc[value.group] = [...(acc[value.group] ?? []), { key, label: value.label, roles: value.roles }];
      return acc;
    }, {})
    : {};
  const activeSegment = segments?.segments[segmentKey];

  return (
    <>
      <PageHeader
        eyebrow="Governance"
        title="Administration"
        subtitle="Users and roles, the permission matrix the API enforces, segment configuration with four-eyes approval, and integration history."
      />

      {notice && <Notice tone={notice.tone} onClose={() => setNotice(null)}>{notice.message}</Notice>}

      <Tabs
        items={[
          { key: 'users', label: 'Users & roles' },
          { key: 'matrix', label: 'Permission matrix' },
          { key: 'config', label: 'Segment config' },
          { key: 'integrations', label: 'Integrations' },
          { key: 'system', label: 'System' },
        ]}
        value={tab}
        onChange={setTab}
        className="mb-3"
      />

      {tab === 'users' && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
            <div>
              <h2 className="section-title">Directory</h2>
              <p className="mt-0.5 text-[11.5px] text-muted">Policyholders self-register from the sign-in screen; staff either request access there or are provisioned here. MFA is enforced for privileged roles in production.</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone="violet"><Users size={11} /> {users.length} accounts</Badge>
              {can('users:manage') && (
                <button type="button" className="btn-primary btn-xs" onClick={() => setAddOpen(true)}>
                  <UserPlus size={13} /> Add user
                </button>
              )}
            </div>
          </div>

          {pendingUsers.length > 0 && (
            <div className="border-b border-amber-200 bg-amber-50/70 px-5 py-4">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-amber-900">
                <UserPlus size={14} /> {pendingUsers.length} staff access request{pendingUsers.length === 1 ? '' : 's'} waiting
              </div>
              <div className="mt-2.5 space-y-2">
                {pendingUsers.map((row) => (
                  <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold">{row.name}</div>
                      <div className="truncate text-[11px] text-muted">{row.email} · requested {titleCase(row.requestedRole ?? row.role)}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        className="rounded-lg border border-line bg-white px-2 py-1 text-[12px] outline-none focus:border-brand"
                        value={row.role}
                        onChange={(event) => void patchUser(row.id, { role: event.target.value })}
                      >
                        {STAFF_ROLES.map((role) => (
                          <option key={role} value={role}>{titleCase(role)}</option>
                        ))}
                      </select>
                      <button type="button" className="btn-primary btn-xs" onClick={() => void patchUser(row.id, { active: true, role: row.role })}>
                        <Check size={13} /> Approve
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="table-wrap">
            <table className="w-full min-w-[900px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">User</th>
                  <th className="th">Role</th>
                  <th className="th text-center">Open claims</th>
                  <th className="th">MFA</th>
                  <th className="th">Last sign-in</th>
                  <th className="th text-right">Active</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {users.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/60">
                    <td className="td">
                      <div className="font-medium">{row.name}{row.id === me?.id && <span className="ml-1.5 text-[10px] text-brand">you</span>}</div>
                      <div className="text-[11px] text-muted">{row.email}</div>
                    </td>
                    <td className="td">
                      {row.role === 'CLIENT' ? (
                        <Badge tone="slate">Policyholder</Badge>
                      ) : (
                        <select
                          className="rounded-lg border border-line bg-white px-2 py-1 text-[12px] outline-none focus:border-brand"
                          value={row.role}
                          onChange={(event) => void patchUser(row.id, { role: event.target.value })}
                          disabled={!can('users:manage') || row.id === me?.id}
                        >
                          {STAFF_ROLES.map((role) => (
                            <option key={role} value={role}>{titleCase(role)}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="td text-center text-[12.5px]">{row.openClaims}</td>
                    <td className="td">{row.mfa ? <Badge tone="green">Enrolled</Badge> : <Badge tone="amber">Pending</Badge>}</td>
                    <td className="td text-[11.5px] text-muted">{row.lastLoginAt ? relative(row.lastLoginAt) : '—'}</td>
                    <td className="td text-right">
                      <div className="flex items-center justify-end gap-2">
                        <span className="text-[11px] text-muted">{row.active ? 'Enabled' : 'Disabled'}</span>
                        <Toggle checked={row.active} onChange={(next) => void patchUser(row.id, { active: next })} disabled={row.id === me?.id} label="" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'matrix' && perms && (
        <Card className="overflow-hidden">
          <div className="border-b border-line px-5 py-4">
            <h2 className="section-title">Authorization matrix</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">One map enforces the API and drives the navigation. Separation of duties is re-checked by database triggers.</p>
          </div>
          <div className="table-wrap">
            <table className="w-full min-w-[980px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">Permission</th>
                  {ROLE_ORDER.map((role) => <th key={role} className="th text-center">{perms.roles[role]?.short ?? role}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {Object.entries(grouped).map(([group, rows]) => (
                  <>
                    <tr key={group} className="bg-canvas/40">
                      <td colSpan={9} className="px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{group}</td>
                    </tr>
                    {rows.map((row) => (
                      <tr key={row.key}>
                        <td className="td text-[12px]">{row.label}<div className="text-[10px] text-muted">{row.key}</div></td>
                        {ROLE_ORDER.map((role) => (
                          <td key={role} className="td text-center">
                            {row.roles.includes(role) ? <Check size={14} className="mx-auto text-emerald-500" /> : <X size={13} className="mx-auto text-slate-200" />}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'config' && activeSegment && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="section-title">Segment SLA configuration</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">Changes need a second person's approval (four-eyes).</p>
              </div>
              <select className="rounded-xl border border-line px-2 py-1.5 text-[12px]" value={segmentKey} onChange={(event) => setSegmentKey(event.target.value as 'personal' | 'commercial')}>
                <option value="personal">Personal</option>
                <option value="commercial">Commercial</option>
              </select>
            </div>

            {activeSegment.pendingApproval && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <div className="text-[12px] font-semibold text-amber-900">Pending approval</div>
                <div className="mt-0.5 text-[11px] text-amber-800">Proposed by {activeSegment.pendingApproval.proposedBy}. A different person must decide.</div>
                <div className="mt-2 flex gap-1.5">
                  <button type="button" className="btn-primary btn-xs" disabled={!can('config:approve')} onClick={async () => { await Api.decideSegment(segmentKey, 'APPROVE'); await load(); setNotice({ tone: 'green', message: 'Configuration approved and applied.' }); }}>
                    Approve
                  </button>
                  <button type="button" className="btn-ghost btn-xs" disabled={!can('config:approve')} onClick={async () => { await Api.decideSegment(segmentKey, 'REJECT'); await load(); setNotice({ tone: 'violet', message: 'Proposal rejected.' }); }}>
                    Reject
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-3">
              {SLA_FIELDS.map((field) => (
                <Field key={field} label={`${titleCase(field)} (hours)`}>
                  <input
                    type="number"
                    className="input"
                    value={sla[field] ?? 0}
                    onChange={(event) => setSla({ ...sla, [field]: Number(event.target.value) })}
                  />
                </Field>
              ))}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Fraud review threshold">
                  <input type="number" className="input" value={activeSegment.fraudReviewThreshold} readOnly />
                </Field>
                <Field label="Escalation window (h)">
                  <input type="number" className="input" value={activeSegment.escalationHours} readOnly />
                </Field>
              </div>
              <button
                type="button"
                className="btn-primary w-full"
                disabled={!can('config:propose')}
                onClick={async () => {
                  try {
                    await Api.proposeSegment(segmentKey, { slaHours: sla });
                    await load();
                    setNotice({ tone: 'violet', message: 'Proposal recorded. A different person must approve it.' });
                  } catch (err) {
                    setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not propose' });
                  }
                }}
              >
                <Settings2 size={15} /> Propose changes
              </button>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="section-title">Authority limits</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">Reserve and settlement ceilings by role and segment (₹)</p>
            <div className="mt-4 space-y-2.5">
              {[
                ['Adjuster', 15000, 30000],
                ['Claims Manager', 250000, 1000000],
                ['Payment Operator', 10000, 25000],
              ].map(([role, personal, commercial]) => (
                <div key={String(role)} className="flex items-center justify-between rounded-xl border border-line px-3.5 py-2.5 text-[12.5px]">
                  <span className="font-medium">{role}</span>
                  <span className="text-muted">Personal {Number(personal).toLocaleString('en-IN')} · Commercial {Number(commercial).toLocaleString('en-IN')}</span>
                </div>
              ))}
            </div>
            <div className="mt-4 rounded-xl bg-canvas p-3.5 text-[11px] leading-relaxed text-muted">
              Amounts above a limit route to the next approver. Per-user overrides live in user attributes; every override is audited.
            </div>
            <h3 className="mt-5 text-[12px] font-semibold uppercase tracking-wide text-muted">Auto-Pilot</h3>
            <div className="mt-2 flex items-center justify-between rounded-xl border border-line px-3.5 py-2.5">
              <span className="text-[12.5px]">Enabled</span>
              <Toggle checked={Boolean(segments?.segments[segmentKey])} onChange={() => {}} disabled label="" />
            </div>
            <p className="mt-1 text-[10.5px] text-muted">The switch lives on the Automation console; only a Claims Manager or Compliance can flip it.</p>
          </Card>
        </div>
      )}

      {tab === 'integrations' && integrations && (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <h2 className="section-title">Sync runs</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">Claim headers only; source adapters are stubs in this reference build.</p>
              </div>
              <Badge tone="violet"><Database size={11} /> {integrations.runs.length} runs</Badge>
            </div>
            <div className="table-wrap">
              <table className="w-full min-w-[720px]">
                <thead className="bg-canvas/60">
                  <tr><th className="th">Source</th><th className="th">When</th><th className="th text-right">Records</th><th className="th text-right">Failures</th><th className="th">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {integrations.runs.map((run) => (
                    <tr key={run.id}>
                      <td className="td font-medium">{titleCase(run.source)}</td>
                      <td className="td text-[11.5px] text-muted">{dateShort(run.at)} · {relative(run.at)}</td>
                      <td className="td text-right">{run.records.toLocaleString('en-IN')}</td>
                      <td className="td text-right">{run.failures}</td>
                      <td className="td"><Badge tone={run.status === 'SUCCESS' ? 'green' : 'amber'}>{run.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-5">
              <h2 className="section-title">Claim cross-references</h2>
              <div className="mt-3 space-y-2">
                {integrations.xref.map((row) => (
                  <div key={row.claimNumber} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-[12px]">
                    <div><span className="font-semibold">{row.claimNumber}</span> <span className="text-muted">→ {row.legacyRef}</span></div>
                    <Badge tone={row.method === 'EXACT' ? 'green' : 'amber'}>{row.method} {Math.round(row.confidence * 100)}%</Badge>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="p-5">
              <h2 className="section-title">Source precedence</h2>
              <div className="mt-3 space-y-2">
                {integrations.precedence.map((row) => (
                  <div key={row.fieldGroup} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-[12px]">
                    <span className="font-medium">{row.fieldGroup}</span>
                    <span className="text-muted">{titleCase(row.rule)} · {row.source}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add a staff account"
        description="The account is enabled immediately with the chosen role; every field is written to the audit trail."
      >
        <form onSubmit={createUser} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name">
              <input className="input" value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} required minLength={2} />
            </Field>
            <Field label="Role">
              <select className="input" value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
                {STAFF_ROLES.map((role) => (
                  <option key={role} value={role}>{titleCase(role)}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Work email">
            <input className="input" type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} required />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Username" hint="Optional; the email prefix is used otherwise.">
              <input className="input" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} pattern="[A-Za-z0-9._-]{3,40}" />
            </Field>
            <Field label="Title" hint="Optional, shown in the directory.">
              <input className="input" value={newUser.title} onChange={(e) => setNewUser({ ...newUser, title: e.target.value })} />
            </Field>
          </div>
          <Field label="Temporary password" hint="At least 10 characters. They can change it from the account menu.">
            <input className="input" type="text" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} minLength={10} required />
          </Field>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-ghost" onClick={() => setAddOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Creating…' : 'Create account'}</button>
          </div>
        </form>
      </Modal>

      {tab === 'system' && system && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 section-title"><ShieldCheck size={16} className="text-brand" /> Runtime</h2>
            <div className="mt-3">
              <KeyValue
                rows={[
                  { label: 'Node', value: String(system.node) },
                  { label: 'Environment', value: titleCase(String(system.env)) },
                  { label: 'AI provider', value: titleCase(String(system.aiProvider)) },
                  { label: 'Uptime', value: `${String(system.uptimeSeconds)}s` },
                  { label: 'Integrations logged', value: String(system.integrations) },
                ]}
              />
            </div>
          </Card>
          <Card className="p-5">
            <h2 className="flex items-center gap-2 section-title"><KeyRound size={16} className="text-brand" /> Data counts</h2>
            <div className="mt-3">
              <KeyValue rows={Object.entries((system.counts ?? {}) as Record<string, number>).map(([key, value]) => ({ label: titleCase(key), value }))} />
            </div>
            <div className="mt-4 rounded-xl bg-canvas p-3.5 text-[11px] leading-relaxed text-muted">
              Secrets are injected at runtime and never committed. Production replaces the in-memory reference store with Neon PostgreSQL migrations and RLS.
            </div>
          </Card>

          <Card className="overflow-hidden lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
              <div>
                <h2 className="flex items-center gap-2 section-title"><AlertTriangle size={16} className="text-rose-500" /> Recent application errors</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">Everything the global error filter caught — server exceptions and failures reported by the browser. The same message appeared to the user as a pop-up.</p>
              </div>
              <Badge tone={errors?.stats.total ? 'rose' : 'green'}>{errors?.stats.total ?? 0} since start</Badge>
            </div>
            {errors && errors.data.length > 0 ? (
              <div className="table-wrap">
                <table className="w-full min-w-[860px]">
                  <thead className="bg-canvas/60">
                    <tr>
                      <th className="th">When</th>
                      <th className="th">Source</th>
                      <th className="th">Code</th>
                      <th className="th">Message</th>
                      <th className="th">Where</th>
                      <th className="th">Request</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {errors.data.map((row) => (
                      <tr key={row.id}>
                        <td className="td whitespace-nowrap text-[11.5px] text-muted">{dateShort(row.at)} · {relative(row.at)}</td>
                        <td className="td"><Badge tone={row.source === 'client' ? 'amber' : 'rose'}>{row.source}</Badge></td>
                        <td className="td font-mono text-[11px]">{row.code}</td>
                        <td className="td max-w-[280px] truncate text-[12px]" title={row.message}>{row.message}</td>
                        <td className="td text-[11.5px] text-muted">{row.method ? `${row.method} ` : ''}{row.path ?? '—'}</td>
                        <td className="td font-mono text-[10.5px] text-muted">{row.requestId?.slice(0, 8) ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-5 py-8 text-center text-[12.5px] text-muted">
                No errors have been reported since this API instance started. Failures will appear here with their request ID.
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
