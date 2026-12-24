import { useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, CalendarClock, CheckCircle2, FileText, Layers, MapPin, Scale, Search, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, roleHome } from '../lib/auth';
import { fmtIST, formatINR, humanise } from '../lib/format';
import { ActionButton, Card, EmptyState, ErrorPanel, Field, Input, LoadingBlock, Notice, PageHeader, Section, Select, StatusBadge } from '../components/ui';

type HeroStage = 'claim88' | 'claim90' | 'split';

function InteractiveCaseWorkbench() {
  const [stage, setStage] = useState<HeroStage>('claim88');
  const reduce = useReducedMotion();

  const stages: { key: HeroStage; label: string }[] = [
    { key: 'claim88', label: '1. Claim v1' },
    { key: 'claim90', label: '2. Corrected' },
    { key: 'split', label: '3. Split hold' }
  ];

  const verified = stage === 'claim88' ? 88 : 90;
  const perfLabel = stage === 'claim88' ? 'Below target · 2 short' : 'Met & signed off';
  const perfTone = stage === 'claim88' ? 'status-bad' : 'status-good';
  const payLabel = stage === 'split' ? 'Ready for review · ₹50,000' : stage === 'claim90' ? 'Certificate due (startup)' : 'Held (claim failed)';
  const payTone = stage === 'split' ? 'status-good' : 'status-pending';
  const expLabel = 'Held · 3 wards pending';

  return (
    <div className="sheet-elevated overflow-hidden">
      <div className="px-4 py-3 border-b border-rule bg-paper/60 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] font-semibold text-teal tracking-wide">ILLUSTRATIVE CASE · VAD-01</p>
          <p className="text-[12.5px] text-muted">On-time waste collection · 100 scheduled pickups</p>
        </div>
        <span className="status-neutral text-[11px]">Target ≥ 90%</span>
      </div>

      <div className="px-4 pt-3 flex gap-1 border-b border-rule bg-white overflow-x-auto no-scrollbar" role="tablist" aria-label="Case stage preview">
        {stages.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={stage === s.key}
            onClick={() => setStage(s.key)}
            className={`relative px-2.5 py-2 text-[12px] font-medium whitespace-nowrap transition-colors ${stage === s.key ? 'text-teal' : 'text-muted hover:text-ink'}`}
          >
            {s.label}
            {stage === s.key && (
              <motion.span layoutId="hero-stage-underline" className="absolute left-0 right-0 bottom-0 h-[2px] bg-teal" transition={reduce ? { duration: 0 } : { duration: 0.2 }} />
            )}
          </button>
        ))}
      </div>

      <div className="p-4 md:p-5 bg-white">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-6">
          <p className="text-[13.5px] font-semibold text-ink tnum">
            {verified} <span className="text-muted font-normal">of 100 verified on-time pickups</span>
          </p>
          <span className={`font-mono text-[11.5px] ${stage === 'claim88' ? 'text-red-text' : 'text-teal'}`}>
            {stage === 'claim88' ? '94 rows submitted · 6 repeats' : stage === 'claim90' ? '+2 distinct IDs (P089, P090)' : 'Signed · 2/5 wards cleared'}
          </span>
        </div>

        {/* Fixed 90% target bar */}
        <div className="relative h-7 rounded bg-paper border border-rule overflow-visible mb-4" aria-hidden="true">
          <motion.div
            className={`h-full rounded-l ${stage === 'claim88' ? 'bg-red-text/75' : 'bg-teal'}`}
            initial={false}
            animate={{ width: `${verified}%` }}
            transition={reduce ? { duration: 0 } : { duration: 0.35, ease: 'easeOut' }}
          />
          <div className="absolute top-[-4px] bottom-[-4px] w-[2px] bg-ink" style={{ left: '90%' }}>
            <span className="absolute -top-5 -translate-x-1/2 font-mono text-[10px] font-semibold text-ink bg-white px-1 rounded border border-rule/80 whitespace-nowrap">90 target</span>
          </div>
        </div>

        {/* Mini 20-dot schematic row representing key ID clusters */}
        <AnimatePresence mode="wait">
          <motion.div
            key={stage}
            initial={reduce ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
          >
            {stage === 'split' ? (
              <div className="mb-4">
                <p className="text-[11.5px] uppercase tracking-wider text-muted font-semibold mb-2">Five-ward permission grid (expansion only)</p>
                <div className="grid grid-cols-5 gap-1.5">
                  {(['A', 'B', 'C', 'D', 'E'] as const).map((w, i) => {
                    const cleared = i < 2;
                    return (
                      <div key={w} className={`rounded border px-2 py-2 text-center ${cleared ? 'bg-green-bg border-green-border text-teal' : 'bg-amber-bg border-amber-border text-amber-text'}`}>
                        <p className="text-[11.5px] font-semibold">Ward {w}</p>
                        <p className="text-[10px] leading-tight mt-0.5">{cleared ? 'Cleared' : 'Pending'}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="mb-4 rounded-md border border-rule bg-paper/50 p-3">
                <div className="flex flex-wrap gap-1">
                  {Array.from({ length: 20 }, (_, i) => {
                    const isRepeat = i >= 14 && i <= 16 && stage === 'claim88';
                    const isAdded = i === 17 && stage === 'claim90';
                    const isMissing = i >= 18;
                    const cls = isRepeat
                      ? 'bg-red-bg border-red-text text-red-text'
                      : isAdded
                        ? 'bg-teal text-white border-teal ring-2 ring-teal/25'
                        : isMissing
                          ? 'bg-white border-rule text-muted'
                          : 'bg-teal/85 border-teal text-white';
                    return (
                      <span
                        key={i}
                        className={`h-5 min-w-[20px] flex-1 rounded-sm border text-[9px] font-mono font-semibold grid place-items-center ${cls}`}
                        title={isRepeat ? 'Duplicate ID excluded' : isAdded ? 'P089–P090 added' : isMissing ? 'Missing/late in city log' : 'Verified on time'}
                      >
                        {isRepeat ? '×2' : isAdded ? '+2' : isMissing ? '·' : '✓'}
                      </span>
                    );
                  })}
                </div>
                <p className="text-[11.5px] text-muted mt-2">
                  {stage === 'claim88'
                    ? 'P001–P006 were uploaded twice. The server strips all 6 repeats before scoring.'
                    : 'Uploading P089 and P090 brings the count from 88 to 90 while preserving v1 for audit.'}
                </p>
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        {/* Three independent decision pills */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-3 border-t border-rule">
          <div className="rounded border border-rule/80 p-2.5 bg-paper/40">
            <p className="text-[10.5px] uppercase tracking-wider text-muted font-semibold">Performance</p>
            <span className={`${perfTone} mt-1`}>{perfLabel}</span>
          </div>
          <div className="rounded border border-rule/80 p-2.5 bg-paper/40">
            <p className="text-[10.5px] uppercase tracking-wider text-muted font-semibold">Payment</p>
            <span className={`${payTone} mt-1`}>{payLabel}</span>
          </div>
          <div className="rounded border border-rule/80 p-2.5 bg-paper/40">
            <p className="text-[10.5px] uppercase tracking-wider text-muted font-semibold">Expansion</p>
            <span className="status-pending mt-1">{expLabel}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LandingPage() {
  const { me } = useAuth();
  const latest = useQuery<{ items: any[]; total: number }>({
    queryKey: ['public', 'latest'],
    queryFn: () => api('/api/v1/public/challenges?pageSize=6&sort=newest')
  });
  const openFirst = useMemo(() => {
    const all = latest.data?.items ?? [];
    const open = all.filter((c) => c.status === 'OPEN');
    return (open.length >= 3 ? open : all).slice(0, 3);
  }, [latest.data]);

  return (
    <div>
      {/* Hero */}
      <section className="relative border-b border-rule bg-sheet drafting-grid overflow-hidden">
        <div className="max-w-public mx-auto px-4 md:px-6 py-12 md:py-16 lg:py-20 grid lg:grid-cols-[1.02fr_0.98fr] gap-10 lg:gap-12 items-center">
          <div>
            <p className="kicker text-teal mb-3">Evidence-based civic procurement</p>
            <h1 className="font-serif text-[38px] leading-[1.06] md:text-[56px] text-ink tracking-[-0.02em]">
              Put a startup solution to the test.
            </h1>
            <p className="text-[16.5px] md:text-[17.5px] text-muted mt-4 max-w-xl leading-relaxed">
              Publish an outcome-based challenge, let invited and open startups compete on the same rubric, verify results against independent records, and keep payment separate from expansion.
            </p>
            <div className="flex flex-wrap gap-3 mt-7">
              <Link to="/challenges" className="btn-primary">
                Browse open challenges <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link to={me?.activeWorkspace ? roleHome(me.activeWorkspace.role) : '/departments'} className="btn-secondary">
                For departments
              </Link>
            </div>
            <p className="text-[12.5px] text-muted mt-6 max-w-lg">
              Independent prototype using fictional sample data — built for Hack-A-Throne 2027 (PS12). No live payments, government seals or registry lookups.
            </p>
          </div>
          <InteractiveCaseWorkbench />
        </div>
      </section>

      <div className="max-w-public mx-auto px-4 md:px-6 py-12 md:py-16 space-y-16">
        {/* Live Published Calls */}
        <Section
          title="Published pilot challenges"
          subtitle="Live published calls across municipal departments and sectors."
          actions={<Link to="/challenges" className="btn-secondary btn-sm">View all challenges <ArrowRight size={14} aria-hidden="true" /></Link>}
        >
          {latest.isLoading ? <LoadingBlock rows={3} /> : latest.isError ? <ErrorPanel error={latest.error} onRetry={() => latest.refetch()} /> : (
            openFirst.length === 0 ? (
              <EmptyState title="No published calls yet" action={<Link to="/departments" className="btn-secondary btn-sm">How departments publish</Link>}>
                Published calls appear here as soon as a department freezes and publishes a round.
              </EmptyState>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
                {openFirst.map((c) => <ChallengeCard key={c.id} c={c} />)}
              </div>
            )
          )}
        </Section>

        {/* Two routes -> One rubric */}
        <section className="sheet p-6 md:p-8 bg-white">
          <div className="grid lg:grid-cols-[1fr_1.15fr] gap-8 items-center">
            <div>
              <p className="kicker text-teal mb-2">Dual discovery · zero favouritism</p>
              <h2 className="font-serif text-3xl text-ink">Two ways in. One published rubric.</h2>
              <p className="text-muted mt-3 text-[15px] leading-relaxed">
                Departments can publish an open call first, or search opted-in startups and save a private research list before inviting them. An invitation grants zero extra evaluation marks — invited and public bidders enter the same URL, deadline and blind review.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Link to="/how-it-works" className="btn-secondary btn-sm">Read the full worked example</Link>
                <Link to="/sign-up/department" className="btn-ghost btn-sm">Request department access →</Link>
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-md border border-rule bg-paper/55 p-4">
                <span className="inline-flex h-8 w-8 rounded bg-teal-soft text-teal items-center justify-center mb-2"><Layers size={16} aria-hidden="true" /></span>
                <p className="font-semibold text-sm">Approach A · Challenge first</p>
                <p className="text-[13px] text-muted mt-1">Draft with local rules assistant, simulate eligibility impact and contract loopholes, then publish once.</p>
              </div>
              <div className="rounded-md border border-rule bg-paper/55 p-4">
                <span className="inline-flex h-8 w-8 rounded bg-amber-bg text-amber-text items-center justify-center mb-2"><Search size={16} aria-hidden="true" /></span>
                <p className="font-semibold text-sm">Approach B · Search first</p>
                <p className="text-[13px] text-muted mt-1">Match capability tags deterministically (e.g. 2 of 3 tags = 67%), save privately, compare up to three, and invite.</p>
              </div>
              <div className="rounded-md border border-rule bg-paper/55 p-4">
                <span className="inline-flex h-8 w-8 rounded bg-teal-soft text-teal items-center justify-center mb-2"><Scale size={16} aria-hidden="true" /></span>
                <p className="font-semibold text-sm">Blind scoring & selection</p>
                <p className="text-[13px] text-muted mt-1">Conflict-checked experts score anonymous aliases on frozen weights. Final scores lock before reveal.</p>
              </div>
              <div className="rounded-md border border-rule bg-paper/55 p-4">
                <span className="inline-flex h-8 w-8 rounded bg-teal-soft text-teal items-center justify-center mb-2"><SlidersHorizontal size={16} aria-hidden="true" /></span>
                <p className="font-semibold text-sm">Two-sided accountability</p>
                <p className="text-[13px] text-muted mt-1">Track startup certificates, city permissions and overlapping delay windows separately — no blame-shifting.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Four step spine */}
        <Section title="From operational problem to defensible decision" subtitle="Every step leaves an append-only audit trail.">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              { n: '01', t: 'Stress-test the brief', d: 'Check eligibility exclusions (2/8 → 6/8) and per-zone coverage loopholes before freezing the round.' },
              { n: '02', t: 'Score at arm’s length', d: 'Assigned experts inspect redacted proposals under random aliases after declaring conflicts.' },
              { n: '03', t: 'Verify raw evidence', d: 'A locked city schedule and versioned completion log turn CSV claims into auditable counts and diffs.' },
              { n: '04', t: 'Split the final answers', d: 'Target attainment, finance eligibility and city-wide expansion stay independent with named owners.' }
            ].map((s) => (
              <div key={s.n} className="border-t-2 border-teal pt-3.5">
                <p className="font-mono text-[12px] font-semibold text-teal">{s.n}</p>
                <h3 className="font-semibold text-[15.5px] mt-1">{s.t}</h3>
                <p className="text-[13.5px] text-muted mt-1.5 leading-relaxed">{s.d}</p>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

function ChallengeCard({ c }: { c: any }) {
  const open = c.status === 'OPEN';
  const metricText = c.measurementMode === 'REVIEWED_METRIC' && c.metric
    ? `${c.metric.operator} ${c.metric.target} ${c.metric.unit}`
    : `≥ ${c.targetPercent}% on time`;
  return (
    <Link to={`/challenges/${c.slug}`} className="sheet p-5 flex flex-col hover:border-teal hover:shadow-sheet transition-all group h-full">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge value={c.status} tone={open ? 'status-good' : 'status-neutral'} />
          <span className="status-neutral capitalize">{c.sector || 'civic'}</span>
        </div>
        <span className="font-mono text-[11.5px] text-muted">{c.code} · v{c.version}</span>
      </div>
      <h3 className="font-serif text-[21px] leading-[1.24] text-ink group-hover:text-teal transition-colors">{c.title}</h3>
      <p className="text-[13.5px] text-muted mt-2 line-clamp-2 flex-1">{c.outcome}</p>
      {(c.tags ?? []).length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {(c.tags as string[]).slice(0, 3).map((t) => (
            <span key={t} className="font-mono text-[11px] bg-paper border border-rule/80 text-muted px-2 py-0.5 rounded">{t}</span>
          ))}
        </div>
      )}
      <dl className="mt-4 pt-3 border-t border-rule grid grid-cols-2 gap-x-3 gap-y-2 text-[12.5px]">
        <div>
          <dt className="text-muted">Ceiling</dt>
          <dd className="font-semibold text-ink tnum">{formatINR(c.budgetPaise)}</dd>
        </div>
        <div>
          <dt className="text-muted">Trial & target</dt>
          <dd className="font-medium text-ink tnum">{c.trialDays}d · {metricText}</dd>
        </div>
        <div className="col-span-2 flex items-center justify-between gap-2 text-muted pt-1">
          <span className="truncate">{c.organisationName}</span>
          <span className="shrink-0 whitespace-nowrap font-medium text-teal inline-flex items-center gap-1">
            {open ? 'View brief' : 'View record'} <ArrowRight size={13} aria-hidden="true" />
          </span>
        </div>
      </dl>
    </Link>
  );
}

const EMPTY_FILTERS = { q: '', sector: '', geography: '', stage: '', closing: 'all', sort: 'closingSoon', page: '1' };

export function ChallengesPage() {
  const [sp, setSp] = useSearchParams();
  const filters = useMemo(() => ({ ...EMPTY_FILTERS, ...Object.fromEntries(sp.entries()) }), [sp]);
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v && v !== 'all' && !(k === 'sort' && v === 'closingSoon') && !(k === 'page' && v === '1')) query.set(k, v);
  });
  query.set('pageSize', '9');
  const list = useQuery<{ items: any[]; total: number; page: number; pageSize: number; facets: { sectors: string[]; geographies: string[]; stages: string[] } }>({
    queryKey: ['public', 'challenges', query.toString()],
    queryFn: () => api(`/api/v1/public/challenges?${query.toString()}`),
    placeholderData: (prev) => prev
  });
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => {
      if (!v || v === 'all' || (k === 'sort' && v === 'closingSoon') || (k === 'page' && v === '1')) next.delete(k);
      else next.set(k, v);
    });
    if (!('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };
  const hasFilters = sp.toString() !== '';
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-12">
      <PageHeader
        kicker="Public registry"
        title="Published challenges"
        description="Browse open calls accepting proposals and closed rounds retained as public decision records. Every deadline is displayed in IST."
      />

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="inline-flex rounded-md border border-rule bg-white p-0.5 text-[13px]" role="group" aria-label="Status filter">
          {[
            ['all', 'All published'],
            ['month', 'Open · 30 days'],
            ['closed', 'Closed & decided']
          ].map(([k, label]) => {
            const active = filters.closing === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => set({ closing: k! })}
                className={`px-3 py-1.5 rounded font-medium transition-colors ${active ? 'bg-teal text-white' : 'text-muted hover:text-ink'}`}
              >
                {label}
              </button>
            );
          })}
        </div>
        {hasFilters && (
          <ActionButton variant="ghost" className="btn-sm" onClick={() => setSp(new URLSearchParams(), { replace: true })}>
            <X size={14} aria-hidden="true" /> Reset filters
          </ActionButton>
        )}
      </div>

      <form role="search" className="sheet p-4 grid sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr] gap-3 items-end mb-6" onSubmit={(e) => e.preventDefault()}>
        <Field label="Search" htmlFor="ch-q">
          <Input id="ch-q" type="search" placeholder="Waste collection, water leak, BRTS…" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        </Field>
        <Field label="Sector" htmlFor="ch-sector">
          <Select id="ch-sector" value={filters.sector} onChange={(e) => set({ sector: e.target.value })}>
            <option value="">All sectors</option>
            {(list.data?.facets.sectors ?? []).map((s) => <option key={s} value={s}>{humanise(s)}</option>)}
          </Select>
        </Field>
        <Field label="City / region" htmlFor="ch-geo">
          <Select id="ch-geo" value={filters.geography} onChange={(e) => set({ geography: e.target.value })}>
            <option value="">All locations</option>
            {(list.data?.facets.geographies ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Sort" htmlFor="ch-sort">
          <Select id="ch-sort" value={filters.sort} onChange={(e) => set({ sort: e.target.value })}>
            <option value="closingSoon">Closing soonest</option>
            <option value="newest">Newest published</option>
            <option value="title">Title A–Z</option>
          </Select>
        </Field>
      </form>

      {list.isLoading ? <LoadingBlock rows={4} label="Loading published challenges" /> : list.isError ? <ErrorPanel error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <p className="text-[13px] text-muted mb-4" role="status">
            Showing <span className="font-semibold text-ink tnum">{list.data!.total}</span> published challenge{list.data!.total === 1 ? '' : 's'}
          </p>
          {list.data!.items.length === 0 ? (
            <EmptyState title="No challenges match these filters" action={hasFilters ? <ActionButton variant="secondary" onClick={() => setSp(new URLSearchParams())}>Reset filters</ActionButton> : undefined}>
              Try widening the status filter or clearing the search text.
            </EmptyState>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">{list.data!.items.map((c) => <ChallengeCard key={c.id} c={c} />)}</div>
          )}
          {pages > 1 && (
            <nav aria-label="Pagination" className="flex items-center justify-center gap-3 mt-8">
              <ActionButton variant="secondary" className="btn-sm" disabled={Number(filters.page) <= 1} onClick={() => set({ page: String(Number(filters.page) - 1) })}>Previous</ActionButton>
              <span className="text-sm text-muted tnum">Page {filters.page} of {pages}</span>
              <ActionButton variant="secondary" className="btn-sm" disabled={Number(filters.page) >= pages} onClick={() => set({ page: String(Number(filters.page) + 1) })}>Next</ActionButton>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

export function ChallengeDetailPage() {
  const { slug } = useParams();
  const { me } = useAuth();
  const loc = useLocation();
  const detail = useQuery<{ challenge: any; round: any; myContext: any }>({
    queryKey: ['public', 'challenge', slug],
    queryFn: () => api(`/api/v1/public/challenges/${slug}`)
  });
  if (detail.isLoading) return <div className="max-w-public mx-auto px-4 py-10"><LoadingBlock rows={5} /></div>;
  if (detail.isError) {
    const status = (detail.error as any)?.status;
    return <div className="max-w-public mx-auto px-4 py-10">{status === 404 ? <EmptyState title="Challenge not found" action={<Link to="/challenges" className="btn-secondary">Browse challenges</Link>}>This brief may be unpublished or the link may be wrong.</EmptyState> : <ErrorPanel error={detail.error} onRetry={() => detail.refetch()} />}</div>;
  }
  const { round, myContext } = detail.data!;
  const open = round.status === 'OPEN';
  const ctx = myContext;
  const isStartup = Boolean(ctx);
  const w = round.weights ?? { quality: 50, rollout: 30, costValue: 20 };

  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-10">
      <nav aria-label="Breadcrumb" className="text-[13px] text-muted mb-4">
        <Link to="/challenges" className="link">Challenges</Link> <span className="mx-1">/</span> <span className="font-mono">{round.code}</span>
      </nav>
      <div className="grid lg:grid-cols-[1fr_340px] gap-8 items-start">
        <div className="min-w-0 space-y-6">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2.5">
              <StatusBadge value={round.status} tone={open ? 'status-good' : 'status-neutral'} />
              <span className="font-mono text-[12px] text-muted">{round.code} · Version {round.version}</span>
              <span className="text-[12.5px] text-muted">· {round.organisation.name}</span>
            </div>
            <h1 className="font-serif text-3xl md:text-[40px] leading-[1.12] text-ink">{round.title}</h1>
            <p className="text-[16.5px] text-muted mt-3 leading-relaxed">{round.outcome}</p>
          </div>

          <Section title="The need and scope">
            <div className="sheet p-5 md:p-6 space-y-4 text-[15px]">
              <div><h3 className="kicker mb-1">Current operational issue</h3><p>{round.currentIssue}</p></div>
              <div><h3 className="kicker mb-1">Controlled pilot scope</h3><p>{round.scope}</p></div>
              <div><h3 className="kicker mb-1">Baseline</h3><p>{round.baseline ? round.baseline : <span className="text-muted">Not asserted before trial: {round.baselineUnavailableReason || 'reason not recorded.'}</span>}</p></div>
              <div className="grid sm:grid-cols-3 gap-4 rule-t pt-4 text-sm">
                <div><p className="kicker">Sector</p><p className="mt-0.5 font-medium">{humanise(round.sector)}</p></div>
                <div><p className="kicker">Location</p><p className="mt-0.5 font-medium">{round.geography}</p></div>
                <div><p className="kicker">Stage</p><p className="mt-0.5 font-medium">{humanise(round.stage)}</p></div>
              </div>
            </div>
          </Section>

          <Section title="Target, budget and milestones">
            <div className="sheet p-5 md:p-6">
              <dl className="grid sm:grid-cols-2 gap-5 text-sm">
                <div>
                  <dt className="kicker">Pilot budget ceiling</dt>
                  <dd className="text-2xl font-semibold mt-1 tnum text-ink">{formatINR(round.budgetPaise)}</dd>
                  <dd className="text-muted text-[12.5px] mt-0.5">Payable against independently verified milestones.</dd>
                </div>
                <div>
                  <dt className="kicker">Trial duration</dt>
                  <dd className="text-2xl font-semibold mt-1 tnum text-ink">{round.trialDays} days</dd>
                  <dd className="text-muted text-[12.5px] mt-0.5">{round.correctionWindowDays}-day evidence correction window after trial end.</dd>
                </div>
                <div>
                  <dt className="kicker">Success target ({round.measurementMode === 'REVIEWED_METRIC' ? 'reviewed metric' : 'verified pickups'})</dt>
                  <dd className="text-2xl font-semibold mt-1 tnum text-teal">
                    {round.measurementMode === 'REVIEWED_METRIC' && round.metric ? `${round.metric.operator} ${round.metric.target} ${round.metric.unit}` : `≥ ${round.targetPercent}%`}
                  </dd>
                </div>
                <div>
                  <dt className="kicker">Measurement & evidence source</dt>
                  <dd className="mt-1 text-[13.5px]">{round.measurementFormula || round.measurementMode}</dd>
                  <dd className="text-muted text-[12.5px] mt-1">Custodian: {round.evidenceSource || 'Department operations desk'}</dd>
                </div>
              </dl>
              {round.milestones?.length ? (
                <div className="rule-t mt-5 pt-4">
                  <p className="kicker mb-2.5">Payment milestones ({round.milestones.length})</p>
                  <ul className="divide-y divide-rule/70 text-sm">
                    {round.milestones.map((m: any) => (
                      <li key={m.key} className="py-2.5 flex flex-wrap justify-between gap-2 items-center">
                        <span><span className="font-mono text-[12px] text-teal font-semibold mr-2">{m.key}</span><span className="font-medium">{m.title}</span></span>
                        <span className="tnum font-semibold">{formatINR(m.amountPaise)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </Section>

          <Section title="Eligibility requirements">
            <div className="sheet p-5 md:p-6">
              <ul className="space-y-3">
                {round.eligibilityRequirements.map((r: any) => (
                  <li key={r.key} className="flex gap-3">
                    <ShieldCheck size={17} className="text-teal mt-0.5 shrink-0" aria-hidden="true" />
                    <div><p className="font-medium text-sm">{r.label}</p><p className="text-[13.5px] text-muted">{r.reason}</p></div>
                  </li>
                ))}
              </ul>
              {round.eligibilityRationale && <p className="text-[13.5px] text-muted rule-t mt-4 pt-3">{round.eligibilityRationale}</p>}
            </div>
          </Section>

          <Section title="Published evaluation rubric">
            <div className="sheet p-5 md:p-6 text-sm space-y-4">
              <div className="h-3.5 rounded-full overflow-hidden flex border border-rule/60" role="img" aria-label={`Weights: Quality ${w.quality}%, Rollout ${w.rollout}%, Cost value ${w.costValue}%`}>
                <div style={{ width: `${w.quality}%` }} className="bg-teal" />
                <div style={{ width: `${w.rollout}%` }} className="bg-[#3D7E73]" />
                <div style={{ width: `${w.costValue}%` }} className="bg-[#C0893D]" />
              </div>
              <div className="grid sm:grid-cols-3 gap-4">
                {[
                  { l: 'Technical delivery', v: w.quality, c: 'bg-teal' },
                  { l: 'Rollout plan', v: w.rollout, c: 'bg-[#3D7E73]' },
                  { l: 'Cost value', v: w.costValue, c: 'bg-[#C0893D]' }
                ].map((x) => (
                  <div key={x.l} className="flex items-start gap-2.5">
                    <span className={`h-2.5 w-2.5 rounded-full mt-1.5 shrink-0 ${x.c}`} aria-hidden="true" />
                    <div><p className="kicker">{x.l}</p><p className="text-xl font-semibold tnum">{x.v}%</p></div>
                  </div>
                ))}
              </div>
              <p className="text-muted text-[13.5px]">Invited and open applicants are scored anonymously on these frozen weights. Higher cost-value marks indicate stronger value within budget.</p>
              {round.tieProcess && <p className="text-[13.5px] text-muted"><span className="font-medium text-ink">Tie resolution:</span> {round.tieProcess}</p>}
            </div>
          </Section>

          {round.publicFiles?.length ? (
            <Section title="Public files">
              <ul className="sheet divide-y divide-rule">
                {round.publicFiles.map((f: any) => (
                  <li key={f.id} className="p-3.5 flex items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2 min-w-0"><FileText size={16} className="text-muted shrink-0" aria-hidden="true" /><span className="truncate">{f.name}</span></span>
                    <a href={`/api/v1/files/${f.id}`} className="link shrink-0" target="_blank" rel="noreferrer">Open</a>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          <Section title="Public clarifications">
            <div className="sheet p-5 md:p-6">
              {round.clarifications?.length ? (
                <ol className="divide-y divide-rule">{round.clarifications.map((c: any) => (
                  <li key={c.id} className="py-3.5 first:pt-0 last:pb-0">
                    <p className="text-sm font-medium text-ink"><span className="font-mono text-[11px] text-teal mr-2">Q</span>{c.question}</p>
                    <p className="text-[14px] mt-1.5 text-muted"><span className="font-mono text-[11px] text-muted mr-2">A</span>{c.answer}</p>
                    <p className="text-[12px] text-muted mt-1.5">{fmtIST(c.createdAt)}</p>
                  </li>
                ))}</ol>
              ) : <p className="text-sm text-muted">No clarifications have been published for this round. Every officer answer is appended here so all applicants see identical information.</p>}
            </div>
          </Section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24">
          <Card>
            <p className="kicker">{open ? 'Application deadline' : 'Round status'}</p>
            <p className="text-lg font-semibold mt-1 flex items-center gap-2 text-ink">
              {open ? <CalendarClock size={18} className="text-teal shrink-0" aria-hidden="true" /> : <CheckCircle2 size={18} className="text-muted shrink-0" aria-hidden="true" />}
              <span>{open ? fmtIST(round.closeAt) : humanise(round.status)}</span>
            </p>
            <p className="text-[13px] text-muted mt-1.5">
              {open
                ? 'All times in Asia/Kolkata. Late submissions at or after the closing instant are automatically rejected.'
                : `Closed on ${fmtIST(round.closeAt)}. This brief remains published as an open procurement record.`}
            </p>
            <div className="mt-4">
              {!open ? (
                <Link to="/challenges" className="btn-secondary w-full">Browse open challenges</Link>
              ) : !me ? (
                <Link to="/sign-in" state={{ from: loc.pathname }} className="btn-primary w-full">Sign in to apply</Link>
              ) : isStartup ? (
                ctx.canApply ? (
                  <Link to={`/startup/challenges/${round.id}/apply`} className="btn-primary w-full">Apply to this challenge</Link>
                ) : (
                  <div className="space-y-2">
                    <p className="text-sm text-amber-text bg-amber-bg border border-amber-border rounded px-3 py-2">Your startup is not yet eligible to submit. Review the conditions below.</p>
                    <Link to="/startup/profile" className="btn-secondary w-full">Review organisation profile</Link>
                  </div>
                )
              ) : (
                <Link to={roleHome(me.activeWorkspace?.role ?? (me.user.platformAdmin ? 'PLATFORM_ADMIN' : null))} className="btn-secondary w-full">Open workspace</Link>
              )}
            </div>
          </Card>

          {isStartup && ctx?.eligibility && (
            <Card>
              <p className="kicker">Your eligibility · {ctx.organisationName}</p>
              <p className="text-sm font-semibold mt-1">{ctx.eligibility.eligible ? 'Eligible to apply' : 'Not yet eligible'}</p>
              <ul className="mt-3 space-y-1.5 text-sm">
                {(ctx.eligibility.checks ?? []).map((c: any, i: number) => (
                  <li key={i} className="flex justify-between gap-2"><span>{c.label}</span><span className={c.pass ? 'text-teal font-medium' : 'text-red-text font-medium'}>{c.pass ? 'Met' : humanise(c.code ?? c.reason ?? 'Not met')}</span></li>
                ))}
              </ul>
              {ctx.invitation && <p className="text-[12.5px] text-muted mt-3">Invitation: {humanise(ctx.invitation.status)}. Uses the same rubric and deadline.</p>}
              {ctx.bid && <p className="text-[12.5px] text-muted mt-1.5">Application: {humanise(ctx.bid.status)}.</p>}
            </Card>
          )}

          <Card>
            <p className="kicker">Schedule timeline</p>
            <ol className="mt-3 space-y-2.5 text-sm">
              {round.timeline.map((t: any) => (
                <li key={t.label} className="flex flex-col border-l-2 border-rule pl-3">
                  <span className="text-[12px] text-muted">{t.label}</span>
                  <span className="font-medium text-[13.5px]">{fmtIST(t.at)}</span>
                </li>
              ))}
            </ol>
          </Card>

          <p className="text-[12px] text-muted flex gap-1.5 leading-snug">
            <MapPin size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            Published by {round.organisation.name}. Fictional prototype record; private bids and contacts are never exposed here.
          </p>
        </aside>
      </div>
    </div>
  );
}

export function DepartmentsPage() {
  const { me } = useAuth();
  const [q, setQ] = useState('');
  const [sector, setSector] = useState('');
  const links = [
    { n: '01', t: 'Publish an open or invited call', d: 'Both discovery routes feed the exact same round, form, deadline and rubric. An invited firm competes with open applicants.' },
    { n: '02', t: 'Simulate fairness & contract loopholes', d: 'Preview how discretionary thresholds exclude startups (2/8 → 6/8) and test whether aggregate percentages let a zone be skipped.' },
    { n: '03', t: 'Score blind and decide once', d: 'Conflict-checked experts score anonymous aliases. The top-ranked bid is selected with a recorded reason.' },
    { n: '04', t: 'Verify outcomes & separate holds', d: 'Compare startup claims against locked city records. Hold finance on missing certificates and expansion on missing ward permits independently.' }
  ];
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-12">
      <PageHeader
        kicker="For departments"
        title="Publish a measurable pilot, not a rigid tender."
        description="Turn an operational problem into a time-bound trial with verified evidence, two-sided accountability and defensible handover records."
        actions={me?.activeWorkspace ? <Link to={roleHome(me.activeWorkspace.role)} className="btn-primary">Open workspace</Link> : <><Link to="/sign-up/department" className="btn-primary">Request department access</Link><Link to="/sign-in" className="btn-secondary">Sign in</Link></>}
      />
      <div className="grid lg:grid-cols-[1fr_360px] gap-8">
        <div className="space-y-4">
          {links.map((l) => (
            <div key={l.n} className="sheet p-5 flex gap-4">
              <span className="font-mono text-teal font-semibold text-sm mt-0.5">{l.n}</span>
              <div><h2 className="font-semibold text-[16px]">{l.t}</h2><p className="text-[14px] text-muted mt-1">{l.d}</p></div>
            </div>
          ))}
          <Notice kind="warn">A free-text department name never creates an approved organisation. First officers require independent platform review; subsequent officers require an invitation or named sponsor verification.</Notice>
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Directory matching preview</h2>
            <p className="text-[13.5px] text-muted mt-1">Approved officers can search opted-in startup profiles by capability tags after signing in.</p>
            <div className="mt-3 space-y-3">
              <Field label="Capability tags" htmlFor="dir-tags"><Input id="dir-tags" value={q} onChange={(e) => setQ(e.target.value)} placeholder="routing gps dispatch" /></Field>
              <Field label="Sector" htmlFor="dir-sector"><Select id="dir-sector" value={sector} onChange={(e) => setSector(e.target.value)}><option value="">Any sector</option><option value="sanitation">Sanitation</option><option value="water">Water</option><option value="mobility">Mobility</option><option value="health">Health</option></Select></Field>
              {q.trim() && (
                <p className="text-[13px] bg-teal-soft/60 border border-green-border rounded p-3 text-ink" role="status">
                  Deterministic relevance: <span className="font-mono">round(100 × matched / requested)</span>. For <span className="font-mono">routing, gps, dispatch</span>, WardPath matches 2 tags and displays <strong>67%</strong>. Neither relevance nor invitation affects evaluation score.
                </p>
              )}
              <Link to={me ? roleHome(me.activeWorkspace?.role) : '/sign-in'} className="btn-secondary btn-sm w-full">{me ? 'Open workspace search' : 'Sign in to search directory'}</Link>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export function HowItWorksPage() {
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-12">
      <PageHeader kicker="Worked walkthrough" title="One trial, three separate answers." description="The fictional VAD-01 waste-collection pilot demonstrates every safeguard end to end alongside open calls in water, mobility and health." />
      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <h2 className="font-serif text-2xl">The VAD-01 sequence</h2>
          <ol className="mt-4 space-y-3.5 text-[14px] list-decimal pl-5">
            <li>Department saves <strong>WardPath</strong> (invited) and opens the call publicly. <strong>LoopRoute</strong> applies through the open route under the same deadline and rubric.</li>
            <li>After close, the conflict-checked expert scores anonymised bids: <strong>LoopRoute 83.0</strong> (90 / 80 / 70) vs <strong>WardPath 80.5</strong> (80 / 75 / 90). LoopRoute wins.</li>
            <li>LoopRoute’s first claim contains 94 rows: P001–P088 plus P001–P006 repeated. Six repeats are excluded, leaving <strong>88 of 100</strong> (2 short).</li>
            <li>A versioned correction adds <strong>P089</strong> and <strong>P090</strong>, reaching <strong>90 of 100</strong>. An independent validator signs off.</li>
            <li>The startup milestone certificate is missing (holds <strong>finance</strong>) and three ward permissions are missing (hold <strong>expansion</strong>).</li>
            <li>Accepting the certificate queues exactly <strong>one ₹50,000 finance review</strong>. Clearing Wards C, D and E changes only expansion readiness.</li>
          </ol>
        </Card>
        <div className="space-y-6">
          <Card>
            <h2 className="font-serif text-2xl">Three independent decisions</h2>
            <dl className="mt-4 space-y-4 text-sm">
              <div className="border-l-2 border-teal pl-3"><dt className="font-semibold">Did the trial meet the target?</dt><dd className="text-muted mt-0.5">Derived from the current passing assessment and independent validator sign-off.</dd></div>
              <div className="border-l-2 border-[#C0893D] pl-3"><dt className="font-semibold">Can finance review the milestone?</dt><dd className="text-muted mt-0.5">Requires signed outcome + accepted startup certificate. Creates exactly one review case.</dd></div>
              <div className="border-l-2 border-ink/50 pl-3"><dt className="font-semibold">Can the department consider expansion?</dt><dd className="text-muted mt-0.5">Requires all milestones signed + all ward clearances. Missing permits never block earned payments.</dd></div>
            </dl>
          </Card>
          <Card>
            <h2 className="font-serif text-2xl">Also included across sectors</h2>
            <p className="text-[14px] text-muted mt-2">The local MongoDB database ships with live published calls in <strong>Vadodara (water)</strong>, <strong>Surat (mobility)</strong> and <strong>Ahmedabad (health)</strong>, plus a pre-filled <strong>street-light dispatch draft</strong> for demonstrating the Eligibility Impact Simulator and Tender Stress Test live.</p>
            <Link to="/challenges" className="btn-secondary btn-sm mt-4">Browse all published calls <ArrowRight size={14} aria-hidden="true" /></Link>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function AboutPage() {
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-12">
      <PageHeader kicker="About" title="PilotDocket" description="Independent prototype built for Hack-A-Throne 2027 · PS12." />
      <div className="sheet p-6 md:p-8 max-w-3xl space-y-4 text-[15px]">
        <p><span className="font-semibold">Official problem:</span> “Startup friendly public procurement mechanism that enables government departments to identify, pilot, procure and scale innovative solutions from eligible startups.”</p>
        <p>Every organisation, challenge, startup, person and figure in the seeded workspace is fictional sample data stored in MongoDB. The prototype never implies government ownership, a real departmental endorsement, a legally binding signature, actual fund transfers or access to a live government registry.</p>
        <p>External integrations (DPIIT Startup India certificate verification and GeM procurement handover) remain deliberately manual/mocked behind clean handover exports, keeping focus on verifiable pilot outcomes and two-sided accountability.</p>
        <p><Link to="/resources" className="link">Sample files</Link> · <Link to="/accessibility" className="link">Accessibility</Link> · <Link to="/help" className="link">Help</Link></p>
      </div>
    </div>
  );
}

export function HelpPage() {
  const faqs = [
    ['I did not receive the verification email', 'In local development, verification and password-reset emails are written to the local mail catcher folder rather than sent over the internet. Check the JSON file for your address and open its single-use link. Links expire automatically.'],
    ['I disagree with an assessment or a city log record', 'Startups can upload a reasoned correction while the correction window is open. Validators can return for correction or dispute evidence, which pauses finance and creates a field-check obligation.'],
    ['Why can I sign in but not open a workspace yet?', 'Email ownership is separate from organisation verification. A platform reviewer must approve your department or startup request before workspace permissions activate.'],
    ['Why is finance still waiting when performance passed?', 'Finance review requires both an independently signed passing result and an accepted milestone certificate from the startup. Missing ward permissions hold only expansion.'],
    ['Are payments, certificates or signatures real?', 'No. All acknowledgements, validations and simulated settlement references are prototype records stored in MongoDB. No money moves.'],
    ['Where are the sample CSV and JSON files?', 'Download schedule.csv, municipal.csv, claim-88/89/90.csv, exceptions.csv and sample briefs from the Demo data page.']
  ];
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-12">
      <PageHeader kicker="Help" title="Frequently asked questions" description="Answers about verification, evidence disputes, finance holds and prototype boundaries." />
      <div className="max-w-3xl space-y-3">
        {faqs.map(([q, a]) => (
          <details key={q} className="sheet p-4 group"><summary className="font-semibold cursor-pointer text-[15px]">{q}</summary><p className="text-[14px] text-muted mt-2 leading-relaxed">{a}</p></details>
        ))}
      </div>
    </div>
  );
}

function SimpleDoc({ title, kicker, children }: { title: string; kicker: string; children: ReactNode }) {
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-12">
      <PageHeader kicker={kicker} title={title} />
      <div className="sheet p-6 md:p-8 max-w-3xl space-y-4 text-[15px]">{children}</div>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <SimpleDoc kicker="Privacy" title="What this prototype stores">
      <p>PilotDocket stores accounts (name, email, Argon2id password hash), verification requests, memberships, challenges, bids, pilot evidence, uploaded files, notifications and audit events in MongoDB.</p>
      <p>Do not upload real personal identity documents, Aadhaar numbers or confidential government records. Onboarding forms intentionally omit Aadhaar and personal ID scans.</p>
      <p>Private files sit outside the web root behind server-side authorization checks. Sessions use HttpOnly cookies with CSRF protection and token rotation.</p>
    </SimpleDoc>
  );
}

export function TermsPage() {
  return (
    <SimpleDoc kicker="Terms" title="Prototype terms">
      <p>This is an independent prototype built for Hack-A-Throne 2027 (PS12). It is not a government portal and creates no legal, procurement or payment obligations.</p>
      <p>All seeded entities and amounts are fictional. Deterministic algorithms compute scores, eligibility counts, CSV matches and delay overlaps; authorised humans retain final decisions.</p>
    </SimpleDoc>
  );
}

export function AccessibilityPage() {
  return (
    <SimpleDoc kicker="Accessibility" title="Accessibility approach">
      <p>PilotDocket aims for WCAG 2.2 AA with semantic landmarks, skip links, visible focus rings, labelled fields, inline validation errors, text labels paired with status colour, and reduced-motion support.</p>
      <p>Mobile widths collapse workspace navigation into an accessible drawer, and timestamps are displayed explicitly in Asia/Kolkata with Indian numeral grouping.</p>
    </SimpleDoc>
  );
}

export function ResourcesPage() {
  const files = [
    { name: 'schedule.csv', label: 'Fixed city schedule', desc: 'pickup_id,due_at for P001–P100, all due 2027-01-25T10:00:00+05:30.' },
    { name: 'municipal.csv', label: 'City completion log', desc: 'P001–P090 on time, P091 late (10:08), P092–P100 absent.' },
    { name: 'claim-88.csv', label: 'First claim snapshot (94 rows)', desc: 'P001–P088 plus P001–P006 repeated → 88 verified, 2 short.' },
    { name: 'claim-89.csv', label: 'Correction 1 (95 rows)', desc: 'Full snapshot plus P089 → 89 of 100.' },
    { name: 'claim-90.csv', label: 'Correction 2 (96 rows)', desc: 'Full snapshot plus P090 → 90 of 100, ready for sign-off.' },
    { name: 'exceptions.csv', label: 'Exception sample', desc: 'P001, P001, P091, P092, P999 → accepted, repeat, late, missing log, unknown.' },
    { name: 'water-response-example.json', label: 'Reviewed metric example', desc: 'Median water-leak response time: baseline 18 h, target ≤ 12 h, observed 11.5 h.' },
    { name: 'sample-brief.json', label: 'Importable sample brief', desc: 'Editable challenge brief JSON for the officer creation wizard.' }
  ];
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-12">
      <PageHeader kicker="Demo resources" title="Synthetic test datasets" description="Upload these through the ordinary officer and startup forms to reproduce every calculation live." />
      <div className="sheet divide-y divide-rule max-w-4xl">
        {files.map((f) => (
          <div key={f.name} className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-sm">{f.label} <span className="font-mono text-[11.5px] text-muted font-normal ml-1.5">{f.name}</span></p>
              <p className="text-[13px] text-muted mt-0.5">{f.desc}</p>
            </div>
            <a href={`/demo-files/${f.name}`} download={f.name} className="btn-secondary btn-sm shrink-0">Download</a>
          </div>
        ))}
      </div>
    </div>
  );
}

export function StatusMessage({ code, title, children }: { code: string; title: string; children: ReactNode }) {
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-16">
      <div className="max-w-lg">
        <p className="font-mono text-sm font-semibold text-teal">{code}</p>
        <h1 className="font-serif text-3xl mt-2">{title}</h1>
        <div className="text-muted mt-3">{children}</div>
        <div className="flex flex-wrap gap-3 mt-6"><Link to="/" className="btn-primary">Go to home</Link><Link to="/challenges" className="btn-secondary">Browse challenges</Link></div>
      </div>
    </div>
  );
}
export function NotFoundPage() { return <StatusMessage code="404" title="That page does not exist"><p>The link may be old, or the record may be private or unpublished.</p></StatusMessage>; }
export function ForbiddenPage() { return <StatusMessage code="403" title="Your role does not allow this page"><p>Your current workspace or assignment does not permit this action.</p></StatusMessage>; }
export function ServerErrorPage() { return <StatusMessage code="500" title="The server could not complete that request"><p>Your saved records are unchanged. Try again shortly.</p></StatusMessage>; }
