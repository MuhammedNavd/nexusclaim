import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Gauge, LockKeyhole, ShieldCheck, UserPlus } from 'lucide-react';
import { Api, ApiError, type Role } from '../lib/api';
import { consumeSignOutReason, SESSION_EXPIRED, useSession } from '../lib/session';
import { withInlineErrors } from '../lib/report';
import { Notice } from '../components/ui';

const ROLE_LABEL: Record<Role, string> = {
  SUPER_ADMIN: 'Super Admin',
  CLAIMS_OPS_MANAGER: 'Claims Ops Manager',
  OPS_MANAGER: 'Claims Manager',
  ADJUSTER: 'Adjuster',
  DOCUMENT_REVIEWER: 'Document Reviewer',
  PAYMENT_OPERATOR: 'Payment Operator',
  DATA_ENGINEER: 'Data Engineer',
  COMPLIANCE: 'Compliance & Security',
  CLIENT: 'Policyholder',
};

const STAFF_ROLES = [
  'CLAIMS_OPS_MANAGER', 'OPS_MANAGER', 'ADJUSTER', 'DOCUMENT_REVIEWER',
  'PAYMENT_OPERATOR', 'DATA_ENGINEER', 'COMPLIANCE',
] as const;

const DEMO_PASSWORD = 'Nexus@2026';

type Mode = 'signin' | 'signup';

export default function Login() {
  const { login, register, user, idleTimeoutMinutes } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>('signin');
  // Set when the idle timeout signed the user out, so the reason is not a mystery.
  const [signOutReason] = useState(() => consumeSignOutReason());
  const notice = signOutReason === SESSION_EXPIRED
    ? `You were signed out after ${idleTimeoutMinutes} minutes without activity. Sign in again to continue.`
    : signOutReason;

  // Sign in
  const [identifier, setIdentifier] = useState('aisha.rahman@harborpoint.example');
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<{ email: string; name: string; role: Role; title: string }[]>([]);

  // Create account
  const [signup, setSignup] = useState({
    name: '',
    email: '',
    username: '',
    password: '',
    confirm: '',
    accountType: 'CLIENT' as 'CLIENT' | 'STAFF',
    role: 'ADJUSTER' as string,
  });
  const [signupError, setSignupError] = useState<string | null>(null);
  const [signupBusy, setSignupBusy] = useState(false);
  const [pending, setPending] = useState<{ message: string; role: string } | null>(null);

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
      const signedIn = await withInlineErrors(() => login(identifier, password));
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from ?? (signedIn.role === 'CLIENT' ? '/portal' : '/'), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  };

  const createAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setSignupError(null);
    if (signup.password !== signup.confirm) {
      setSignupError('The two passwords do not match');
      return;
    }
    setSignupBusy(true);
    try {
      const result = await withInlineErrors(() => register({
        name: signup.name.trim(),
        email: signup.email.trim(),
        username: signup.username.trim() || undefined,
        password: signup.password,
        accountType: signup.accountType,
        role: signup.accountType === 'STAFF' ? signup.role : undefined,
      }));
      if (result.pending) {
        setPending({ message: result.message, role: ROLE_LABEL[result.user.role] });
        setSignup({ name: '', email: '', username: '', password: '', confirm: '', accountType: 'CLIENT', role: 'ADJUSTER' });
        return;
      }
      navigate(result.user.role === 'CLIENT' ? '/portal' : '/', { replace: true });
    } catch (err) {
      setSignupError(err instanceof ApiError ? err.message : 'Could not create the account');
    } finally {
      setSignupBusy(false);
    }
  };

  const pick = (account: { email: string }) => {
    setIdentifier(account.email);
    setPassword(DEMO_PASSWORD);
    setError(null);
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setSignupError(null);
    setPending(null);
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
        <div className="mx-auto w-full max-w-[440px]">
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

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-white p-1 ring-1 ring-line">
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className={`rounded-lg px-3 py-2 text-[13px] font-semibold transition ${mode === 'signin' ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`rounded-lg px-3 py-2 text-[13px] font-semibold transition ${mode === 'signup' ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}
            >
              Create account
            </button>
          </div>

          {mode === 'signin' && (
            <>
              <h2 className="text-[26px] font-semibold tracking-tight">Sign in</h2>
              <p className="mt-1 text-sm text-muted">Staff and policyholders use the same door; the role decides what is visible.</p>

              {notice && <div className="mt-5"><Notice tone="amber">{notice}</Notice></div>}
              {error && <div className="mt-5"><Notice tone="rose">{error}</Notice></div>}

              <form onSubmit={submit} className="mt-5 space-y-4">
                <label className="block">
                  <span className="label">Email or username</span>
                  <input
                    className="input"
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    placeholder="you@company.example or your.username"
                    required
                  />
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
                <div className="grid max-h-[220px] gap-1.5 overflow-y-auto pr-1">
                  {accounts.map((account) => (
                    <button
                      key={account.email}
                      type="button"
                      onClick={() => pick(account)}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition ${
                        identifier === account.email ? 'border-brand bg-brand-soft' : 'border-line bg-white hover:border-brand/40'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] font-semibold">{account.name}</span>
                        <span className="block truncate text-[10.5px] text-muted">{ROLE_LABEL[account.role] ?? account.role}</span>
                      </span>
                      <ArrowRight size={13} className="shrink-0 text-muted" />
                    </button>
                  ))}
                  {accounts.length === 0 && <p className="rounded-xl border border-dashed border-line p-3 text-[11px] text-muted">Demo directory appears when the API is running in development.</p>}
                </div>
              </div>
            </>
          )}

          {mode === 'signup' && !pending && (
            <>
              <h2 className="text-[26px] font-semibold tracking-tight">Create account</h2>
              <p className="mt-1 text-sm text-muted">
                Policyholders get instant access to the portal. Staff access is requested here and activated by an administrator with the right role.
              </p>

              {signupError && <div className="mt-5"><Notice tone="rose">{signupError}</Notice></div>}

              <form onSubmit={createAccount} className="mt-5 space-y-3.5">
                <label className="block">
                  <span className="label">Full name</span>
                  <input className="input" value={signup.name} onChange={(e) => setSignup({ ...signup, name: e.target.value })} autoComplete="name" required minLength={2} />
                </label>
                <label className="block">
                  <span className="label">Email</span>
                  <input className="input" type="email" value={signup.email} onChange={(e) => setSignup({ ...signup, email: e.target.value })} autoComplete="email" required />
                </label>
                <label className="block">
                  <span className="label">Username <span className="font-normal text-muted">(optional)</span></span>
                  <input
                    className="input"
                    value={signup.username}
                    onChange={(e) => setSignup({ ...signup, username: e.target.value })}
                    autoComplete="username"
                    pattern="[A-Za-z0-9._-]{3,40}"
                    title="3–40 letters, numbers, dots, dashes or underscores"
                  />
                </label>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="label">Password</span>
                    <input className="input" type="password" value={signup.password} onChange={(e) => setSignup({ ...signup, password: e.target.value })} autoComplete="new-password" minLength={10} required />
                  </label>
                  <label className="block">
                    <span className="label">Confirm password</span>
                    <input className="input" type="password" value={signup.confirm} onChange={(e) => setSignup({ ...signup, confirm: e.target.value })} autoComplete="new-password" minLength={10} required />
                  </label>
                </div>
                <p className="-mt-1 text-[10.5px] text-muted">At least 10 characters. Passwords are stored as scrypt hashes, never as plain text.</p>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="label">Account type</span>
                    <select
                      className="input"
                      value={signup.accountType}
                      onChange={(e) => setSignup({ ...signup, accountType: e.target.value as 'CLIENT' | 'STAFF' })}
                    >
                      <option value="CLIENT">Policyholder</option>
                      <option value="STAFF">Claims staff</option>
                    </select>
                  </label>
                  {signup.accountType === 'STAFF' && (
                    <label className="block">
                      <span className="label">Requested role</span>
                      <select className="input" value={signup.role} onChange={(e) => setSignup({ ...signup, role: e.target.value })}>
                        {STAFF_ROLES.map((role) => (
                          <option key={role} value={role}>{ROLE_LABEL[role]}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {signup.accountType === 'STAFF' && (
                  <Notice tone="amber">
                    A staff account stays disabled until an administrator approves it in Administration → Users. Nobody can grant themselves claims access.
                  </Notice>
                )}

                <button type="submit" disabled={signupBusy} className="btn-primary w-full py-2.5">
                  {signupBusy ? 'Creating…' : <><UserPlus size={16} /> Create account</>}
                </button>
              </form>

              <button type="button" onClick={() => switchMode('signin')} className="mt-4 flex items-center gap-1.5 text-[12px] font-semibold text-brand">
                <ArrowLeft size={13} /> I already have an account
              </button>
            </>
          )}

          {mode === 'signup' && pending && (
            <div className="rounded-2xl border border-line bg-white p-6">
              <span className="grid size-11 place-items-center rounded-2xl bg-amber-50 text-amber-600">
                <LockKeyhole size={20} />
              </span>
              <h2 className="mt-4 text-[22px] font-semibold tracking-tight">Request submitted</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">{pending.message}</p>
              <div className="mt-4 rounded-xl bg-canvas p-3 text-[11.5px] leading-relaxed text-muted">
                Requested role: <span className="font-semibold text-ink">{pending.role}</span>. You will sign in with your email (or username) and the password you just chose, once an administrator enables the account.
              </div>
              <button type="button" onClick={() => switchMode('signin')} className="btn-primary mt-5 w-full py-2.5">
                Back to sign in <ArrowRight size={16} />
              </button>
            </div>
          )}

          <p className="mt-6 text-[10.5px] leading-relaxed text-muted">
            Reference build: sessions use a short-lived bearer token held in session storage, and end after {idleTimeoutMinutes} minutes without activity. Production issues httpOnly, Secure, SameSite cookies and enforces MFA for privileged roles.
          </p>
        </div>
      </div>
    </div>
  );
}
