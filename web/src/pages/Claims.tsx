import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, Filter, FolderOpen, Search, SlidersHorizontal } from 'lucide-react';
import { Api, ApiError, type ClaimSummary } from '../lib/api';
import { useSession } from '../lib/session';
import { withInlineErrors } from '../lib/report';
import { Badge, Card, Empty, Notice, PageHeader, Spinner } from '../components/ui';
import { dateShort, money, slaLabel, statusTone, titleCase } from '../lib/format';

const FILTERS = [
  { key: '', label: 'All' },
  { key: 'SUBMITTED', label: 'Submitted' },
  { key: 'DOCUMENTS_REQUIRED,DOCUMENT_REVIEW', label: 'Documents' },
  { key: 'INVESTIGATION,ADJUSTER_ASSIGNMENT', label: 'Investigation' },
  { key: 'RESERVE_APPROVAL', label: 'Reserve' },
  { key: 'COMPLIANCE_REVIEW,SETTLEMENT_APPROVAL', label: 'Approvals' },
  { key: 'PAYMENT_PENDING,PAYMENT_FAILED', label: 'Payment' },
  { key: 'CLOSED,PAID,REJECTED', label: 'Closed' },
];

const STATUS_OPTIONS = [
  'SUBMITTED', 'POLICY_VERIFICATION', 'DOCUMENTS_REQUIRED', 'DOCUMENT_REVIEW', 'ADJUSTER_ASSIGNMENT',
  'INVESTIGATION', 'RESERVE_APPROVAL', 'COMPLIANCE_REVIEW', 'SETTLEMENT_APPROVAL', 'PAYMENT_PENDING',
  'PAYMENT_FAILED', 'PAID', 'CLOSED', 'REJECTED', 'ON_HOLD',
];

export default function Claims() {
  const navigate = useNavigate();
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<ClaimSummary[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [status, setStatus] = useState('');
  const [segment, setSegment] = useState('');
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const query = params.get('q') ?? '';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const search = new URLSearchParams();
      if (status) search.set('status', status);
      if (segment) search.set('segment', segment);
      if (query) search.set('q', query);
      search.set('pageSize', '100');
      const res = await withInlineErrors(() => Api.claims(`?${search.toString()}`));
      setRows(res.data);
      setCounts(res.counts);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load claims');
    } finally {
      setLoading(false);
    }
  }, [status, segment, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const next = new URLSearchParams(params);
    if (search.trim()) next.set('q', search.trim());
    else next.delete('q');
    setParams(next, { replace: true });
  };

  const totalOpen = Object.entries(counts)
    .filter(([key]) => !['CLOSED', 'REJECTED'].includes(key))
    .reduce((sum, [, value]) => sum + value, 0);

  return (
    <>
      <PageHeader
        eyebrow="Claims"
        title="All claims"
        subtitle={`${totalOpen} open across all stages. Every row carries an owner, a due state and an audit trail.`}
        actions={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2">
              <Search size={15} className="text-muted" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Claim, customer, type"
                className="w-40 bg-transparent text-[13px] outline-none sm:w-52"
              />
            </div>
            <button type="submit" className="btn-ghost">Search</button>
          </form>
        }
      />

      {error && <Notice tone="rose">{error}</Notice>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((filter) => (
          <button
            key={filter.key}
            type="button"
            onClick={() => setStatus(filter.key)}
            className={status === filter.key ? 'chip-active' : 'chip'}
          >
            {filter.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12px] text-muted">
            <SlidersHorizontal size={13} />
            <select value={segment} onChange={(event) => setSegment(event.target.value)} className="bg-transparent text-[12px] font-medium text-ink outline-none">
              <option value="">All segments</option>
              <option value="personal">Personal</option>
              <option value="commercial">Commercial</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12px] text-muted">
            <Filter size={13} />
            <select value={status.includes(',') ? '' : status} onChange={(event) => setStatus(event.target.value)} className="bg-transparent text-[12px] font-medium text-ink outline-none">
              <option value="">Every status</option>
              {STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>{titleCase(option)}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <Spinner label="Loading claim register" />
        ) : rows.length === 0 ? (
          <Empty icon={FolderOpen} title="No claims match" hint="Adjust the filters above, or file a claim from the policyholder portal." />
        ) : (
          <>
            <div className="table-wrap">
              <table className="w-full min-w-[960px]">
                <thead className="bg-canvas/60">
                  <tr>
                    <th className="th">Claim</th>
                    <th className="th">Policyholder</th>
                    <th className="th">Cover</th>
                    <th className="th">Status</th>
                    {user?.role !== 'CLIENT' && <th className="th">Fraud</th>}
                    <th className="th">Owner</th>
                    <th className="th">SLA</th>
                    <th className="th text-right">Claimed</th>
                    <th className="th text-right">Reserve</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((claim) => (
                    <tr key={claim.id} className="cursor-pointer transition hover:bg-canvas/60" onClick={() => navigate(`/claims/${claim.id}`)}>
                      <td className="td">
                        <div className="whitespace-nowrap font-semibold">{claim.number}</div>
                        <div className="whitespace-nowrap text-[11px] text-muted">FNOL {dateShort(claim.reportedAt)}</div>
                      </td>
                      <td className="td">
                        <div className="font-medium">{claim.clientName}</div>
                        <div className="text-[11px] text-muted">{claim.claimType} · {titleCase(claim.segment)}</div>
                      </td>
                      <td className="td"><Badge tone={claim.severity === 'High' ? 'rose' : claim.severity === 'Medium' ? 'amber' : 'slate'}>{claim.severity}</Badge></td>
                      <td className="td"><Badge tone={statusTone(claim.status)}>{claim.statusLabel}</Badge></td>
                      {user?.role !== 'CLIENT' && (
                        <td className="td">
                          {typeof claim.fraudScore === 'number' ? (
                            <span className={`text-[12px] font-semibold ${claim.fraudScore >= 60 ? 'text-rose-600' : claim.fraudScore >= 30 ? 'text-amber-600' : 'text-muted'}`}>
                              {claim.fraudScore} · {claim.fraudBand}
                            </span>
                          ) : '—'}
                        </td>
                      )}
                      <td className="td text-[12.5px] text-muted">{claim.adjuster ?? 'Queue'}</td>
                      <td className="td">
                        <span className={`text-[12px] font-semibold ${claim.sla.breached ? 'text-rose-600' : claim.sla.remainingHours < 24 ? 'text-amber-600' : 'text-muted'}`}>
                          {slaLabel(claim.sla.remainingHours)}
                        </span>
                      </td>
                      <td className="td text-right font-semibold">{money(claim.amountClaimed)}</td>
                      <td className="td text-right text-muted">{claim.reserve ? money(claim.reserve) : '—'}</td>
                      <td className="td text-right"><ChevronRight size={15} className="ml-auto text-muted" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-[11.5px] text-muted">
              <span>Showing {rows.length} claim{rows.length === 1 ? '' : 's'}</span>
              <span>Sorted by most recent FNOL · page size 100</span>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
