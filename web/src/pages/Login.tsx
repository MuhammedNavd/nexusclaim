import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Gauge, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Api, ApiError, type Role } from '../lib/api';
import { useSession } from '../lib/session';
import { withInlineErrors } from '../lib/report';
import { Notice } from '../components/ui';

const ROLE_LABEL: Record<Role, string> = {
  CLAIMS_OPS_MANAGER: 'Claims Ops Manager',
  OPS_MANAGER: 'Claims Manager',
  ADJUSTER: 'Adjuster',
  DOCUMENT_REVIEWER: 'Document Reviewer',
  PAYMENT_OPERATOR: 'Payment Operator',
  DATA_ENGINEER: 'Data Engineer',
  COMPLIANCE: 'Compliance & Security',
  CLIENT: 'Policyholder',
};

const DEMO_PASSWORD = 'Nexus@2026';

export default function Login() {
  const { login, user } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('aisha.rahman@harborpoint.example');
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<{ email: string; name: string; role: Role; title: string }[]>([]);

  useEffect(() => {
    // Optional convenience list: production disables it, and the page already
    // says so, so a failure here must not raise a pop-up.
    withInlineErrors(() => Api.demoAccounts())
      .then((res) => setAccounts(res.accounts))
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    if (user) navigate(user.role === 'CLIENT' ? '/portal' : '/', { replace: true });
  }, [user, navigate]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const signedIn = await withInlineErrors(() => login(email, password));
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from ?? (signedIn.role === 'CLIENT' ? '/portal' : '/'), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  };

  const pick = (account: { email: string }) => {
    setEmail(account.email);
    setPassword(DEMO_PASSWORD);
    setError(null);
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-[linear-gradient(160deg,#4b2378_0%,#2f1c5c_45%,#171434_100%)] p-10 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
        <div className="pointer-events-none absolute -left-20 top-24 size-72 rounded-full bg-fuchsia-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -right-16 bottom-10 size-80 rounded-full bg-indigo-500/25 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-2xl bg-white/12 ring-1 ring-white/20">
            <Gauge size={20} />
          </span>
          <div>
            <div className="font-display text-lg font-semibold leading-tight">NexusClaim</div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-white/50">Claims operations hub</div>
          </div>
        </div>

        <div className="relative mt-auto max-w-lg">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-white/45">HarborPoint General Insurance</p>
          <h1 className="mt-3 font-display text-[34px] font-semibold leading-[1.15] tracking-tight">
            Every open claim, one owner, one due date, one audit trail.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/60">
            Nine lifecycle stages, eight staff roles and a policyholder portal — with Beacon AI advising and people deciding.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {[
              ['Beacon AI', 'Local rules & vision — ₹0 per run'],
              ['Separation of duties', 'Enforced by API and database'],
              ['Privacy by design', 'Consent, minimisation, DSR'],
              ['Hash-chained audit', 'Verifiable on demand'],
            ].map(([title, body]) => (
              <div key={title} className="rounded-2xl bg-white/8 p-3.5 ring-1 ring-white/10">
                <div className="text-[12px] font-semibold">{title}</div>
                <div className="mt-0.5 text-[11px] leading-snug text-white/55">{body}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative mt-10 flex items-center gap-2 text-[11px] text-white/40">
          <ShieldCheck size={14} className="text-emerald-300" /> DPDP · GDPR-aligned · audit-ready
        </div>
      </div>

      <div className="flex min-h-screen flex-col justify-center bg-canvas px-5 py-10 sm:px-10">
        <div className="mx-auto w-full max-w-[420px]">
          <div className="mb-7 lg:hidden">
            <div className="flex items-center gap-2.5">
              <span className="grid size-10 place-items-center rounded-2xl bg-[linear-gradient(160deg,#4b2378,#1b1740)] text-white">
                <Gauge size={19} />
              </span>
              <div>
                <div className="font-display text-base font-semibold">NexusClaim</div>
                <div className="text-[10px] uppercase tracking-[0.18em] text-muted">Claims hub</div>
              </div>
            </div>
          </div>

          <h2 className="text-[26px] font-semibold tracking-tight">Sign in</h2>
          <p className="mt-1 text-sm text-muted">Staff and policyholders use the same door; the role decides what is visible.</p>

          {error && <div className="mt-5"><Notice tone="rose">{error}</Notice></div>}

          <form onSubmit={submit} className="mt-5 space-y-4">
            <label className="block">
              <span className="label">Work email</span>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
            </label>
            <label className="block">
              <span className="label">Password</span>
              <span className="relative block">
                <input
                  className="input pr-10"
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </span>
            </label>

            <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
              {busy ? 'Signing in…' : <>Sign in <ArrowRight size={16} /></>}
            </button>
          </form>

          <div className="mt-7">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Demo accounts</span>
              <span className="flex items-center gap-1 text-[10.5px] text-muted"><LockKeyhole size={11} /> password {DEMO_PASSWORD}</span>
            </div>
            <div className="grid max-h-[228px] gap-1.5 overflow-y-auto pr-1">
              {accounts.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  onClick={() => pick(account)}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition ${
                    email === account.email ? 'border-brand bg-brand-soft' : 'border-line bg-white hover:border-brand/40'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-semibold">{account.name}</span>
                    <span className="block truncate text-[10.5px] text-muted">{ROLE_LABEL[account.role]}</span>
                  </span>
                  <ArrowRight size={13} className="shrink-0 text-muted" />
                </button>
              ))}
              {accounts.length === 0 && <p className="rounded-xl border border-dashed border-line p-3 text-[11px] text-muted">Demo directory appears when the API is running in development.</p>}
            </div>
          </div>

          <p className="mt-6 text-[10.5px] leading-relaxed text-muted">
            Reference build: sessions use a short-lived bearer token held in session storage. Production issues httpOnly, Secure, SameSite cookies and enforces MFA for privileged roles.
          </p>
        </div>
      </div>
    </div>
  );
}
