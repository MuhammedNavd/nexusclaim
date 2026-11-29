import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, CircleAlert, RefreshCw, Wallet } from 'lucide-react';
import { Api, ApiError, type ClaimDetail, type Payment, type PaymentBlock } from '../lib/api';
import { useSession } from '../lib/session';
import { Badge, Card, Empty, Notice, PageHeader, Spinner, StatCard } from '../components/ui';
import { compactMoney, dateShort, money, titleCase } from '../lib/format';

type Row = { claim: ClaimDetail; payment: Payment };
type BlockRow = { claim: ClaimDetail; block: PaymentBlock };

export default function Payments() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [claims, setClaims] = useState<ClaimDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'green' | 'rose'; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await Api.claims('?status=PAYMENT_PENDING,PAYMENT_FAILED,PAID,CLOSED,SETTLEMENT_APPROVAL&pageSize=100');
      const details = await Promise.all(list.data.map((row) => Api.claim(row.id)));
      setClaims(details);
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not load payments' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const payments: Row[] = claims.flatMap((claim) => claim.payments.map((payment) => ({ claim, payment })));
  const blocks: BlockRow[] = claims.flatMap((claim) => claim.blocks.filter((block) => !block.resolvedAt).map((block) => ({ claim, block })));
  const paid = payments.filter((row) => row.payment.status === 'PAID');
  const failed = payments.filter((row) => row.payment.status === 'FAILED');
  const pending = claims.filter((claim) => ['PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(claim.status));
  const reconciled = paid.filter((row) => row.payment.reconciled).length;

  const reconcile = async (payment: Payment) => {
    setBusy(payment.id);
    try {
      await Api.reconcile(payment.id);
      setNotice({ tone: 'green', message: `${payment.reference} reconciled.` });
      await load();
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Reconciliation failed' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Money"
        title="Payments"
        subtitle="Payee verification, payment blocks, issuance through the simulated adapter, and reconciliation."
        actions={<button type="button" className="btn-ghost" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>}
      />

      {notice && <Notice tone={notice.tone} onClose={() => setNotice(null)}>{notice.message}</Notice>}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Paid to date" value={compactMoney(paid.reduce((sum, row) => sum + row.payment.amount, 0))} icon={Wallet} tone="green" hint="simulated settlement" />
        <StatCard label="Awaiting release" value={pending.length} icon={Banknote} tone="amber" hint="payee + approvals required" />
        <StatCard label="Failed attempts" value={failed.length} icon={CircleAlert} tone="rose" hint="retry after correction" />
        <StatCard label="Reconciled" value={`${paid.length ? Math.round((reconciled / paid.length) * 100) : 0}%`} icon={RefreshCw} tone="violet" hint={`${reconciled} of ${paid.length} payments`} />
      </div>

      {blocks.length > 0 && (
        <Card className="mt-4 border-rose-200 p-4">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-rose-700"><CircleAlert size={15} /> Open payment blocks</h2>
          <div className="mt-2 space-y-2">
            {blocks.map(({ claim, block }) => (
              <div key={block.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2">
                <div>
                  <div className="text-[12.5px] font-semibold">{claim.number} · {block.reason}</div>
                  <div className="text-[10.5px] text-rose-700/80">Opened {dateShort(block.openedAt)} · owner {block.owner}</div>
                </div>
                <div className="flex gap-2">
                  {can('payment:issue') && (
                    <button
                      type="button"
                      className="btn-ghost btn-xs"
                      disabled={busy !== null}
                      onClick={async () => {
                        setBusy(block.id);
                        try {
                          await Api.resolveBlock(claim.id, block.id);
                          setNotice({ tone: 'green', message: 'Block resolved; the payment can be retried.' });
                          await load();
                        } catch (err) {
                          setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not resolve' });
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      Resolve
                    </button>
                  )}
                  <button type="button" className="btn-ghost btn-xs" onClick={() => navigate(`/claims/${claim.id}`)}>Open</button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="mt-4 overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div>
            <h2 className="section-title">Payment register</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">The settlement approver can never issue the payment</p>
          </div>
          <span className="chip">{payments.length} records</span>
        </div>
        {loading ? (
          <Spinner label="Loading payments" />
        ) : payments.length === 0 ? (
          <Empty icon={Banknote} title="No payments yet" hint="Payments appear after a settlement is approved and released to payment." />
        ) : (
          <div className="table-wrap">
            <table className="w-full min-w-[860px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">Reference</th>
                  <th className="th">Claim</th>
                  <th className="th">Payee state</th>
                  <th className="th">Status</th>
                  <th className="th">Issued</th>
                  <th className="th text-right">Amount</th>
                  <th className="th text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {payments.map(({ claim, payment }) => (
                  <tr key={payment.id} className="hover:bg-canvas/60">
                    <td className="td font-semibold">{payment.reference}</td>
                    <td className="td">
                      <button type="button" className="font-medium text-brand hover:underline" onClick={() => navigate(`/claims/${claim.id}`)}>
                        {claim.number}
                      </button>
                      <div className="text-[11px] text-muted">{claim.clientName}</div>
                    </td>
                    <td className="td">
                      <Badge tone={claim.payee.verified ? 'green' : 'amber'}>{claim.payee.verified ? 'Verified' : 'Unverified'}</Badge>
                      <div className="mt-1 text-[10.5px] text-muted">{claim.payee.bankMasked}</div>
                    </td>
                    <td className="td"><Badge tone={payment.status === 'PAID' ? 'green' : payment.status === 'FAILED' ? 'rose' : 'amber'}>{payment.status}</Badge></td>
                    <td className="td text-[12px] text-muted">{payment.issuedAt ? dateShort(payment.issuedAt) : '—'}<div className="text-[10.5px]">{payment.issuedBy ?? ''}</div></td>
                    <td className="td text-right font-semibold">{money(payment.amount)}</td>
                    <td className="td text-right">
                      {payment.status === 'PAID' && !payment.reconciled && can('payment:issue') ? (
                        <button type="button" className="btn-ghost btn-xs" disabled={busy !== null} onClick={() => void reconcile(payment)}>
                          Reconcile
                        </button>
                      ) : payment.status === 'FAILED' ? (
                        <button type="button" className="btn-ghost btn-xs" onClick={() => navigate(`/claims/${claim.id}`)}>Retry</button>
                      ) : (
                        <span className="text-[11px] text-muted">{payment.reconciled ? 'Reconciled' : titleCase(claim.status)}</span>
                      )}
                    </td>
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
