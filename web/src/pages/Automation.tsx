import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, Cpu, Gauge, Play, ShieldCheck, Sparkles, Timer } from 'lucide-react';
import { Api, ApiError, type AutopilotAction } from '../lib/api';
import { useSession } from '../lib/session';
import { Badge, Card, Empty, Notice, PageHeader, Progress, Spinner, StatCard, Toggle } from '../components/ui';
import { relative, titleCase } from '../lib/format';

export default function Automation() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof Api.automationStatus>> | null>(null);
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof Api.automationSummary>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'green' | 'rose' | 'violet'; message: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [statusRes, summaryRes] = await Promise.all([Api.automationStatus(), Api.automationSummary()]);
      setStatus(statusRes);
      setSummary(summaryRes);
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not load automation state' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sweep = async () => {
    setBusy(true);
    try {
      const res = await Api.sweep();
      const total = res.result.intake + res.result.documents + res.result.routing + res.result.precomputed;
      setNotice({ tone: 'green', message: `Sweep complete: ${total} routine steps automated, ${res.result.escalated} escalated to people.` });
      await load();
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Sweep failed' });
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (enabled: boolean) => {
    try {
      await Api.setAutopilot(enabled);
      setNotice({ tone: 'violet', message: `Auto-Pilot ${enabled ? 'enabled' : 'disabled'} by you. The switch is audited.` });
      await load();
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not switch Auto-Pilot' });
    }
  };

  if (loading) return <Spinner label="Reading Beacon state" />;
  const automation = summary?.summary;
  const actions: AutopilotAction[] = summary?.actions ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Intelligence"
        title="Beacon & Auto-Pilot"
        subtitle="A local rules-and-vision engine with no model download and no per-run cost. Agents advise; people decide."
        actions={
          can('autopilot:run') && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void sweep()}>
              <Play size={15} /> {busy ? 'Sweeping…' : 'Run Auto-Pilot sweep'}
            </button>
          )
        }
      />

      {notice && <Notice tone={notice.tone} onClose={() => setNotice(null)}>{notice.message}</Notice>}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Steps automated" value={automation?.automated ?? 0} icon={Sparkles} tone="violet" hint="human minutes replaced" />
        <StatCard label="Escalated to people" value={automation?.escalated ?? 0} icon={ShieldCheck} tone="amber" hint="fraud & exceptions" />
        <StatCard label="Straight-through rate" value={`${Math.round((automation?.straightThroughRate ?? 0) * 100)}%`} icon={Gauge} tone="green" hint="of what Auto-Pilot saw" />
        <StatCard label="Minutes saved" value={automation?.minutesSaved ?? 0} icon={Timer} tone="pink" hint="per-action weights" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-4">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="section-title">Control</h2>
              <p className="mt-0.5 text-[11.5px] text-muted">Service account · no roles · no password</p>
            </div>
            <Badge tone={status?.autopilot.enabled ? 'green' : 'rose'}>{status?.autopilot.enabled ? 'Enabled' : 'Off'}</Badge>
          </div>
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-line p-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium">Auto-Pilot</span>
                <Toggle checked={Boolean(status?.autopilot.enabled)} onChange={(next) => void toggle(next)} disabled={!can('autopilot:switch')} label="" />
              </div>
              <p className="mt-1 text-[10.5px] text-muted">
                {can('autopilot:switch') ? 'Switching is audited and reversible at any time.' : 'Only a Claims Manager or Compliance can switch this.'}
              </p>
            </div>
            <div className="rounded-xl bg-canvas p-3">
              <div className="text-[10.5px] uppercase tracking-wide text-muted">Provider</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold"><Cpu size={14} /> Beacon (local)</div>
              <div className="mt-1 text-[10.5px] text-muted">No network calls · no model file · ₹0 per run</div>
            </div>
            <div className="rounded-xl bg-canvas p-3">
              <div className="text-[10.5px] uppercase tracking-wide text-muted">Last sweep</div>
              <div className="mt-0.5 text-[13px] font-semibold">{automation?.lastRunAt ? relative(automation.lastRunAt) : 'Never'}</div>
              <div className="mt-1 text-[10.5px] text-muted">{status?.autopilot.lastActor ?? '—'}</div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-muted">Human review load left</span>
                <span className="font-semibold">{automation?.escalated ?? 0}</span>
              </div>
              <Progress value={Math.min(100, (automation?.escalated ?? 0) * 6)} tone="amber" />
            </div>
          </div>
        </Card>

        <Card className="p-5 lg:col-span-8">
          <h2 className="section-title">Agent catalogue</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">Eight agents behind one contract: versioned prompt, JSON schema, confidence, human decision.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {status?.agents.map((agent) => (
              <div key={agent.key} className="rounded-xl border border-line p-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[12.5px] font-semibold"><Bot size={13} className="text-brand" /> {agent.label}</span>
                  <span className="text-[10px] text-muted">{agent.version}</span>
                </div>
                <div className="mt-1 text-[10.5px] text-muted">Stage {agent.stage} · advisory only</div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="mt-4 overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div>
            <h2 className="section-title">Auto-Pilot actions</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">Append-only log; each row names the stage and the claim</p>
          </div>
          <span className="chip">{actions.length} logged</span>
        </div>
        {actions.length === 0 ? (
          <Empty icon={Sparkles} title="No Auto-Pilot actions yet" hint="Run a sweep to let Beacon handle routine intake, document and routing steps." />
        ) : (
          <div className="table-wrap">
            <table className="w-full min-w-[720px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">Claim</th>
                  <th className="th">Stage</th>
                  <th className="th">Action</th>
                  <th className="th">Actor</th>
                  <th className="th">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {actions.map((action, index) => (
                  <tr key={`${action.claimNumber}-${index}`} className="cursor-pointer hover:bg-canvas/60" onClick={() => navigate(`/claims/${action.claimId}`)}>
                    <td className="td font-semibold">{action.claimNumber}</td>
                    <td className="td"><Badge tone="violet">{titleCase(action.stage)}</Badge></td>
                    <td className="td text-[12.5px]">{action.action}</td>
                    <td className="td text-[11.5px] text-muted">{action.actor === 'AGENT' ? 'Beacon Auto-Pilot' : action.actor}</td>
                    <td className="td text-[11.5px] text-muted">{relative(action.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
