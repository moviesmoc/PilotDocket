import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Bell, BookOpen, Building2, ClipboardCheck, ClipboardList, FileSearch, FileText, FolderKanban, Gauge, Home, Inbox, LayoutDashboard, ListChecks, LogOut, Menu, Search, ShieldCheck, UserCircle2, Users, Wallet, X
} from 'lucide-react';
import { useAuth, roleHome, roleLabel } from '../lib/auth';
import { api } from '../lib/api';
import { BRAND } from '../lib/brand';
import { Logo } from './brand';
import { DemoRibbon, Spinner } from './ui';

const NAV: Record<string, { to: string; label: string; icon: ReactNode; end?: boolean }[]> = {
  OFFICER: [
    { to: '/gov', label: 'Dashboard', icon: <Gauge size={16} />, end: true },
    { to: '/gov/challenges', label: 'Challenges', icon: <FileText size={16} /> },
    { to: '/gov/startups', label: 'Search startups', icon: <Search size={16} /> },
    { to: '/gov/lists', label: 'Research lists', icon: <FolderKanban size={16} /> },
    { to: '/gov/pilots', label: 'Pilots', icon: <ClipboardCheck size={16} /> },
    { to: '/gov/reviews', label: 'Reviews', icon: <ListChecks size={16} /> },
    { to: '/gov/reports', label: 'Reports', icon: <LayoutDashboard size={16} /> },
    { to: '/templates', label: 'Templates', icon: <BookOpen size={16} /> }
  ],
  STARTUP_MEMBER: [
    { to: '/startup', label: 'Overview', icon: <Gauge size={16} />, end: true },
    { to: '/startup/profile', label: 'Profile', icon: <Building2 size={16} /> },
    { to: '/startup/invitations', label: 'Invitations', icon: <Inbox size={16} /> },
    { to: '/startup/applications', label: 'Applications', icon: <FileText size={16} /> },
    { to: '/startup/saved', label: 'Saved calls', icon: <BookOpen size={16} /> },
    { to: '/startup/pilots', label: 'Pilots', icon: <ClipboardCheck size={16} /> },
    { to: '/startup/payments', label: 'Payments', icon: <Wallet size={16} /> }
  ],
  EXPERT: [
    { to: '/expert', label: 'Assignments', icon: <ListChecks size={16} />, end: true }
  ],
  VALIDATOR: [
    { to: '/validator', label: 'Validation queue', icon: <ShieldCheck size={16} />, end: true }
  ],
  FINANCE: [
    { to: '/finance', label: 'Finance reviews', icon: <Wallet size={16} />, end: true }
  ],
  PLATFORM_ADMIN: [
    { to: '/admin/verifications', label: 'Verifications', icon: <ClipboardList size={16} /> },
    { to: '/admin/organisations', label: 'Organisations', icon: <Building2 size={16} /> },
    { to: '/admin/people', label: 'People', icon: <Users size={16} /> },
    { to: '/admin/invitations', label: 'Invitations', icon: <Inbox size={16} /> },
    { to: '/admin/audit', label: 'Audit log', icon: <FileSearch size={16} /> }
  ]
};

function initialsOf(name?: string | null): string {
  if (!name) return 'PD';
  return name.split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

function resolveSectionLabel(pathname: string, items: { to: string; label: string; end?: boolean }[]): string {
  if (pathname.startsWith('/pilots/')) return 'Pilot workspace';
  if (pathname === '/notifications') return 'Notifications';
  if (pathname.startsWith('/account')) return 'Account settings';
  if (pathname.startsWith('/templates')) return 'Templates';
  const match = items.find((i) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`)));
  return match?.label ?? 'Workspace';
}

function PublicHeader() {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const links = [
    { to: '/challenges', label: 'Challenges' },
    { to: '/how-it-works', label: 'How it works' },
    { to: '/departments', label: 'For departments' },
    { to: '/resources', label: 'Demo data' }
  ];
  return (
    <header className="bg-sheet/95 backdrop-blur border-b border-rule sticky top-0 z-30">
      <div className="max-w-public mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-4">
        <Link to="/" aria-label="PilotDocket home" className="shrink-0"><Logo size={28} /></Link>
        <nav aria-label="Main" className="hidden md:flex items-center gap-1">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              className={({ isActive }) => `px-3.5 py-2 rounded-md text-sm transition-colors ${isActive ? 'text-teal bg-teal-soft font-medium' : 'text-ink/85 hover:text-ink hover:bg-paper'}`}
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="hidden md:flex items-center gap-2">
          {me ? (
            <>
              <Link to="/notifications" className="btn-ghost btn-sm" aria-label="Notifications"><Bell size={16} /></Link>
              <Link to={roleHome(me.activeWorkspace?.role ?? (me.user.platformAdmin ? 'PLATFORM_ADMIN' : null))} className="btn-primary btn-sm">Open workspace</Link>
            </>
          ) : (
            <>
              <Link to="/sign-in" className="btn-ghost btn-sm">Sign in</Link>
              <Link to="/sign-up" className="btn-primary btn-sm">Create account</Link>
            </>
          )}
        </div>
        <button type="button" className="md:hidden h-10 w-10 grid place-items-center rounded border border-rule bg-white" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? <X size={19} /> : <Menu size={19} />}
        </button>
      </div>
      {open && (
        <div className="md:hidden border-t border-rule bg-sheet px-4 py-3 space-y-1 shadow-elevated">
          {links.map((l) => <Link key={l.to} to={l.to} className="block px-3 py-2.5 rounded text-sm hover:bg-paper">{l.label}</Link>)}
          <div className="rule-t pt-3 mt-2 flex flex-col gap-2">
            {me ? <Link to={roleHome(me.activeWorkspace?.role ?? (me.user.platformAdmin ? 'PLATFORM_ADMIN' : null))} className="btn-primary">Open workspace</Link> : (
              <><Link to="/sign-in" className="btn-secondary">Sign in</Link><Link to="/sign-up" className="btn-primary">Create account</Link></>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

function PublicFooter() {
  const links = [
    { to: '/challenges', label: 'Challenges' },
    { to: '/how-it-works', label: 'How it works' },
    { to: '/departments', label: 'Departments' },
    { to: '/resources', label: 'Demo data' },
    { to: '/about', label: 'About' },
    { to: '/help', label: 'Help' },
    { to: '/privacy', label: 'Privacy' },
    { to: '/terms', label: 'Terms' },
    { to: '/accessibility', label: 'Accessibility' }
  ];
  return (
    <footer className="border-t border-rule bg-sheet mt-16">
      <div className="max-w-public mx-auto px-4 md:px-6 py-10">
        <div className="flex flex-col lg:flex-row justify-between gap-6 items-start lg:items-center">
          <div className="max-w-md">
            <Logo size={24} />
            <p className="mt-2.5 text-[13px] text-muted leading-relaxed">{BRAND.disclosure.long}</p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap lg:flex-nowrap gap-x-5 gap-y-2 text-[13px]">
            {links.map((l) => <Link key={l.to} to={l.to} className="text-muted hover:text-teal transition-colors whitespace-nowrap">{l.label}</Link>)}
          </nav>
        </div>
      </div>
    </footer>
  );
}

export function PublicLayout() {
  const loc = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  return (
    <div className="min-h-screen flex flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3 focus:left-2 focus:top-2">Skip to content</a>
      <PublicHeader />
      <main id="main" className="flex-1 w-full"><Outlet /></main>
      <PublicFooter />
    </div>
  );
}

function WorkspaceShell({ children }: { children: ReactNode }) {
  const { me, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [drawer, setDrawer] = useState(false);
  const ws = me?.activeWorkspace;
  const role = ws?.role ?? '';
  const items = NAV[role] ?? [];
  const unread = useQuery<{ unreadCount: number }>({
    queryKey: ['notifications-unread'],
    queryFn: () => api('/api/v1/notifications'),
    enabled: Boolean(me),
    retry: false,
    refetchInterval: 30_000
  });
  useEffect(() => setDrawer(false), [loc.pathname]);
  const currentLabel = resolveSectionLabel(loc.pathname, items);

  return (
    <div className="min-h-screen bg-paper flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3 focus:left-2 focus:top-2">Skip to content</a>

      <aside className="hidden lg:flex w-[240px] shrink-0 flex-col border-r border-rule bg-sheet h-screen sticky top-0">
        <div className="px-4 h-14 flex items-center border-b border-rule shrink-0">
          <Link to="/" aria-label="PilotDocket home"><Logo size={26} /></Link>
        </div>
        <div className="px-4 py-3 border-b border-rule bg-paper/45 shrink-0">
          <p className="text-[11px] uppercase tracking-[0.1em] text-muted font-semibold">{roleLabel(role)}</p>
          <p className="text-[13.5px] font-semibold mt-0.5 leading-snug text-ink truncate" title={ws?.organisationName}>{ws?.organisationName ?? 'No workspace'}</p>
        </div>
        <nav aria-label="Workspace" className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-0.5">
          {items.map((it) => (
            <NavLink
              key={it.to}
              to={it.to}
              end={it.end}
              className={({ isActive }) => `flex items-center gap-2.5 rounded-md px-3 py-2 text-[13.5px] transition-colors ${isActive ? 'bg-teal-soft text-teal font-semibold' : 'text-ink/85 hover:bg-paper hover:text-ink'}`}
            >
              <span aria-hidden="true" className="shrink-0">{it.icon}</span>
              <span className="truncate">{it.label}</span>
            </NavLink>
          ))}
          {me?.user.platformAdmin && role !== 'PLATFORM_ADMIN' && (
            <NavLink to="/admin/verifications" className="flex items-center gap-2.5 rounded-md px-3 py-2 text-[13.5px] text-ink/85 hover:bg-paper">
              <ShieldCheck size={16} aria-hidden="true" />Platform admin
            </NavLink>
          )}
          {role !== 'PLATFORM_ADMIN' && !items.some((i) => i.to === '/templates') && (
            <NavLink to="/templates" className={({ isActive }) => `flex items-center gap-2.5 rounded-md px-3 py-2 text-[13.5px] transition-colors ${isActive ? 'bg-teal-soft text-teal font-semibold' : 'text-ink/85 hover:bg-paper'}`}>
              <BookOpen size={16} aria-hidden="true" />Templates
            </NavLink>
          )}
        </nav>
        <div className="px-2.5 py-2 border-t border-rule bg-sheet space-y-0.5 shrink-0">
          <NavLink to="/notifications" className={({ isActive }) => `flex items-center justify-between rounded-md px-3 py-2 text-[13.5px] transition-colors ${isActive ? 'bg-teal-soft text-teal font-semibold' : 'text-ink/85 hover:bg-paper'}`}>
            <span className="flex items-center gap-2.5"><Bell size={16} aria-hidden="true" />Notifications</span>
            {(unread.data?.unreadCount ?? 0) > 0 && <span className="status-pending tnum">{unread.data!.unreadCount}</span>}
          </NavLink>
          <NavLink to="/account" className={({ isActive }) => `flex items-center gap-2.5 rounded-md px-3 py-2 text-[13.5px] transition-colors ${isActive ? 'bg-teal-soft text-teal font-semibold' : 'text-ink/85 hover:bg-paper'}`}>
            <UserCircle2 size={16} aria-hidden="true" />Account
          </NavLink>
          <button
            type="button"
            onClick={async () => { await logout('/'); }}
            className="w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-[13.5px] text-ink/85 hover:bg-red-bg hover:text-red-text transition-colors text-left"
          >
            <LogOut size={16} aria-hidden="true" />Sign out
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-paper/95 backdrop-blur border-b border-rule h-14 shrink-0">
          <div className="flex items-center justify-between gap-3 px-4 md:px-7 h-full">
            <div className="flex items-center gap-3 min-w-0">
              <button type="button" className="lg:hidden h-9 w-9 grid place-items-center rounded border border-rule bg-white" aria-label="Open workspace navigation" onClick={() => setDrawer(true)}>
                <Menu size={18} />
              </button>
              <div className="min-w-0 flex items-center gap-2 text-sm">
                <span className="font-semibold text-ink truncate">{currentLabel}</span>
                <span className="hidden md:inline text-muted/60">/</span>
                <span className="hidden md:inline text-muted text-[13px] truncate">{ws?.organisationName ?? 'PilotDocket'}</span>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              {me?.demo?.demoClockEnabled && (
                <span className="hidden xl:inline-flex status-neutral text-[11px]" title="Demo business clock. Authentication uses real system time.">
                  Sample clock · {new Date(me.demo.businessNow).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' })}
                </span>
              )}
              <Link to="/notifications" className="relative h-9 w-9 grid place-items-center rounded-md hover:bg-white transition-colors" aria-label={`Notifications${unread.data?.unreadCount ? `, ${unread.data.unreadCount} unread` : ''}`}>
                <Bell size={17} />
                {(unread.data?.unreadCount ?? 0) > 0 && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-red-text ring-2 ring-paper" aria-hidden="true" />}
              </Link>
              <Link to="/account" className="inline-flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full hover:bg-white transition-colors border border-transparent hover:border-rule">
                <span className="h-7 w-7 rounded-full bg-ink text-white text-[11px] font-semibold grid place-items-center shrink-0">{initialsOf(me?.user.name)}</span>
                <span className="hidden sm:inline text-[13px] font-medium text-ink max-w-[160px] truncate">{me?.user.name}</span>
              </Link>
            </div>
          </div>
        </header>
        <main id="main" className="flex-1 px-4 md:px-7 py-6 max-w-[1260px] mx-auto w-full">{children}</main>
        <footer className="px-4 md:px-7 py-3 border-t border-rule/70 text-[11.5px] text-muted flex flex-wrap justify-between gap-2">
          <span>{BRAND.disclosure.short}</span>
          <Link to="/resources" className="hover:text-teal transition-colors">Sample CSV & brief files</Link>
        </footer>
      </div>

      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
          <Dialog.Content className="fixed inset-y-0 left-0 z-50 w-[280px] max-w-[86vw] bg-sheet flex flex-col shadow-xl focus:outline-none">
            <Dialog.Title className="sr-only">Workspace navigation</Dialog.Title>
            <div className="flex items-center justify-between px-4 h-14 border-b border-rule"><Logo size={25} /><button type="button" aria-label="Close navigation" onClick={() => setDrawer(false)} className="h-9 w-9 grid place-items-center rounded hover:bg-paper"><X size={18} /></button></div>
            <div className="px-4 py-3 border-b border-rule bg-paper/45">
              <p className="text-[11px] uppercase tracking-wide text-muted font-semibold">{roleLabel(role)}</p>
              <p className="text-sm font-semibold mt-0.5">{ws?.organisationName}</p>
            </div>
            <nav aria-label="Workspace mobile" className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
              {items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => `flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm ${isActive ? 'bg-teal-soft text-teal font-semibold' : 'hover:bg-paper'}`}>
                  <span aria-hidden="true">{it.icon}</span>{it.label}
                </NavLink>
              ))}
              <NavLink to="/notifications" className="flex items-center justify-between rounded-md px-3 py-2.5 text-sm hover:bg-paper"><span className="flex items-center gap-2.5"><Bell size={16} aria-hidden="true" />Notifications</span>{(unread.data?.unreadCount ?? 0) > 0 && <span className="status-pending tnum">{unread.data!.unreadCount}</span>}</NavLink>
              <NavLink to="/account" className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm hover:bg-paper"><UserCircle2 size={16} aria-hidden="true" />Account</NavLink>
              <button type="button" onClick={async () => { await logout('/'); }} className="w-full flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm hover:bg-red-bg hover:text-red-text"><LogOut size={16} aria-hidden="true" />Sign out</button>
            </nav>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

export function WorkspaceLayout() {
  const { me, loading } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    if (!loading && !me) {
      const next = encodeURIComponent(loc.pathname + loc.search);
      nav(`/sign-in?next=${next}`, { replace: true });
    }
  }, [loading, me, loc.pathname, loc.search, nav]);
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  if (loading) return <div className="p-10"><Spinner label="Opening workspace" /></div>;
  if (!me) return <div className="p-10"><Spinner label="Redirecting to sign in" /></div>;
  if (!me.activeWorkspace) return <WorkspacePickerInline />;
  return <WorkspaceShell><Outlet /></WorkspaceShell>;
}

function WorkspacePickerInline() {
  const { me, selectWorkspace, logout } = useAuth();
  const nav = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = me?.verificationRequests?.[0];
  return (
    <div className="min-h-screen bg-paper">
      <DemoRibbon />
      <main id="main" className="max-w-xl mx-auto px-4 py-12">
        <Link to="/"><Logo /></Link>
        <h1 className="font-serif text-3xl mt-6">Choose a workspace</h1>
        <p className="text-muted mt-2">Signed in as {me?.user.email}. A workspace comes from an approved membership; choosing one grants no extra rights.</p>
        {error && <p className="err mt-3" role="alert">{error}</p>}
        <div className="mt-6 space-y-3">
          {(me?.workspaces ?? []).map((w) => (
            <button
              key={w.membershipId}
              type="button"
              disabled={busy !== null}
              onClick={async () => {
                setBusy(w.membershipId); setError(null);
                try { await selectWorkspace(w.membershipId); nav(roleHome(w.role)); }
                catch (e) { setError(e instanceof Error ? e.message : 'Could not select workspace'); }
                finally { setBusy(null); }
              }}
              className="sheet p-4 w-full text-left hover:border-teal flex items-center justify-between gap-3 transition-colors"
            >
              <span>
                <span className="block font-semibold">{w.organisationName}</span>
                <span className="block text-sm text-muted">{roleLabel(w.role)}</span>
              </span>
              {busy === w.membershipId ? <Spinner label="Opening" /> : <span className="text-teal text-sm font-medium">Open →</span>}
            </button>
          ))}
          {(me?.workspaces ?? []).length === 0 && (
            <div className="sheet p-6 text-sm space-y-3">
              <p className="font-semibold text-base">No approved workspace yet</p>
              <p className="text-muted">Your membership becomes active after an independent platform reviewer approves your request. Meanwhile, you can track your request, update your submission, or browse public calls.</p>
              {pending && <p className="bg-paper border border-rule rounded px-3 py-2 text-[13px]">Latest request: <span className="font-mono">{pending.caseNumber ?? pending.type}</span> · {pending.status.replace(/_/g, ' ').toLowerCase()}</p>}
              <div className="flex flex-wrap gap-2 pt-1">
                <Link to="/verification-status" className="btn-primary btn-sm">Check request status</Link>
                <Link to="/onboarding/department" className="btn-secondary btn-sm">Department onboarding</Link>
                <Link to="/onboarding/startup" className="btn-secondary btn-sm">Startup onboarding</Link>
                <Link to="/challenges" className="btn-ghost btn-sm">Browse public calls</Link>
              </div>
            </div>
          )}
        </div>
        <div className="mt-6 flex gap-3">
          <Link to="/account" className="btn-secondary btn-sm">Account</Link>
          <button type="button" className="btn-ghost btn-sm" onClick={async () => { await logout('/'); }}>Sign out</button>
        </div>
      </main>
    </div>
  );
}

export function ResourceLink({ to, icon = <Home size={16} />, children }: { to: string; icon?: ReactNode; children: ReactNode }) {
  return <Link to={to} className="inline-flex items-center gap-1.5 text-sm link">{icon}{children}</Link>;
}
