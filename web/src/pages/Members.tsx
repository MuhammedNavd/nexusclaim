import { useCallback, useEffect, useState } from 'react';
import { Download, Search, ShieldCheck, UserRound } from 'lucide-react';
import { Api, ApiError, downloadCustomersCsv, type User } from '../lib/api';
import { useSession } from '../lib/session';
import { Badge, Card, Empty, Notice, PageHeader, Spinner } from '../components/ui';

type Customer = User & {
  claims: number;
  policies: number;
  consents: { purpose: string; granted: boolean }[];
  possibleDuplicate: boolean;
};

export default function Members() {
  const { can } = useSession();
  const [rows, setRows] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'green' | 'rose'; message: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await Api.customers();
      setRows(res.data);
    } catch (err) {
      setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Could not load customer records' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = rows.filter((row) => `${row.name} ${row.email} ${row.city ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const marketingOff = rows.filter((row) => row.consents.some((consent) => consent.purpose === 'marketing' && !consent.granted)).length;

  return (
    <>
      <PageHeader
        eyebrow="Network"
        title="Customer records"
        subtitle="One record per person, purpose-bound consent, and a data-subject export that Compliance can run on request."
        actions={
          can('customer:export') && (
            <button
              type="button"
              className="btn-primary"
              onClick={async () => {
                try {
                  await downloadCustomersCsv();
                  setNotice({ tone: 'green', message: 'Export generated. Every DSR export is logged in the audit trail.' });
                } catch (err) {
                  setNotice({ tone: 'rose', message: err instanceof ApiError ? err.message : 'Export failed' });
                }
              }}
            >
              <Download size={15} /> Export DSR (CSV)
            </button>
          )
        }
      />

      {notice && <Notice tone={notice.tone} onClose={() => setNotice(null)}>{notice.message}</Notice>}

      <div className="mb-4 grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        {[
          ['Customers', rows.length],
          ['With claims', rows.filter((row) => row.claims > 0).length],
          ['Marketing withdrawn', marketingOff],
          ['Duplicate flags', rows.filter((row) => row.possibleDuplicate).length],
        ].map(([label, value]) => (
          <Card key={String(label)} className="p-4">
            <div className="text-[10.5px] uppercase tracking-wide text-muted">{label}</div>
            <div className="mt-1 font-display text-xl font-semibold">{value}</div>
          </Card>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
          <div>
            <h2 className="section-title">Directory</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">Contacts are encrypted at rest; only Compliance can read or export them.</p>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2">
            <Search size={14} className="text-muted" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, email, city" className="w-44 bg-transparent text-[12.5px] outline-none" />
          </div>
        </div>

        {loading ? (
          <Spinner label="Loading customers" />
        ) : filtered.length === 0 ? (
          <Empty icon={UserRound} title="No matches" hint="Try a different name or city." />
        ) : (
          <div className="table-wrap">
            <table className="w-full min-w-[880px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">Customer</th>
                  <th className="th">City</th>
                  <th className="th text-center">Policies</th>
                  <th className="th text-center">Claims</th>
                  <th className="th">Consent</th>
                  <th className="th">Data quality</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/60">
                    <td className="td">
                      <div className="font-medium">{row.name}</div>
                      <div className="text-[11px] text-muted">{row.email}</div>
                    </td>
                    <td className="td text-[12.5px] text-muted">{row.city ?? '—'}</td>
                    <td className="td text-center">{row.policies}</td>
                    <td className="td text-center">{row.claims}</td>
                    <td className="td">
                      <div className="flex flex-wrap gap-1">
                        {row.consents.length === 0 && <span className="text-[11px] text-muted">No records</span>}
                        {row.consents.map((consent) => (
                          <Badge key={consent.purpose} tone={consent.granted ? 'green' : 'slate'}>
                            {consent.purpose.replace(/_/g, ' ')}{consent.granted ? '' : ' · off'}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="td">
                      {row.possibleDuplicate ? (
                        <Badge tone="amber">Possible duplicate</Badge>
                      ) : (
                        <span className="flex items-center gap-1 text-[11.5px] text-muted"><ShieldCheck size={12} className="text-emerald-500" /> Clean</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-line px-4 py-3 text-[11.5px] text-muted">
              {filtered.length} of {rows.length} records · minimised fields only · access is audited
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
