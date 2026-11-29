import { useEffect, useState } from 'react';
import { BarChart3, Banknote, ShieldAlert, Timer } from 'lucide-react';
import { Api, ApiError } from '../lib/api';
import { withInlineErrors } from '../lib/report';
import { Card, Notice, PageHeader, Progress, Spinner, StatCard } from '../components/ui';
import { StageBars } from '../components/Charts';
import { compactMoney, money } from '../lib/format';

type Report = Awaited<ReturnType<typeof Api.reports>>;

export default function Reports() {
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    withInlineErrors(() => Api.reports())
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load reports'));
  }, []);

  if (error) return <Notice tone="rose">{error}</Notice>;
  if (!data) return <Spinner label="Building reports" />;

  const maxLoad = Math.max(1, ...data.workload.map((row) => row.open));

  return (
    <>
      <PageHeader
        eyebrow="Insight"
        title="Reports"
        subtitle="Operational throughput, workload balance, money movement and AI assist rates — from the same audit-backed data."
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open claims" value={data.totals.open} icon={BarChart3} tone="violet" hint={`${data.slaBreached} past SLA`} />
        <StatCard label="Paid" value={compactMoney(data.totals.paid)} icon={Banknote} tone="green" hint={`${data.totals.closed} closed · ${data.totals.rejected} denied`} />
        <StatCard label="Reserves held" value={compactMoney(data.totals.reserve)} icon={Timer} tone="amber" hint={`recoveries ${compactMoney(data.totals.recoveries)}`} />
        <StatCard label="Fraud flags" value={data.totals.fraudFlags} icon={ShieldAlert} tone="rose" hint="score ≥ 60, never auto-denied" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-7">
          <h2 className="section-title">Claims by stage</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">Live distribution across the nine lifecycle stages</p>
          <StageBars data={data.stageCounts} />
        </Card>

        <Card className="p-5 lg:col-span-5">
          <h2 className="section-title">Adjuster workload</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">Routing prefers claim-type experience, then the lowest load</p>
          <div className="mt-4 space-y-4">
            {data.workload.map((row) => (
              <div key={row.name}>
                <div className="mb-1.5 flex items-center justify-between text-[12px]">
                  <span className="font-medium">{row.name}</span>
                  <span className="text-muted">{row.open} open · {row.resolved} resolved</span>
                </div>
                <Progress value={(row.open / maxLoad) * 100} tone={row.open / maxLoad > 0.8 ? 'amber' : 'violet'} />
              </div>
            ))}
          </div>
          <div className="mt-5 rounded-xl bg-canvas p-3.5">
            <div className="text-[10.5px] uppercase tracking-wide text-muted">Automation</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-xl font-semibold">{Math.round(data.autopilot.straightThroughRate * 100)}%</span>
              <span className="text-[11px] text-muted">straight-through</span>
            </div>
            <div className="mt-0.5 text-[11px] text-muted">{data.autopilot.automated} automated · {data.autopilot.escalated} escalated · {data.autopilot.minutesSaved} minutes saved</div>
          </div>
        </Card>
      </div>

      <Card className="mt-4 overflow-hidden">
        <div className="border-b border-line px-5 py-4">
          <h2 className="section-title">Money at a glance</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">Figures reconcile to the payment register and reserve ledger</p>
        </div>
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          {[
            ['Paid to policyholders', money(data.totals.paid)],
            ['Reserves currently held', money(data.totals.reserve)],
            ['Expected recoveries', money(data.totals.recoveries)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-line p-4">
              <div className="text-[10.5px] uppercase tracking-wide text-muted">{label}</div>
              <div className="mt-1 font-display text-xl font-semibold">{value}</div>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}
