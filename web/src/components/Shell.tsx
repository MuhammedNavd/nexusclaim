import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, ChevronDown, CreditCard, FolderOpen, Gauge, Inbox, LayoutDashboard, LogOut, Menu, Search,
  Settings2, ShieldCheck, Sparkles, Users, X, CheckSquare, Home, BarChart3, KeyRound, Monitor,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSession } from '../lib/session';
import { Api, ApiError, type ActiveSession } from '../lib/api';
import { Avatar, Badge, Field, Modal, Notice } from './ui';
import { relative } from '../lib/format';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission?: string;
  clientOnly?: boolean;
}

const NAV: { group: string | null; items: NavItem[] }[] = [
  { group: null, items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard }] },
  {
    group: 'Claims',
    items: [
      { to: '/claims', label: 'All claims', icon: FolderOpen },
      { to: '/queues', label: 'Work queues', icon: Inbox },
      { to: '/tasks', label: 'Tasks', icon: CheckSquare },
    ],
  },
  {
    group: 'Intelligence',
    items: [
      { to: '/automation', label: 'Beacon & Auto-Pilot', icon: Sparkles, permission: 'autopilot:view' },
      { to: '/payments', label: 'Payments', icon: CreditCard },
      { to: '/reports', label: 'Reports', icon: BarChart3, permission: 'report:read' },
    ],
  },
  {
    group: 'Network',
    items: [
      { to: '/members', label: 'Customers', icon: Users, permission: 'customer:read' },
      { to: '/compliance', label: 'Compliance', icon: ShieldCheck, permission: 'audit:read' },
      { to: '/admin', label: 'Administration', icon: Settings2, permission: 'users:manage' },
    ],
  },
  {
    group: 'Policyholder',
    items: [{ to: '/portal', label: 'My claims', icon: Home, clientOnly: true }],
  },
];

const ROLE_SHORT: Record<string, string> = {
  SUPER_ADMIN: 'Super admin',
  CLAIMS_OPS_MANAGER: 'Claims ops',
  OPS_MANAGER: 'Claims manager',
  ADJUSTER: 'Adjuster',
  DOCUMENT_REVIEWER: 'Doc reviewer',
  PAYMENT_OPERATOR: 'Payments',
  DATA_ENGINEER: 'Data',
  COMPLIANCE: 'Compliance',
  CLIENT: 'Policyholder',
};

/** "Chrome on Windows" — enough to recognise a device, not a fingerprint. */
function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = /Edg\//.test(userAgent) ? 'Edge'
    : /Chrome\//.test(userAgent) ? 'Chrome'
    : /Firefox\//.test(userAgent) ? 'Firefox'
    : /Safari\//.test(userAgent) ? 'Safari'
    : 'Browser';
  const system = /Windows/.test(userAgent) ? 'Windows'
    : /Android/.test(userAgent) ? 'Android'
    : /iPhone|iPad/.test(userAgent) ? 'iOS'
    : /Mac OS X|Macintosh/.test(userAgent) ? 'macOS'
    : /Linux/.test(userAgent) ? 'Linux'
    : '';
  return system ? `${browser} on ${system}` : browser;
}

const TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/claims': 'All claims',
  '/queues': 'Work queues',
  '/tasks': 'My tasks',
  '/automation': 'Beacon & Auto-Pilot',
  '/payments': 'Payments',
  '/reports': 'Reports',
  '/members': 'Customers',
  '/compliance': 'Compliance & audit',
  '/admin': 'Administration',
  '/portal': 'My claims',
};

export function Shell({ children }: { children: ReactNode }) {
  const { user, can, logout, idleTimeoutMinutes } = useSession();
  const [drawer, setDrawer] = useState(false);
  const [bell, setBell] = useState(false);
  const [notifications, setNotifications] = useState<{ id: string; title: string; body: string; read: boolean; at: string }[]>([]);
  const [search, setSearch] = useState('');
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwd, setPwd] = useState({ current: '', next: '', confirm: '' });
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ tone: 'green' | 'rose'; text: string } | null>(null);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const isClient = user?.role === 'CLIENT';
  const title = location.pathname.startsWith('/claims/') ? 'Claim workspace' : TITLES[location.pathname] ?? 'NexusClaim';

  useEffect(() => {
    setDrawer(false);
  }, [location.pathname]);

  const refreshNotifications = useCallback(() => {
    Api.notifications().then((res) => setNotifications(res.data)).catch(() => setNotifications([]));
  }, []);

  useEffect(() => {
    refreshNotifications();
    // Document, review and fraud notifications are raised by other roles, so the
    // bell polls while the tab is open instead of only on navigation.
    const timer = window.setInterval(refreshNotifications, 60000);
    return () => window.clearInterval(timer);
  }, [location.pathname, refreshNotifications]);

  const unread = notifications.filter((n) => !n.read).length;

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPwdFeedback(null);
    if (pwd.next !== pwd.confirm) {
      setPwdFeedback({ tone: 'rose', text: 'The two new passwords do not match' });
      return;
    }
    setPwdBusy(true);
    try {
      const result = await Api.changePassword(pwd.current, pwd.next);
      setPwdFeedback({
        tone: 'green',
        text: result.revokedSessions > 0
          ? `Password changed. ${result.revokedSessions} other ${result.revokedSessions === 1 ? 'session was' : 'sessions were'} signed out; this one stays signed in.`
          : 'Password changed. Use the new one the next time you sign in.',
      });
      setPwd({ current: '', next: '', confirm: '' });
    } catch (err) {
      setPwdFeedback({ tone: 'rose', text: err instanceof ApiError ? err.message : 'Could not change the password' });
    } finally {
      setPwdBusy(false);
    }
  };

  const openSessions = async () => {
    setSessionsOpen(true);
    setSessionsBusy(true);
    setSessionsError(null);
    try {
      const result = await Api.sessions();
      setSessions(result.sessions);
    } catch (err) {
      setSessionsError(err instanceof ApiError ? err.message : 'Could not load the active sessions');
    } finally {
      setSessionsBusy(false);
    }
  };

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (!search.trim()) return;
    navigate(`/claims?q=${encodeURIComponent(search.trim())}`);
    setSearch('');
  };

  const sidebar = (
    <div className="flex h-full flex-col rounded-[26px] bg-[linear-gradient(165deg,#4b2378_0%,#33195c_42%,#1b1740_100%)] p-4 text-white shadow-[0_30px_60px_-40px_rgba(27,23,64,.9)]">
      <div className="relative mb-6 overflow-hidden rounded-2xl px-2 py-1">
        <div className="pointer-events-none absolute -right-8 -top-10 size-32 rounded-full bg-fuchsia-500/20 blur-2xl" />
        <div className="pointer-events-none absolute -left-10 bottom-0 size-24 rounded-full bg-indigo-400/20 blur-2xl" />
        <Link to={isClient ? '/portal' : '/'} className="relative flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-white/12 ring-1 ring-white/20">
            <Gauge size={18} />
          </span>
          <span>
            <span className="block font-display text-[15px] font-semibold leading-tight">NexusClaim</span>
            <span className="block text-[10px] uppercase tracking-[0.16em] text-white/50">Claims hub</span>
          </span>
        </Link>
      </div>

      <div className="mb-5 flex items-center gap-3 rounded-2xl bg-white/8 p-2.5 ring-1 ring-white/10">
        <Avatar name={user?.name ?? 'User'} size={34} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold leading-tight">{user?.name}</div>
          <div className="truncate text-[10.5px] text-white/55">{user?.role.replace(/_/g, ' ').toLowerCase()}</div>
        </div>
        <ChevronDown size={14} className="text-white/40" />
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto pb-4">
        {NAV.map((section) => {
          const items = section.items.filter((item) => {
            if (item.clientOnly && !isClient) return false;
            if (isClient && !item.clientOnly) return false;
            if (item.permission && !can(item.permission)) return false;
            return true;
          });
          if (!items.length) return null;
          return (
            <div key={section.group ?? 'main'}>
              {section.group && <div className="mb-2 px-3 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-white/35">{section.group}</div>}
              <div className="space-y-1">
                {items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/' || item.to === '/portal'}
                    className={({ isActive }) => (isActive ? 'nav-item-active' : 'nav-item')}
                  >
                    <item.icon size={17} strokeWidth={1.9} />
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="rounded-2xl bg-white/8 p-3 ring-1 ring-white/10">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-white/85">
          <ShieldCheck size={14} className="text-emerald-300" /> Privacy by design
        </div>
        <p className="mt-1 text-[10.5px] leading-relaxed text-white/50">
          Field-level encryption · purpose-bound consent · hash-chained audit
        </p>
        <button
          type="button"
          onClick={() => void openSessions()}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-[11.5px] font-semibold text-white/85 hover:bg-white/15"
        >
          <Monitor size={13} /> Active sessions
        </button>
        <button
          type="button"
          onClick={() => { setPwdFeedback(null); setPwdOpen(true); }}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-[11.5px] font-semibold text-white/85 hover:bg-white/15"
        >
          <KeyRound size={13} /> Change password
        </button>
        <button
          type="button"
          onClick={() => void logout()}
          className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-[11.5px] font-semibold text-white/75 hover:bg-white/10"
        >
          <LogOut size={13} /> Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas">
      <div className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-72 bg-[radial-gradient(60%_100%_at_50%_0%,#efe9ff_0%,rgba(246,245,251,0)_70%)]" />

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-4 left-4 z-30 hidden w-[248px] lg:block">{sidebar}</aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/50 backdrop-blur-sm" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-3 left-3 w-[264px]">
            <button type="button" onClick={() => setDrawer(false)} className="absolute -right-11 top-1 rounded-full bg-white p-2 text-ink shadow" aria-label="Close navigation">
              <X size={18} />
            </button>
            {sidebar}
          </div>
        </div>
      )}

      <div className="lg:pl-[272px]">
        <header className="sticky top-0 z-20 border-b border-line/70 bg-canvas/80 backdrop-blur-md">
          <div className="flex h-[68px] items-center gap-3 px-4 sm:px-6">
            <button type="button" onClick={() => setDrawer(true)} className="rounded-xl border border-line bg-white p-2 text-ink lg:hidden" aria-label="Open navigation">
              <Menu size={18} />
            </button>
            <div className="hidden min-w-0 sm:block">
              <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">Workspace</div>
              <div className="truncate font-display text-[15px] font-semibold">{title}</div>
            </div>

            <form onSubmit={submitSearch} className="ml-auto hidden w-full max-w-xs items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 md:flex">
              <Search size={15} className="text-muted" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search claim or customer"
                className="w-full bg-transparent text-[13px] outline-none placeholder:text-muted/70"
              />
            </form>

            <div className="relative ml-auto md:ml-0">
              <button
                type="button"
                onClick={() => {
                  if (!bell) refreshNotifications();
                  setBell((open) => !open);
                }}
                className="relative rounded-xl border border-line bg-white p-2 text-ink hover:bg-canvas"
                aria-label="Notifications"
              >
                <Bell size={17} />
                {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full bg-orchid text-[9px] font-bold text-white">{unread}</span>}
              </button>
              {bell && (
                <div className="card absolute right-0 mt-2 w-[320px] overflow-hidden p-0">
                  <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <span className="text-sm font-semibold">Notifications</span>
                    <button
                      type="button"
                      className="text-[11px] font-semibold text-brand"
                      onClick={async () => {
                        await Api.readAll();
                        setNotifications((rows) => rows.map((row) => ({ ...row, read: true })));
                      }}
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto">
                    {notifications.length === 0 && <p className="px-4 py-6 text-center text-xs text-muted">Nothing needs you right now.</p>}
                    {notifications.slice(0, 6).map((note) => (
                      <div key={note.id} className="border-b border-line/60 px-4 py-3 last:border-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[12.5px] font-semibold">{note.title}</p>
                          {!note.read && <span className="size-1.5 rounded-full bg-orchid" />}
                        </div>
                        <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{note.body}</p>
                        <p className="mt-1 text-[10px] text-muted/70">{relative(note.at)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button type="button" onClick={() => navigate(isClient ? '/portal' : '/tasks')} className="flex items-center gap-2 rounded-xl border border-line bg-white py-1.5 pl-1.5 pr-3 hover:bg-canvas">
              <Avatar name={user?.name ?? 'User'} size={28} />
              <span className="hidden text-left sm:block">
                <span className="block max-w-[120px] truncate text-[12px] font-semibold leading-tight">{user?.name}</span>
                <span className="block text-[10px] uppercase tracking-wide text-muted">{ROLE_SHORT[user?.role ?? ''] ?? user?.role.replace(/_/g, ' ')}</span>
              </span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1320px] px-4 pb-24 pt-6 sm:px-6 lg:pb-10">{children}</main>
      </div>

      <Modal
        open={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title="Change password"
        description={`Signed in as ${user?.email ?? ''}. Staff should rotate the temporary password they were given.`}
      >
        {pwdFeedback && <Notice tone={pwdFeedback.tone} onClose={() => setPwdFeedback(null)}>{pwdFeedback.text}</Notice>}
        <form onSubmit={submitPassword} className="space-y-3.5">
          <Field label="Current password">
            <input className="input" type="password" autoComplete="current-password" value={pwd.current} onChange={(e) => setPwd({ ...pwd, current: e.target.value })} required />
          </Field>
          <Field label="New password" hint="At least 10 characters.">
            <input className="input" type="password" autoComplete="new-password" minLength={10} value={pwd.next} onChange={(e) => setPwd({ ...pwd, next: e.target.value })} required />
          </Field>
          <Field label="Confirm new password">
            <input className="input" type="password" autoComplete="new-password" minLength={10} value={pwd.confirm} onChange={(e) => setPwd({ ...pwd, confirm: e.target.value })} required />
          </Field>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-ghost" onClick={() => setPwdOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={pwdBusy}>{pwdBusy ? 'Saving…' : 'Update password'}</button>
          </div>
        </form>
      </Modal>

      <Modal
        open={sessionsOpen}
        onClose={() => setSessionsOpen(false)}
        title="Active sessions"
        description={`Where ${user?.username ?? user?.email ?? 'this account'} is signed in right now. A session ends after ${idleTimeoutMinutes} minutes without activity, or when you sign out.`}
      >
        {sessionsError && <Notice tone="rose" onClose={() => setSessionsError(null)}>{sessionsError}</Notice>}
        {sessionsBusy && sessions.length === 0 && <p className="py-4 text-center text-sm text-muted">Loading sessions…</p>}
        {!sessionsBusy && !sessionsError && sessions.length === 0 && (
          <p className="py-4 text-center text-sm text-muted">No live sessions.</p>
        )}
        <div className="space-y-2">
          {sessions.map((item) => (
            <div key={item.id} className="flex items-start justify-between gap-3 rounded-xl border border-line bg-white p-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] font-semibold">{deviceLabel(item.userAgent)}</span>
                  {item.current && <Badge tone="green">This device</Badge>}
                </div>
                <p className="mt-0.5 text-[11px] text-muted">Last active {relative(item.lastSeenAt)} · signed in {relative(item.createdAt)}</p>
              </div>
              <Monitor size={16} className="mt-0.5 shrink-0 text-muted" />
            </div>
          ))}
        </div>
        <div className="mt-3 flex justify-end">
          <button type="button" className="btn-ghost" onClick={() => void openSessions()} disabled={sessionsBusy}>
            Refresh
          </button>
        </div>
      </Modal>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 px-2 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 backdrop-blur lg:hidden">
        <div className="flex items-stretch justify-around">
          {(isClient
            ? [{ to: '/portal', label: 'My claims', icon: Home }, { to: '/claims', label: 'Claims', icon: FolderOpen }]
            : [
              { to: '/', label: 'Home', icon: LayoutDashboard },
              { to: '/claims', label: 'Claims', icon: FolderOpen },
              { to: '/queues', label: 'Queues', icon: Inbox },
              { to: '/tasks', label: 'Tasks', icon: CheckSquare },
            ]
          ).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-[10px] font-semibold ${isActive ? 'text-brand' : 'text-muted'}`
              }
            >
              <item.icon size={19} />
              {item.label}
            </NavLink>
          ))}
          <button type="button" onClick={() => setDrawer(true)} className="flex flex-1 flex-col items-center gap-1 py-1.5 text-[10px] font-semibold text-muted">
            <Menu size={19} /> More
          </button>
        </div>
      </nav>
    </div>
  );
}

export function RolePill({ role }: { role: string }) {
  const map: Record<string, string> = {
    SUPER_ADMIN: 'Super Admin',
    CLAIMS_OPS_MANAGER: 'Claims Ops',
    OPS_MANAGER: 'Claims Manager',
    ADJUSTER: 'Adjuster',
    DOCUMENT_REVIEWER: 'Doc reviewer',
    PAYMENT_OPERATOR: 'Payments',
    DATA_ENGINEER: 'Data',
    COMPLIANCE: 'Compliance',
    CLIENT: 'Client',
  };
  return <Badge tone="violet">{map[role] ?? role}</Badge>;
}
