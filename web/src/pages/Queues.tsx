import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Inbox } from 'lucide-react';
import { Api, ApiError, type QueueRow } from '../lib/api';
import { withInlineErrors } from '../lib/report';
import { Badge, Card, Empty, Notice, PageHeader, Spinner, Tabs } from '../components/ui';
import { dateShort, money, relative, slaLabel, statusTone } from '../lib/format';

const QUEUES = [
  { key: 'intake', label: 'Intake', hint: 'FNOL acknowledgement and coverage verification' },
  { key: 'documents', label: 'Documents', hint: 'Review queue, missing artifacts, OCR checks' },
  { key: 'reserves', label: 'Reserves', hint: 'Adjuster reserves above authority' },
  { key: 'compliance', label: 'Compliance', hint: 'Fraud flags, holds and clears' },
  { key: 'payments', label: 'Payments', hint: 'Payee verification and issuance' },
  { key: 'closure', label: 'Closure', hint: 'Settlement approvals and closure requests' },
  { key: 'assignment', label: 'Assignment', hint: 'Claims waiting for an adjuster' },
];

export default function Queues() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('intake');
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (queue: string) => {
    setLoading(true);
    try {
      const res = await withInlineErrors(() => Api.queue(queue));
      setRows(res.data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the queue');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(tab);
  }, [tab, load]);

  const active = QUEUES.find((queue) => queue.key === tab);

  return (
    <>
      <PageHeader
        eyebrow="Work management"
        title="Work queues"
        subtitle="Role-scoped queues. A row only appears here when this stage is waiting on the queue's owner."
      />

      <Tabs items={QUEUES.map((queue) => ({ key: queue.key, label: queue.label }))} value={tab} onChange={setTab} className="mb-3" />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
          <div>
            <h2 className="section-title">{active?.label} queue</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">{active?.hint}</p>
          </div>
          <span className="chip">{rows.length} waiting</span>
        </div>

        {error && <div className="p-4"><Notice tone="rose">{error}</Notice></div>}
        {loading ? (
          <Spinner label="Loading queue" />
        ) : rows.length === 0 ? (
          <Empty icon={Inbox} title="Queue is clear" hint="Nothing at this stage needs your role right now." />
        ) : (
          <div className="table-wrap">
            <table className="w-full min-w-[860px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">Claim</th>
                  <th className="th">Policyholder</th>
                  <th className="th">Stage / status</th>
                  <th className="th">SLA</th>
                  <th className="th">Owner</th>
                  <th className="th">Age</th>
                  <th className="th text-right">Amount</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => (
                  <tr key={row.id} className="cursor-pointer transition hover:bg-canvas/60" onClick={() => navigate(`/claims/${row.id}`)}>
                    <td className="td whitespace-nowrap font-semibold">{row.number}</td>
                    <td className="td">
                      <div className="font-medium">{row.clientName}</div>
                      <div className="text-[11px] text-muted">{row.claimType}</div>
                    </td>
                    <td className="td"><Badge tone={statusTone(row.status)}>{row.statusLabel}</Badge></td>
                    <td className="td">
                      <span className={`text-[12px] font-semibold ${row.sla.breached ? 'text-rose-600' : 'text-muted'}`}>{slaLabel(row.sla.remainingHours)}</span>
                    </td>
                    <td className="td text-[12.5px] text-muted">{row.adjuster ?? 'Unassigned'}</td>
                    <td className="td text-[12px] text-muted">{relative(row.reportedAt)}</td>
                    <td className="td text-right font-semibold">{money(row.amountClaimed)}</td>
                    <td className="td text-right"><ChevronRight size={15} className="ml-auto text-muted" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-line px-4 py-3 text-[11.5px] text-muted">
              Last refreshed {dateShort(new Date().toISOString())} · queues are derived from claim status and role scope
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
