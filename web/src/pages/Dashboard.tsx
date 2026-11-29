import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, ArrowRight, CheckCircle2, ChevronRight, Clock, FolderOpen, IndianRupee,
  RefreshCw, ShieldCheck, Sparkles, Timer, Users,
} from 'lucide-react';
import { Api, ApiError, type DashboardPayload } from '../lib/api';
import { useSession } from '../lib/session';
import { withInlineErrors } from '../lib/report';
import { Badge, Card, Empty, Notice, PageHeader, Progress, Spinner, StatCard } from '../components/ui';
import { AmountTrend, ClaimsDonut, ConsumptionList } from '../components/Charts';
import { compactMoney, dateShort, money, relative, slaLabel, statusTone, titleCase } from '../lib/format';

export default function Dashboard() {
  const { user, can } = useSession();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      setData(await withInlineErrors(() => Api.dashboard()));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runSweep = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await withInlineErrors(() => Api.sweep());
      const { intake, documents, routing, precomputed, escalated } = res.result;
      setNotice(`Auto-Pilot sweep complete — ${intake + documents + routing + precomputed} routine steps handled, ${escalated} left for people.`);
      await load();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Sweep failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner label="Assembling your operations view" />;
  if (!data) return <Notice tone="rose">{error ?? 'Dashboard unavailable'}</Notice>;

  const firstName = user?.name.split(' ')[0] ?? 'there';
  const latest = data.weekly[data.weekly.length - 1];
  const totalConsumption = data.consumption.reduce((sum, row) => sum + row.value, 0);
  const totalDecided = data.claimsBreakdown.reduce((sum, row) => sum + row.value, 0) || 1;

  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Dashboard"
        subtitle={`Welcome back, ${firstName}. Here is the claims picture across ${data.kpis.activeMembers} policyholders.`}
        actions={
          <>
            <button type="button" className="btn-ghost" onClick={() => void load()}>
              <RefreshCw size={15} /> Refresh
            </button>
            {can('autopilot:run') && (
              <button type="button" className="btn-primary" onClick={() => void runSweep()} disabled={busy}>
                <Sparkles size={15} /> {busy ? 'Sweeping…' : 'Run Auto-Pilot sweep'}
              </button>
            )}
          </>
        }
      />

      {notice && <Notice tone="violet" onClose={() => setNotice(null)}>{notice}</Notice>}
      {error && <Notice tone="rose">{error}</Notice>}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active members" value={data.kpis.activeMembers} icon={Users} tone="violet" delta="+50%" hint="vs last month" onClick={() => navigate('/members')} />
        <StatCard label="Open claims" value={data.kpis.openClaims} icon={FolderOpen} tone="pink" delta={`${data.kpis.slaCompliance}%`} hint="within SLA" onClick={() => navigate('/claims')} />
        <StatCard label="Reserve available" value={compactMoney(data.kpis.reserveAvailable)} icon={IndianRupee} tone="green" hint="sum insured not consumed" onClick={() => navigate('/claims')} />
        <StatCard label="Pending decisions" value={data.kpis.pendingClaims} icon={Clock} tone="amber" delta={`${data.automation.escalated} escalated`} hint="need a person" onClick={() => navigate('/queues')} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-5">
          <div className="mb-1 flex items-center justify-between">
            <div>
              <h2 className="section-title">Claims</h2>
              <p className="mt-0.5 text-[11.5px] text-muted">{data.kpis.openClaims} open · {data.kpis.totalClaims} total · avg {data.kpis.cycleDays} days to close</p>
            </div>
            <span className="chip">Monthly</span>
          </div>
          <ClaimsDonut data={data.claimsBreakdown} />
          <div className="mt-2 space-y-2">
            {data.claimsBreakdown.map((row) => (
              <div key={row.name} className="flex items-center justify-between text-[12px]">
                <span className="flex items-center gap-2 text-muted">
                  <span className="size-2 rounded-full" style={{ background: row.color }} />
                  {row.name}
                </span>
                <span className="font-semibold text-ink">
                  {row.value} <span className="ml-1 text-[10.5px] font-normal text-muted">{Math.round((row.value / totalDecided) * 100)}%</span>
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="section-title">Consumption</h2>
              <p className="mt-0.5 text-[11.5px] text-muted">Reserve and claim value by cover line</p>
            </div>
            <div className="text-right">
              <div className="text-[10.5px] uppercase tracking-wider text-muted">Total exposure</div>
              <div className="font-display text-lg font-semibold">{money(totalConsumption)}</div>
            </div>
          </div>
          <ConsumptionList data={data.consumption} />
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4">
            <div className="rounded-xl bg-canvas p-3">
              <div className="text-[10.5px] uppercase tracking-wider text-muted">Reserve rebuilt</div>
              <div className="mt-1 font-display text-lg font-semibold">{(data.automation.straightThroughRate * 100).toFixed(0)}%</div>
              <div className="text-[10.5px] text-muted">straight-through rate</div>
            </div>
            <div className="rounded-xl bg-canvas p-3">
              <div className="text-[10.5px] uppercase tracking-wider text-muted">Hours returned</div>
              <div className="mt-1 font-display text-lg font-semibold">{Math.round(data.automation.minutesSaved / 60)}h</div>
              <div className="text-[10.5px] text-muted">AI time saved this period</div>
            </div>
          </div>
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="section-title">Claim amount</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">Average and median claim value, last seven days</p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-medium text-muted">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-brand" /> Average</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-orchid" /> Median</span>
            <span className="chip">Last week</span>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-[1fr_210px]">
          <AmountTrend data={data.weekly} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
            <div className="rounded-xl border border-line p-4">
              <div className="text-[11px] text-muted">Average claim amount</div>
              <div className="mt-1 font-display text-xl font-semibold">{money(latest.average)}</div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full bg-brand" style={{ width: '72%' }} />
              </div>
            </div>
            <div className="rounded-xl border border-line p-4">
              <div className="text-[11px] text-muted">Median claim amount</div>
              <div className="mt-1 font-display text-xl font-semibold">{money(latest.median)}</div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full bg-orchid" style={{ width: '58%' }} />
              </div>
            </div>
          </div>
        </div>
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-7">
          <div className="mb-4 flex items-start justify-between">
            <div>
              <h2 className="section-title">Beacon Auto-Pilot</h2>
              <p className="mt-0.5 text-[11.5px] text-muted">Routine steps straight through · fraud and exceptions stay with people</p>
            </div>
            <Badge tone={data.automation.enabled ? 'green' : 'rose'}>
              <span className={`size-1.5 rounded-full ${data.automation.enabled ? 'bg-emerald-500' : 'bg-rose-500'}`} />
              {data.automation.enabled ? 'On duty' : 'Off'}
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Automated', data.automation.automated],
              ['Escalated', data.automation.escalated],
              ['Min/claim saved', Math.round(data.automation.minutesSaved / Math.max(1, data.automation.automated))],
              ['Sweeps', data.automation.sweeps],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl bg-canvas p-3">
                <div className="text-[10.5px] uppercase tracking-wide text-muted">{label}</div>
                <div className="mt-1 font-display text-xl font-semibold">{value}</div>
              </div>
            ))}
          </div>
          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between text-[11.5px]">
              <span className="text-muted">Straight-through processing</span>
              <span className="font-semibold">{Math.round(data.automation.straightThroughRate * 100)}%</span>
            </div>
            <Progress value={data.automation.straightThroughRate * 100} />
            <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
              Guardrails: Auto-Pilot can never approve a reserve or settlement, verify a payee, issue a payment, deny a claim or place a hold.
            </p>
          </div>
          <button type="button" onClick={() => navigate('/automation')} className="btn-soft mt-4 w-full">
            Open automation console <ArrowRight size={14} />
          </button>
        </Card>

        <Card className="p-5 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="section-title">My tasks</h2>
            <button type="button" onClick={() => navigate('/tasks')} className="text-[11px] font-semibold text-brand">View all</button>
          </div>
          {data.myTasks.length === 0 && <Empty icon={CheckCircle2} title="Queue clear" hint="No open tasks are assigned to your role." />}
          <div className="space-y-2.5">
            {data.myTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => task.claim && navigate(`/claims/${task.claim.id}`)}
                className="flex w-full items-start gap-3 rounded-xl border border-line p-3 text-left transition hover:border-brand/40"
              >
                <span className="mt-1 grid size-6 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Timer size={13} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold">{task.title}</span>
                  <span className="mt-0.5 block text-[11px] text-muted">{task.claimNumber} · due {dateShort(task.dueAt)}</span>
                </span>
                {task.blocking && <Badge tone="amber">Blocking</Badge>}
              </button>
            ))}
          </div>
        </Card>
      </div>

      <Card className="mt-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
          <div>
            <h2 className="section-title">Needs attention</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">Breached clocks and decision queues, ordered by urgency</p>
          </div>
          <button type="button" onClick={() => navigate('/queues')} className="text-[11px] font-semibold text-brand">Open queues</button>
        </div>
        {data.attention.length === 0 ? (
          <Empty icon={ShieldCheck} title="Nothing overdue" hint="Every open claim is inside its SLA." />
        ) : (
          <div className="table-wrap">
            <table className="w-full min-w-[720px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">Claim</th>
                  <th className="th">Policyholder</th>
                  <th className="th">Status</th>
                  <th className="th">SLA</th>
                  <th className="th">Owner</th>
                  <th className="th text-right">Amount</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.attention.map((claim) => (
                  <tr key={claim.id} className="cursor-pointer transition hover:bg-canvas/60" onClick={() => navigate(`/claims/${claim.id}`)}>
                    <td className="td whitespace-nowrap font-semibold">{claim.number}</td>
                    <td className="td">
                      <div className="text-[13px] font-medium">{claim.clientName}</div>
                      <div className="text-[11px] text-muted">{claim.claimType} · {titleCase(claim.segment)}</div>
                    </td>
                    <td className="td"><Badge tone={statusTone(claim.status)}>{claim.statusLabel}</Badge></td>
                    <td className="td">
                      <span className={`text-[12px] font-semibold ${claim.sla.breached ? 'text-rose-600' : claim.sla.remainingHours < 24 ? 'text-amber-600' : 'text-muted'}`}>
                        {slaLabel(claim.sla.remainingHours)}
                      </span>
                    </td>
                    <td className="td text-[12.5px] text-muted">{claim.adjuster ?? 'Unassigned'}</td>
                    <td className="td text-right font-semibold">{money(claim.amountClaimed)}</td>
                    <td className="td text-right"><ChevronRight size={15} className="ml-auto text-muted" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="section-title">Recent activity</h2>
            <span className="text-[10.5px] uppercase tracking-wider text-muted">hash-chained audit</span>
          </div>
          <div className="space-y-3">
            {data.activity.map((row, index) => (
              <div key={`${row.at}-${index}`} className="flex items-start gap-3">
                <span className="mt-1 grid size-6 place-items-center rounded-lg bg-canvas text-muted"><Activity size={12} /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium">{titleCase(row.action)}</div>
                  <div className="text-[10.5px] text-muted">{row.actor} · {row.entity} · {relative(row.at)}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="section-title">Control bar</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">Live compliance and quality signals</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-line p-3.5">
              <div className="text-[10.5px] uppercase tracking-wide text-muted">SLA compliance</div>
              <div className="mt-1 font-display text-xl font-semibold">{data.kpis.slaCompliance}%</div>
              <Progress value={data.kpis.slaCompliance} tone={data.kpis.slaCompliance > 80 ? 'green' : 'amber'} />
            </div>
            <div className="rounded-xl border border-line p-3.5">
              <div className="text-[10.5px] uppercase tracking-wide text-muted">AI acceptance</div>
              <div className="mt-1 font-display text-xl font-semibold">{data.kpis.aiAcceptance}%</div>
              <Progress value={data.kpis.aiAcceptance} />
            </div>
          </div>
          <div className="mt-3 rounded-xl bg-[linear-gradient(135deg,#f4efff,#fdf4ff)] p-4">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-brand"><ShieldCheck size={14} /> AI never decides</div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink/70">
              Every Beacon suggestion is stored with model version, confidence and rationale. People accept, edit or discard, and the decision is audited under the acting role.
            </p>
          </div>
        </Card>
      </div>
    </>
  );
}
