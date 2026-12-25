import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Bookmark, Download, ExternalLink, FileText, Plus } from 'lucide-react';
import { api, downloadFile, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtIST, humanise } from '../lib/format';
import { StartupMark, WardGrid } from '../components/brand';
import { EligibilityImpactChart, SelectionScoreChart, SourceSplitChart, TenderStressTestPanel } from '../components/charts';
import { ActionButton, Card, Checkbox, EmptyState, ErrorPanel, Field, Input, KeyValue, LoadingBlock, Modal, Notice, PageHeader, Section, Select, StatusBadge, TabsNav, Textarea } from '../components/ui';

// ------------------------------- Dashboard -------------------------------
export function GovDashboardPage() {
  const q = useQuery<any>({ queryKey: ['gov', 'dashboard'], queryFn: () => api('/api/v1/gov') });
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const stats = [
    { label: 'Open published calls', value: d.counts?.openChallenges ?? 0, hint: 'Accepting bids right now', to: '/gov/challenges' },
    { label: 'Drafts in progress', value: d.counts?.draftChallenges ?? 0, hint: 'Ready to simulate & publish', to: '/gov/challenges' },
    { label: 'Active pilots', value: d.counts?.activePilots ?? 0, hint: 'Under trial or sign-off', to: '/gov/pilots' },
    { label: 'Pending decisions', value: d.counts?.items ?? 0, hint: 'Prioritised actions below', to: '#worklist' }
  ];
  const kindTone = (kind: string) =>
    kind === 'DISPUTED_EVIDENCE' || kind === 'DISPUTED_TASK' ? 'border-l-red-text' : kind === 'CERTIFICATE_DUE' || kind === 'MISSING_PERMISSIONS' || kind === 'DRAFT' ? 'border-l-[#C0893D]' : 'border-l-teal';
  return (
    <div>
      <PageHeader
        title="What needs your decision?"
        description="A prioritised command view across your department’s live challenges, evaluations, obligations and pilot clearances."
        actions={
          <>
            <Link to="/gov/challenges/new" className="btn-primary"><Plus size={16} aria-hidden="true" />New challenge</Link>
            <Link to="/gov/startups" className="btn-secondary">Search startups</Link>
          </>
        }
      />
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5 mb-7">
        {stats.map((s) => (
          <Link key={s.label} to={s.to} className="sheet p-4 hover:border-teal transition-colors block">
            <p className="kicker">{s.label}</p>
            <p className="font-serif text-[32px] leading-tight text-ink tnum mt-1.5">{s.value}</p>
            <p className="text-[12.5px] text-muted mt-1">{s.hint}</p>
          </Link>
        ))}
      </div>
      <Section id="worklist" title="Decision worklist" subtitle={`Updated ${fmtIST(d.generatedAt)} · Priority order: blocking and overdue items first.`}>
        {(d.worklist ?? []).length === 0 ? (
          <EmptyState title="Nothing needs your decision right now" action={<Link to="/gov/challenges/new" className="btn-primary btn-sm">Start a new challenge</Link>}>
            Drafts, closing calls, bids awaiting selection, disputed records and missing permissions appear here as they arise.
          </EmptyState>
        ) : (
          <ul className="space-y-2.5">
            {d.worklist.map((w: any, i: number) => (
              <li key={i} className={`sheet p-4 border-l-4 ${kindTone(w.kind)} flex flex-col md:flex-row md:items-center justify-between gap-3`}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="status-neutral text-[11px]">{humanise(w.kind)}</span>
                    {w.dueAt && <span className="text-[12px] text-muted">Due {fmtIST(w.dueAt, 'd MMM yyyy')}</span>}
                    <span className="text-[12px] text-muted">· Owner: <strong className="font-medium text-ink">{w.owner}</strong></span>
                  </div>
                  <p className="font-semibold text-[15px] mt-1.5 text-ink">{w.title}</p>
                  <p className="text-[13.5px] text-muted mt-0.5">{w.why}</p>
                </div>
                <Link to={w.link} className="btn-secondary btn-sm shrink-0">{w.action} <ArrowRight size={14} aria-hidden="true" /></Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <div className="grid sm:grid-cols-3 gap-4 mt-8">
        <Link to="/gov/startups" className="sheet p-5 hover:border-teal transition-colors">
          <p className="kicker text-teal">Discovery route B</p>
          <p className="font-semibold mt-1">Search startup directory</p>
          <p className="text-[13px] text-muted mt-1">Match opted-in approved profiles by capability tags, save privately, compare up to three and invite to open calls.</p>
        </Link>
        <Link to="/gov/challenges" className="sheet p-5 hover:border-teal transition-colors">
          <p className="kicker text-teal">Discovery route A</p>
          <p className="font-semibold mt-1">Challenges & stress tests</p>
          <p className="text-[13px] text-muted mt-1">Draft in five steps, simulate eligibility exclusions and per-ward loopholes, then freeze and publish once.</p>
        </Link>
        <Link to="/gov/pilots" className="sheet p-5 hover:border-teal transition-colors">
          <p className="kicker text-teal">Evidence & accountability</p>
          <p className="font-semibold mt-1">Oversee awarded pilots</p>
          <p className="text-[13px] text-muted mt-1">Inspect CSV evidence matches, overlapping delay timelines, independent sign-offs, finance queues and clearances.</p>
        </Link>
      </div>
    </div>
  );
}

// ------------------------------- Challenges list -------------------------------
export function GovChallengesPage() {
  const q = useQuery<{ challenges: any[] }>({ queryKey: ['gov', 'challenges'], queryFn: () => api('/api/v1/gov/challenges') });
  return (
    <div>
      <PageHeader kicker="Officer workspace" title="Challenges and rounds" description="Each challenge has versioned rounds. A published round is frozen; a material change creates a new reviewed draft and preserves history." actions={<Link to="/gov/challenges/new" className="btn-primary"><Plus size={16} aria-hidden="true" />New challenge</Link>} />
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.challenges ?? []).length === 0 ? (
        <EmptyState title="No challenges yet" action={<Link to="/gov/challenges/new" className="btn-primary">Create the first draft</Link>}>Start from guided fields, a plain-language problem statement or an imported JSON brief.</EmptyState>
      ) : (
        <div className="space-y-3">
          {q.data!.challenges.map((c) => {
            const pub = c.publishedRound; const draft = c.draftRound;
            return (
              <Card key={c.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {pub ? <span className="status-good">Published · {humanise(pub.status)}</span> : <span className="status-neutral">Unpublished</span>}
                      {draft && <span className="status-pending">Draft revision v{draft.version}</span>}
                      {pub && <span className="font-mono text-[12px] text-muted">{pub.code} · v{pub.version}</span>}
                    </div>
                    <h2 className="font-serif text-xl mt-1.5">{c.title}</h2>
                    <p className="text-sm text-muted mt-1">{pub ? `Closes ${fmtIST(pub.closeAt)} · target ${pub.targetPercent}% · ₹${new Intl.NumberFormat('en-IN').format(Math.round((pub.budgetPaise ?? 0) / 100))}` : 'Draft not yet published.'}</p>
                    <p className="text-[12px] text-muted mt-1">Rounds: {(c.rounds ?? []).map((r: any) => `v${r.version} ${r.code} (${humanise(r.status)})`).join(' · ') || 'none'}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {draft && <Link to={`/gov/challenges/${c.id}/edit`} className="btn-primary btn-sm">{pub ? 'Edit draft revision' : 'Continue draft'}</Link>}
                    <Link to={`/gov/challenges/${c.id}`} className="btn-secondary btn-sm">Open</Link>
                    {pub && <Link to={`/challenges/${c.slug}`} className="btn-ghost btn-sm" target="_blank" rel="noreferrer">Public page <ExternalLink size={13} aria-hidden="true" /></Link>}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ------------------------------- New challenge -------------------------------
export function ChallengeNewPage() {
  const nav = useNavigate();
  const [mode, setMode] = useState<'guided' | 'plain' | 'json'>('guided');
  const [title, setTitle] = useState('');
  const [outcome, setOutcome] = useState('');
  const [text, setText] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [assist, setAssist] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [sample, setSample] = useState<any>(null);
  useEffect(() => { api('/api/v1/public/challenges/sample-json').then(setSample).catch(() => undefined); }, []);

  const createGuided = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api('/api/v1/gov/challenges', { body: { title: title.trim() || undefined } });
      if (outcome.trim()) await api(`/api/v1/gov/challenges/${r.challengeId}`, { method: 'PATCH', body: { outcome: outcome.trim(), expectedVersion: r.round.lockVersion } });
      nav(`/gov/challenges/${r.challengeId}/edit`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const runAssist = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api('/api/v1/gov/challenges', { body: {} });
      const a = await api(`/api/v1/gov/challenges/${r.challengeId}/draft-assist`, { body: { text } });
      setAssist({ ...a, challengeId: r.challengeId });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const applyAssist = async () => {
    if (!assist) return;
    setBusy(true); setErr(null);
    try {
      await api('/api/v1/gov/challenges/import', { body: { challengeId: assist.challengeId, brief: assist.suggestions ?? {} } });
      nav(`/gov/challenges/${assist.challengeId}/edit`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const importJson = async () => {
    setBusy(true); setErr(null);
    try {
      const brief = JSON.parse(jsonText);
      const r = await api('/api/v1/gov/challenges/import', { body: { brief } });
      nav(`/gov/challenges/${r.challengeId}/edit`);
    } catch (e) {
      if (e instanceof SyntaxError) setErr(new Error('The pasted text is not valid JSON. Check commas, quotes and braces.'));
      else setErr(e);
    } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHeader kicker="New challenge" title="Start a draft challenge" description="Choose how to start. Every method creates a server-side draft; nothing is public until you review and publish exactly one versioned round." />
      <TabsNav items={[{ key: 'guided', label: 'Guided fields' }, { key: 'plain', label: 'Plain language' }, { key: 'json', label: 'Structured JSON brief' }]} active={mode} onChange={(k) => setMode(k as any)} />
      {err ? <div className="mb-4"><ErrorPanel error={err} /></div> : null}
      {mode === 'guided' && (
        <Card>
          <h2 className="font-semibold">Guided start</h2>
          <p className="text-sm text-muted mt-1">Name the challenge and state the outcome. You will complete the remaining fields in the five-step editor.</p>
          <div className="mt-4 space-y-4 max-w-2xl">
            <Field label="Challenge title" htmlFor="cn-title"><Input id="cn-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Improve on-time waste collection in Vadodara" /></Field>
            <Field label="Outcome (optional now)" htmlFor="cn-outcome" hint="What should the trial test? Minimum 10 characters when saved."><Textarea id="cn-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} /></Field>
            <ActionButton busy={busy} onClick={createGuided}>Create draft and open editor</ActionButton>
          </div>
        </Card>
      )}
      {mode === 'plain' && (
        <div className="grid lg:grid-cols-2 gap-6 min-w-0 items-start">
          <Card className="min-w-0">
            <h2 className="font-semibold">Describe the problem in plain language</h2>
            <p className="text-sm text-muted mt-1">Uses <strong>Gemini AI</strong> (with transparent local-rule fallback) to draft a structured, outcome-based challenge, scan for restrictive wording, and immediately run deterministic loophole &amp; eligibility audits. Never decides awards.</p>
            <div className="mt-4 space-y-3">
              <Field label="Problem statement" htmlFor="cn-text"><Textarea id="cn-text" className="min-h-[160px]" value={text} onChange={(e) => setText(e.target.value)} placeholder="Our ward misses scheduled waste pickups and fuel costs are rising. We want at least 90% completed on time over 30 days within ₹50,000." /></Field>
              <div className="flex flex-wrap gap-2"><ActionButton busy={busy} onClick={runAssist} disabled={text.trim().length < 5}>Draft &amp; audit with AI</ActionButton><button type="button" className="btn-ghost btn-sm" onClick={() => setAssist(null)}>Clear suggestions</button></div>
            </div>
          </Card>
          <Card className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Draft suggestions &amp; audit</h2>
              {assist && <span className={assist.provider === 'gemini' ? 'status-good' : 'status-neutral'}>{assist.provider === 'gemini' ? `Gemini · ${assist.model}` : 'Local rules fallback'}</span>}
            </div>
            {!assist ? <p className="text-sm text-muted mt-2">Suggestions, restrictive-clause warnings, and automatic loophole/eligibility checks appear here before anything is saved.</p> : (
              <div className="mt-3 space-y-3">
                <Notice kind={assist.provider === 'gemini' ? 'good' : 'warn'}>{assist.label} {assist.aiNotice}</Notice>
                {assist.audit && (
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <div className="rounded-lg border border-rule bg-paper/60 p-3 text-[12.5px]">
                      <p className="kicker">Eligibility impact</p>
                      <p className="font-semibold text-ink tnum mt-1">{assist.audit.eligibilityImpact?.eligibleCount ?? 0} / {assist.audit.eligibilityImpact?.denominator ?? 0} eligible</p>
                      <p className="text-muted mt-0.5">Turnover ₹{assist.audit.eligibilityImpact?.minTurnoverLakh ?? 0}L · {assist.audit.eligibilityImpact?.minYears ?? 0} yrs</p>
                    </div>
                    <div className={`rounded-lg border p-3 text-[12.5px] ${assist.audit.stressTest?.loopholeFound ? 'border-amber-border bg-amber-bg/60' : 'border-green-border bg-green-bg/50'}`}>
                      <p className="kicker">Loophole stress test</p>
                      <p className="font-semibold text-ink mt-1">{assist.audit.stressTest?.loopholeFound ? 'Loophole detected' : 'No zero-service loophole'}</p>
                      <p className="text-muted mt-0.5 line-clamp-2">{assist.audit.stressTest?.recommendation}</p>
                    </div>
                  </div>
                )}
                {assist.clauseWarnings?.length > 0 && (
                  <div className="rounded-lg border border-amber-border bg-amber-bg/60 p-3 text-sm">
                    <p className="kicker text-amber-text">Restrictive / ambiguous clause scanner</p>
                    <ul className="mt-1 text-[13px] list-disc pl-5 space-y-0.5">{assist.clauseWarnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
                  </div>
                )}
                <div><p className="kicker">Template / sector</p><p className="text-sm">{humanise(assist.template)}</p></div>
                {assist.notes?.length > 0 && <ul className="text-sm text-muted list-disc pl-5">{assist.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>}
                {assist.missing?.length > 0 && <div><p className="kicker">Still missing</p><ul className="text-sm list-disc pl-5">{assist.missing.map((m: string, i: number) => <li key={i}>{m}</li>)}</ul></div>}
                <div><p className="kicker">Suggested field values</p><pre className="text-[12px] bg-paper border border-rule rounded p-3 overflow-x-auto max-h-56 max-w-full whitespace-pre-wrap break-words">{JSON.stringify(assist.suggestions, null, 2)}</pre></div>
                <ActionButton busy={busy} onClick={applyAssist}>Apply suggestions and open editor</ActionButton>
              </div>
            )}
          </Card>
        </div>
      )}
      {mode === 'json' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <Card>
            <h2 className="font-semibold">Import a structured JSON brief</h2>
            <p className="text-sm text-muted mt-1">Upload or paste a brief. Imported fields are a draft; missing fields and warnings remain to complete before publication. An invalid example is rejected with field errors.</p>
            <div className="mt-3 space-y-3">
              <Field label="Choose a JSON file" htmlFor="cn-file"><Input id="cn-file" type="file" accept=".json,application/json" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setJsonText(await f.text()); }} /></Field>
              <Field label="Or paste JSON" htmlFor="cn-json"><Textarea id="cn-json" className="font-mono text-[13px] min-h-[220px]" value={jsonText} onChange={(e) => setJsonText(e.target.value)} /></Field>
              <div className="flex flex-wrap gap-2">
                <ActionButton busy={busy} onClick={importJson} disabled={!jsonText.trim()}>Import as draft</ActionButton>
                {sample && <ActionButton variant="secondary" onClick={() => setJsonText(JSON.stringify(sample, null, 2))}>Load sample brief</ActionButton>}
                <ActionButton variant="ghost" onClick={() => downloadFile('/api/v1/public/challenges/sample-json', 'sample-brief.json')}><Download size={15} aria-hidden="true" />Download sample JSON</ActionButton>
              </div>
            </div>
          </Card>
          <Card>
            <h2 className="font-semibold">About the sample</h2>
            <pre className="text-[12px] bg-paper border border-rule rounded p-3 overflow-x-auto mt-2">{JSON.stringify(sample, null, 2)}</pre>
            <p className="text-[12px] text-muted mt-2">Amounts in the import are rupees and converted once to integer paise. Imported drafts are never auto-published or marked reviewed.</p>
          </Card>
        </div>
      )}
    </div>
  );
}

// ------------------------------- Five-step editor -------------------------------
const toStringOrEmpty = (v: any) => (v === null || v === undefined ? '' : String(v));
const toLocalInput = (iso: any) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  // datetime-local in the officer's browser; interpreted as IST on save with an explicit offset.
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}`;
};
const fromLocalInput = (v: string) => {
  if (!v) return '';
  const trimmed = v.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00+05:30`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}+05:30`;
  return trimmed;
};

function stepForField(field: string): number {
  const f = String(field || '');
  if (/^(closeAt|trialStartAt|trialDays|correctionWindowDays|budgetINR|milestones|targetPercent|measurementMode|metric|measurementFormula|evidenceSource)/.test(f)) return 2;
  if (/^(eligibility|eligibilityRationale|discretionaryApproval)/.test(f)) return 3;
  if (/^(weights|reviewerPlan|reviewerPlanNote|tieProcess|dataIpTerms|security|riskPrompts)/.test(f)) return 4;
  return 1;
}

export function ChallengeEditPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['gov', 'challenge', id], queryFn: () => api(`/api/v1/gov/challenges/${id}`) });
  const reviewersQ = useQuery<{ reviewers: any[] }>({ queryKey: ['gov', 'reviewers'], queryFn: () => api('/api/v1/gov/reviewers') });
  const [step, setStep] = useState(1);
  const [f, setF] = useState<any>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [impact, setImpact] = useState<any>(null);
  const [impactBusy, setImpactBusy] = useState(false);
  const [sim, setSim] = useState({ minTurnoverLakh: 0, minYears: 0 });
  const [assistText, setAssistText] = useState('');
  const [assistResult, setAssistResult] = useState<any>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [approval, setApproval] = useState({ policyRef: '', reason: '' });

  useEffect(() => {
    if (!q.data?.draftRound) return;
    const r = q.data.draftRound;
    setF({
      title: r.title ?? '', outcome: r.outcome ?? '', sector: r.sector ?? '', geography: r.geography ?? '', stage: r.stage ?? 'pilot',
      currentIssue: r.currentIssue ?? '', baseline: r.baseline ?? '', baselineUnavailableReason: r.baselineUnavailableReason ?? '',
      responsibleOfficer: r.responsibleOfficer ?? '', visibility: r.visibility ?? 'PUBLIC',
      trialDays: r.trialDays ?? 30, scope: r.scope ?? '', budgetINR: r.budgetINR ?? 0,
      milestones: (r.milestones ?? []).length ? r.milestones.map((m: any) => ({ key: m.key, title: m.title, amountINR: m.amountINR ?? (m.amountPaise ?? 0) / 100, dueAt: m.dueAt ? toLocalInput(m.dueAt) : '', paymentConditions: m.paymentConditions ?? '', evidenceRequirements: m.evidenceRequirements ?? '' })) : [{ key: 'M1', title: 'Milestone M1', amountINR: r.budgetINR ?? 0, dueAt: '', paymentConditions: 'Payable after an independently signed passing result and accepted milestone certificate.', evidenceRequirements: 'Claim file, fixed schedule, municipal log, milestone certificate, independent validation.' }],
      targetPercent: r.targetPercent ?? 90, closeAt: toLocalInput(r.closeAt), trialStartAt: toLocalInput(r.trialStartAt),
      correctionWindowDays: r.correctionWindowDays ?? 7, measurementMode: r.measurementMode ?? 'ON_TIME_PICKUPS',
      measurementFormula: r.measurementFormula ?? '', evidenceSource: r.evidenceSource ?? '',
      metric: r.metric ?? { unit: 'hours', baseline: null, target: null, operator: '<=', source: '', observed: null },
      eligibility: { minTurnoverLakh: r.eligibility?.minTurnoverLakh ?? 0, minYears: r.eligibility?.minYears ?? 0, requireVerified: true, requireFieldReady: true },
      eligibilityRationale: r.eligibilityRationale ?? '', reviewerPlan: (r.reviewerPlan ?? []).map(String), reviewerPlanNote: r.reviewerPlanNote ?? '',
      weights: r.weights ?? { quality: 50, rollout: 30, costValue: 20 }, tieProcess: r.tieProcess ?? '',
      dataIpTerms: r.dataIpTerms ?? '', security: r.security ?? '', riskPrompts: r.riskPrompts ?? '',
      tags: (r.tags ?? []).join(', '), lockVersion: r.lockVersion
    });
    setSim({ minTurnoverLakh: r.eligibility?.minTurnoverLakh ?? 0, minYears: r.eligibility?.minYears ?? 0 });
    setDirty(false);
    setFiles((r.publicFileIds ?? []).map((fid: string) => ({ id: fid, name: `Attached file ${fid.slice(-6)}` })));
  }, [q.data?.draftRound?.id, q.data?.draftRound?.lockVersion]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  if (!d.draftRound) {
    return (
      <div>
        <PageHeader kicker={d.challenge.title} title="Published terms are frozen" description="This challenge has no editable draft. Material changes need a new reviewed round version with explicit notice and preserved history." />
        <div className="flex flex-wrap gap-2"><Link to={`/gov/challenges/${id}`} className="btn-primary">Open challenge</Link><Link to={`/gov/challenges/${id}/edit?revise=1`} className="btn-secondary" onClick={async (e) => { e.preventDefault(); try { const r = await api(`/api/v1/gov/challenges/${id}/revise`, { body: {} }); qc.invalidateQueries({ queryKey: ['gov', 'challenge', id] }); if (r.round?.id) await q.refetch(); } catch (e2) { setErr(e2); } }}>Create a draft revision</Link></div>
        {err ? <div className="mt-4"><ErrorPanel error={err} /></div> : null}
      </div>
    );
  }
  if (!f) return <LoadingBlock rows={5} />;
  const set = (k: string, v: any) => { setF((p: any) => ({ ...p, [k]: v })); setDirty(true); setFlash(null); };
  const setEl = (k: string, v: any) => { setF((p: any) => ({ ...p, eligibility: { ...p.eligibility, [k]: v } })); setDirty(true); };
  const setW = (k: string, v: number) => { setF((p: any) => ({ ...p, weights: { ...p.weights, [k]: v } })); setDirty(true); };

  const buildPatch = () => {
    const body: any = {
      expectedVersion: f.lockVersion,
      title: f.title, outcome: f.outcome, sector: f.sector, geography: f.geography, stage: f.stage,
      currentIssue: f.currentIssue, baseline: f.baseline ?? '', baselineUnavailableReason: f.baseline ? '' : f.baselineUnavailableReason,
      responsibleOfficer: f.responsibleOfficer, visibility: f.visibility, trialDays: Number(f.trialDays) || 30, scope: f.scope,
      budgetINR: Number(f.budgetINR) || 0,
      milestones: (f.milestones ?? []).filter((m: any) => m.title).map((m: any) => ({
        key: (m.key || 'M1').toUpperCase(), title: m.title, amountINR: Number(m.amountINR) || 0,
        dueAt: m.dueAt ? fromLocalInput(m.dueAt) : null, paymentConditions: m.paymentConditions ?? '', evidenceRequirements: m.evidenceRequirements ?? ''
      })),
      targetPercent: Number(f.targetPercent) || 0,
      correctionWindowDays: Number(f.correctionWindowDays) || 7,
      measurementMode: f.measurementMode, measurementFormula: f.measurementFormula, evidenceSource: f.evidenceSource,
      weights: { quality: Number(f.weights.quality), rollout: Number(f.weights.rollout), costValue: Number(f.weights.costValue) },
      eligibility: { minTurnoverLakh: Number(f.eligibility.minTurnoverLakh) || 0, minYears: Number(f.eligibility.minYears) || 0, requireVerified: true, requireFieldReady: true },
      eligibilityRationale: f.eligibilityRationale, reviewerPlan: (f.reviewerPlan ?? []).map(String), reviewerPlanNote: f.reviewerPlanNote,
      tieProcess: f.tieProcess, dataIpTerms: f.dataIpTerms, security: f.security, riskPrompts: f.riskPrompts,
      tags: String(f.tags || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
      publicFileIds: files.map((x) => x.id)
    };
    if (f.closeAt) body.closeAt = fromLocalInput(f.closeAt);
    if (f.trialStartAt) body.trialStartAt = fromLocalInput(f.trialStartAt);
    if (f.measurementMode === 'REVIEWED_METRIC' && f.metric) {
      body.metric = { unit: f.metric.unit || 'hours', baseline: f.metric.baseline === '' || f.metric.baseline === null ? null : Number(f.metric.baseline), target: Number(f.metric.target), operator: f.metric.operator || '<=', source: f.metric.source || '', observed: f.metric.observed === '' || f.metric.observed === null ? null : Number(f.metric.observed) };
    } else body.metric = null;
    if (approval.reason.trim().length >= 5 && (Number(f.eligibility.minTurnoverLakh) > 0 || Number(f.eligibility.minYears) > 0)) {
      body.discretionaryApproval = { policyRef: approval.policyRef || 'LOCAL-POLICY', reason: approval.reason };
    }
    return body;
  };

  const save = async (goNext = false): Promise<boolean> => {
    setBusy(true); setErr(null); setFlash(null);
    try {
      const r = await api(`/api/v1/gov/challenges/${id}`, { method: 'PATCH', body: buildPatch() });
      await q.refetch();
      qc.invalidateQueries({ queryKey: ['gov', 'challenges'] });
      setDirty(false);
      setFlash(`Draft saved. ${r.missing?.length ? `${r.missing.length} field(s) still need attention before publishing.` : 'All required fields look complete.'}`);
      if (goNext) setStep((s) => Math.min(5, s + 1));
      return true;
    } catch (e) { setErr(e); return false; } finally { setBusy(false); }
  };

  const loadImpact = async (turnover = sim.minTurnoverLakh, years = sim.minYears) => {
    setImpactBusy(true); setErr(null);
    try { setImpact(await api(`/api/v1/gov/challenges/${id}/impact?minTurnoverLakh=${Number(turnover) || 0}&minYears=${Number(years) || 0}`)); }
    catch (e) { setErr(e); } finally { setImpactBusy(false); }
  };
  const runAssist = async () => {
    setBusy(true); setErr(null);
    try { setAssistResult(await api(`/api/v1/gov/challenges/${id}/draft-assist`, { body: { text: assistText } })); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const applySuggestions = () => {
    if (!assistResult?.suggestions) return;
    setF((p: any) => ({ ...p, ...Object.fromEntries(Object.entries(assistResult.suggestions).filter(([k]) => !['metric'].includes(k))) }));
    setDirty(true); setAssistResult(null); setFlash('Suggestions applied to the form. Review every field before saving.');
  };
  const uploadFile = async (file: File) => {
    setBusy(true); setErr(null);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await api(`/api/v1/gov/challenges/${id}/files`, { form: fd });
      setFiles((p) => [...p, r.file]); setFlash(`Attached ${r.file.name} as public supporting material. It appears only after publication.`);
      await q.refetch();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const fixedRound = d.draftRound;
  const previewRound = { ...fixedRound, ...f, milestones: (f.milestones ?? []).map((m: any) => ({ ...m, amountPaise: Math.round((Number(m.amountINR) || 0) * 100) })) };
  const weightsTotal = Number(f.weights.quality) + Number(f.weights.rollout) + Number(f.weights.costValue);
  const milestoneTotal = (f.milestones ?? []).reduce((s: number, m: any) => s + (Number(m.amountINR) || 0), 0);
  const experts = (reviewersQ.data?.reviewers ?? []).filter((r: any) => r.role === 'EXPERT');
  const toggleReviewer = (userId: string, checked: boolean) => {
    setF((p: any) => {
      const cur: string[] = (p.reviewerPlan ?? []).map(String);
      const next = checked ? [...new Set([...cur, userId])] : cur.filter((x) => x !== userId);
      return { ...p, reviewerPlan: next };
    });
    setDirty(true);
    setFlash(null);
  };

  const stepTitles = ['Outcome and scope', 'Trial, budget and measurement', 'Eligibility gates', 'Evaluation and terms', 'Review and publish'];
  return (
    <div>
      <PageHeader kicker={`${d.challenge.title || 'Challenge'} · draft ${fixedRound.code}${d.publishedRound ? ' revision' : ''}`} title="Edit draft challenge" description="Five resumable steps. Work is saved on the server; unsaved edits are marked and the browser warns before leaving." actions={<Link to={`/gov/challenges/${id}`} className="btn-secondary">Open challenge page</Link>} />
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {draftBadge(dirty, flash)}
        {d.publishedRound && <span className="status-pending">Revision of published v{d.publishedRound.version}</span>}
      </div>
      <ol className="flex flex-wrap gap-2 mb-5" aria-label="Editor steps">
        {stepTitles.map((t, i) => (
          <li key={t}><button type="button" onClick={() => setStep(i + 1)} aria-current={step === i + 1 ? 'step' : undefined} className={`px-3 py-2 rounded border text-[13px] ${step === i + 1 ? 'border-teal bg-teal/10 text-teal font-medium' : 'border-rule bg-white text-muted hover:text-ink'}`}>{i + 1}. {t}</button></li>
        ))}
      </ol>
      {flash && <div className="mb-4"><Notice kind="good" live>{flash}</Notice></div>}
      {err ? <div className="mb-4"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_320px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          {step === 1 && (
            <Card>
              <h2 className="font-semibold">Step 1 · Outcome and scope</h2>
              <div className="mt-4 space-y-4">
                <Field label="Challenge title" htmlFor="e-title"><Input id="e-title" value={f.title} onChange={(e) => set('title', e.target.value)} /></Field>
                <Field label="Outcome (what the trial tests)" htmlFor="e-outcome"><Textarea id="e-outcome" value={f.outcome} onChange={(e) => set('outcome', e.target.value)} /></Field>
                <div className="grid sm:grid-cols-3 gap-4">
                  <Field label="Sector" htmlFor="e-sector"><Select id="e-sector" value={f.sector} onChange={(e) => set('sector', e.target.value)}><option value="">Select…</option><option value="sanitation">Sanitation</option><option value="water">Water</option><option value="mobility">Mobility</option><option value="health">Health</option><option value="education">Education</option><option value="other">Other</option></Select></Field>
                  <Field label="Geography" htmlFor="e-geo"><Input id="e-geo" value={f.geography} onChange={(e) => set('geography', e.target.value)} placeholder="Vadodara" /></Field>
                  <Field label="Stage" htmlFor="e-stage"><Select id="e-stage" value={f.stage} onChange={(e) => set('stage', e.target.value)}><option value="pilot">Pilot</option><option value="discovery">Discovery</option><option value="scale">Scale</option></Select></Field>
                </div>
                <Field label="Current issue" htmlFor="e-issue"><Textarea id="e-issue" value={f.currentIssue} onChange={(e) => set('currentIssue', e.target.value)} /></Field>
                <div className="grid sm:grid-cols-2 gap-4">
                  <Field label="Baseline (leave empty and give a reason if unavailable)" htmlFor="e-baseline"><Input id="e-baseline" value={f.baseline} onChange={(e) => set('baseline', e.target.value)} /></Field>
                  <Field label="Reason baseline is unavailable" htmlFor="e-baseline-reason"><Input id="e-baseline-reason" value={f.baselineUnavailableReason} onChange={(e) => set('baselineUnavailableReason', e.target.value)} /></Field>
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <Field label="Responsible officer" htmlFor="e-officer"><Input id="e-officer" value={f.responsibleOfficer} onChange={(e) => set('responsibleOfficer', e.target.value)} /></Field>
                  <Field label="Visibility" htmlFor="e-vis"><Select id="e-vis" value={f.visibility} onChange={(e) => set('visibility', e.target.value)}><option value="PUBLIC">Public call</option></Select></Field>
                </div>
                <Field label="Scope" htmlFor="e-scope"><Textarea id="e-scope" value={f.scope} onChange={(e) => set('scope', e.target.value)} /></Field>
                <Field label="Capability tags (comma-separated)" htmlFor="e-tags"><Input id="e-tags" value={f.tags} onChange={(e) => set('tags', e.target.value)} placeholder="routing, gps, dispatch" /></Field>
                <div className="border-t border-rule pt-4">
                  <h3 className="font-medium text-sm">Outcome-writing assistant</h3>
                  <p className="text-[13px] text-muted mt-1">Describe the problem in plain language. Local rules suggest fields and list what is still missing. Nothing is saved until you apply suggestions.</p>
                  <Textarea className="mt-2" value={assistText} onChange={(e) => setAssistText(e.target.value)} placeholder="Our ward misses scheduled waste pickups…" aria-label="Problem statement for assistant" />
                  <div className="flex flex-wrap gap-2 mt-2"><ActionButton variant="secondary" busy={busy} onClick={runAssist} disabled={assistText.trim().length < 5}>Suggest fields</ActionButton></div>
                  {assistResult && (
                    <div className="mt-3 space-y-2 text-sm">
                      <Notice kind="warn">{assistResult.label} {assistResult.aiNotice}</Notice>
                      {assistResult.missing?.length > 0 && <p>Still missing: {assistResult.missing.join('; ')}</p>}
                      {assistResult.notes?.length > 0 && <ul className="list-disc pl-5 text-muted">{assistResult.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>}
                      <pre className="text-[12px] bg-paper border border-rule rounded p-3 overflow-x-auto">{JSON.stringify(assistResult.suggestions, null, 2)}</pre>
                      <ActionButton variant="secondary" className="btn-sm" onClick={applySuggestions}>Apply suggestions to form</ActionButton>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}

          {step === 2 && (
            <Card>
              <h2 className="font-semibold">Step 2 · Trial, budget and measurement</h2>
              <div className="mt-4 space-y-4">
                <div className="grid sm:grid-cols-3 gap-4">
                  <Field label="Trial days" htmlFor="e-days"><Input id="e-days" type="number" min={1} max={365} value={f.trialDays} onChange={(e) => set('trialDays', e.target.value)} /></Field>
                  <Field label="Approved ceiling (₹)" hint="Converted once to integer paise. e.g. 50000" htmlFor="e-budget"><Input id="e-budget" type="number" min={1} value={f.budgetINR} onChange={(e) => { const v = e.target.value; set('budgetINR', v); if ((f.milestones ?? []).length === 1) setF((p: any) => ({ ...p, milestones: [{ ...p.milestones[0], amountINR: Number(v) || 0 }] })); }} /></Field>
                  <Field label="Correction window (days after trial)" htmlFor="e-corr"><Input id="e-corr" type="number" min={1} max={30} value={f.correctionWindowDays} onChange={(e) => set('correctionWindowDays', e.target.value)} /></Field>
                  <Field label="Common close (IST)" hint="Deadline interpreted explicitly as Asia/Kolkata (+05:30)." htmlFor="e-close"><Input id="e-close" type="datetime-local" value={f.closeAt} onChange={(e) => set('closeAt', e.target.value)} /></Field>
                  <Field label="Trial start (IST)" htmlFor="e-start"><Input id="e-start" type="datetime-local" value={f.trialStartAt} onChange={(e) => set('trialStartAt', e.target.value)} /></Field>
                  <Field label="Measurement mode" htmlFor="e-mode"><Select id="e-mode" value={f.measurementMode} onChange={(e) => set('measurementMode', e.target.value)}><option value="ON_TIME_PICKUPS">On-time pickups (automated CSV comparison)</option><option value="REVIEWED_METRIC">Reviewed metric (manual independent review)</option></Select></Field>
                </div>
                {f.measurementMode === 'ON_TIME_PICKUPS' ? (
                  <Field label="Target percent (≥)" htmlFor="e-target"><Input id="e-target" type="number" min={1} max={100} value={f.targetPercent} onChange={(e) => set('targetPercent', e.target.value)} /></Field>
                ) : (
                  <div className="grid sm:grid-cols-3 gap-4 border border-rule rounded p-3">
                    <Field label="Unit" htmlFor="m-unit"><Input id="m-unit" value={f.metric?.unit ?? ''} onChange={(e) => set('metric', { ...f.metric, unit: e.target.value })} placeholder="hours" /></Field>
                    <Field label="Operator" htmlFor="m-op"><Select id="m-op" value={f.metric?.operator ?? '<='} onChange={(e) => set('metric', { ...f.metric, operator: e.target.value })}><option value="<=">≤ (lower is better)</option><option value=">=">≥ (higher is better)</option></Select></Field>
                    <Field label="Target" htmlFor="m-target"><Input id="m-target" type="number" step="any" value={f.metric?.target ?? ''} onChange={(e) => set('metric', { ...f.metric, target: e.target.value === '' ? null : e.target.value })} /></Field>
                    <Field label="Baseline" htmlFor="m-base"><Input id="m-base" type="number" step="any" value={f.metric?.baseline ?? ''} onChange={(e) => set('metric', { ...f.metric, baseline: e.target.value === '' ? null : e.target.value })} /></Field>
                    <Field label="Observed (optional)" htmlFor="m-obs"><Input id="m-obs" type="number" step="any" value={f.metric?.observed ?? ''} onChange={(e) => set('metric', { ...f.metric, observed: e.target.value === '' ? null : e.target.value })} /></Field>
                    <Field label="Source" htmlFor="m-source"><Input id="m-source" value={f.metric?.source ?? ''} onChange={(e) => set('metric', { ...f.metric, source: e.target.value })} placeholder="Incident log summary" /></Field>
                  </div>
                )}
                <Field label="Measurement formula" htmlFor="e-formula"><Textarea id="e-formula" value={f.measurementFormula} onChange={(e) => set('measurementFormula', e.target.value)} /></Field>
                <Field label="Evidence source" htmlFor="e-evidence"><Textarea id="e-evidence" value={f.evidenceSource} onChange={(e) => set('evidenceSource', e.target.value)} /></Field>
                <div>
                  <div className="flex items-center justify-between"><p className="label">Milestones</p><ActionButton variant="secondary" className="btn-sm" onClick={() => set('milestones', [...f.milestones, { key: `M${f.milestones.length + 1}`, title: '', amountINR: 0, dueAt: '', paymentConditions: '', evidenceRequirements: '' }])}>Add milestone</ActionButton></div>
                  <p className="hint">Agreed milestone amounts must total the approved ceiling. VAD-01 uses one milestone of ₹50,000.</p>
                  <div className="space-y-3 mt-2">
                    {f.milestones.map((m: any, i: number) => (
                      <div key={i} className="border border-rule rounded p-3 grid sm:grid-cols-2 gap-3">
                        <Field label="Key" htmlFor={`m-key-${i}`}><Input id={`m-key-${i}`} value={m.key} onChange={(e) => { const ms = [...f.milestones]; ms[i] = { ...m, key: e.target.value }; set('milestones', ms); }} /></Field>
                        <Field label="Title" htmlFor={`m-title-${i}`}><Input id={`m-title-${i}`} value={m.title} onChange={(e) => { const ms = [...f.milestones]; ms[i] = { ...m, title: e.target.value }; set('milestones', ms); }} /></Field>
                        <Field label="Amount (₹)" htmlFor={`m-amt-${i}`}><Input id={`m-amt-${i}`} type="number" min={0} value={m.amountINR} onChange={(e) => { const ms = [...f.milestones]; ms[i] = { ...m, amountINR: e.target.value }; set('milestones', ms); }} /></Field>
                        <Field label="Due (IST, optional)" htmlFor={`m-due-${i}`}><Input id={`m-due-${i}`} type="datetime-local" value={m.dueAt} onChange={(e) => { const ms = [...f.milestones]; ms[i] = { ...m, dueAt: e.target.value }; set('milestones', ms); }} /></Field>
                        <Field label="Payment conditions" htmlFor={`m-pay-${i}`}><Textarea id={`m-pay-${i}`} value={m.paymentConditions} onChange={(e) => { const ms = [...f.milestones]; ms[i] = { ...m, paymentConditions: e.target.value }; set('milestones', ms); }} /></Field>
                        <Field label="Evidence requirements" htmlFor={`m-ev-${i}`}><Textarea id={`m-ev-${i}`} value={m.evidenceRequirements} onChange={(e) => { const ms = [...f.milestones]; ms[i] = { ...m, evidenceRequirements: e.target.value }; set('milestones', ms); }} /></Field>
                        {f.milestones.length > 1 && <div className="sm:col-span-2"><ActionButton variant="ghost" className="btn-sm" onClick={() => set('milestones', f.milestones.filter((_: any, j: number) => j !== i))}>Remove milestone</ActionButton></div>}
                      </div>
                    ))}
                  </div>
                  {Math.round(milestoneTotal * 100) !== Math.round((Number(f.budgetINR) || 0) * 100) && <p className="err mt-1">Milestone amounts total ₹{new Intl.NumberFormat('en-IN').format(milestoneTotal)} but the approved ceiling is ₹{new Intl.NumberFormat('en-IN').format(Number(f.budgetINR) || 0)}. They must match before saving.</p>}
                </div>
                <TenderStressTestPanel challengeId={id as string} targetPercent={Number(f.targetPercent) || 90} />
              </div>
            </Card>
          )}

          {step === 3 && (
            <Card>
              <h2 className="font-semibold">Step 3 · Eligibility gates and impact preview</h2>
              <p className="text-sm text-muted mt-1">Mandatory checks are verified startup status and field readiness. Turnover and operating years are fictional discretionary thresholds; removing them must be previewed and, where required, approved with a reason before publication.</p>
              <div className="mt-4 grid sm:grid-cols-2 gap-4">
                <Field label="Minimum turnover (₹ lakh)" htmlFor="el-turn"><Input id="el-turn" type="number" min={0} value={f.eligibility.minTurnoverLakh} onChange={(e) => { setEl('minTurnoverLakh', e.target.value); setSim((s) => ({ ...s, minTurnoverLakh: Number(e.target.value) || 0 })); }} /></Field>
                <Field label="Minimum operating years" htmlFor="el-years"><Input id="el-years" type="number" min={0} value={f.eligibility.minYears} onChange={(e) => { setEl('minYears', e.target.value); setSim((s) => ({ ...s, minYears: Number(e.target.value) || 0 })); }} /></Field>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <ActionButton variant="secondary" busy={impactBusy} onClick={() => loadImpact(Number(f.eligibility.minTurnoverLakh) || 0, Number(f.eligibility.minYears) || 0)}>Preview authored thresholds</ActionButton>
                <ActionButton variant="ghost" onClick={() => { setEl('minTurnoverLakh', 0); setEl('minYears', 0); setSim({ minTurnoverLakh: 0, minYears: 0 }); loadImpact(0, 0); }}>Reset optional thresholds to zero and preview</ActionButton>
              </div>
              {impact && (
                <div className="mt-5">
                  <EligibilityImpactChart impact={impact} />
                  <ImpactTable impact={impact} />
                  <p className="text-[12px] text-muted mt-2">Snapshot as of {fmtIST(impact.asOf)}. {impact.includedDescription} Verification and field readiness always apply. {impact.excludedRecordsNote}</p>
                </div>
              )}
              <div className="mt-4 border-t border-rule pt-4 grid sm:grid-cols-2 gap-4">
                <Field label="Eligibility rationale" htmlFor="el-rat"><Textarea id="el-rat" value={f.eligibilityRationale} onChange={(e) => set('eligibilityRationale', e.target.value)} /></Field>
                <div className="space-y-3">
                  <Field label="Discretionary policy reference" htmlFor="el-pref"><Input id="el-pref" value={approval.policyRef} onChange={(e) => setApproval((p) => ({ ...p, policyRef: e.target.value }))} placeholder="e.g. PILOT-POLICY-2027" /></Field>
                  <Field label="Reason for keeping or changing a discretionary rule" htmlFor="el-reason"><Textarea id="el-reason" value={approval.reason} onChange={(e) => setApproval((p) => ({ ...p, reason: e.target.value }))} /></Field>
                  <p className="hint">Stored with the draft version. The simulator uses real server logic over the consented sample cohort; S8 appears only in the excluded aggregate and is never named.</p>
                </div>
              </div>
            </Card>
          )}

          {step === 4 && (
            <Card>
              <h2 className="font-semibold">Step 4 · Evaluation weights and terms</h2>
              <div className="mt-4 grid sm:grid-cols-3 gap-4">
                <Field label="Technical delivery weight" htmlFor="w-q"><Input id="w-q" type="number" min={0} max={100} value={f.weights.quality} onChange={(e) => setW('quality', Number(e.target.value))} /></Field>
                <Field label="Rollout weight" htmlFor="w-r"><Input id="w-r" type="number" min={0} max={100} value={f.weights.rollout} onChange={(e) => setW('rollout', Number(e.target.value))} /></Field>
                <Field label="Cost value weight" htmlFor="w-c"><Input id="w-c" type="number" min={0} max={100} value={f.weights.costValue} onChange={(e) => setW('costValue', Number(e.target.value))} /></Field>
              </div>
              <p className={`mt-2 text-sm tnum ${weightsTotal === 100 ? 'text-teal' : 'text-red-text'}`} role="status">Weights total: {weightsTotal} / 100 {weightsTotal !== 100 ? '— must equal 100.' : ''}</p>
              <div className="mt-4 space-y-4">
                <div className="border border-rule rounded-lg p-4 bg-paper/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="label !mb-0">Planned approved expert reviewers (required)</p>
                      <p className="hint mt-0.5">Select at least one active expert from your department before publishing. Named bid assignments happen after the round closes.</p>
                    </div>
                    <ActionButton variant="ghost" className="btn-sm" busy={reviewersQ.isFetching} onClick={() => reviewersQ.refetch()}>Refresh list</ActionButton>
                  </div>
                  {reviewersQ.isLoading ? (
                    <div className="mt-3"><LoadingBlock rows={1} label="Loading approved experts" /></div>
                  ) : reviewersQ.isError ? (
                    <div className="mt-3"><ErrorPanel error={reviewersQ.error} onRetry={() => reviewersQ.refetch()} /></div>
                  ) : experts.length === 0 ? (
                    <div className="mt-3">
                      <Notice kind="warn">No active approved expert reviewers exist in this department yet. Ask your Platform Admin to invite an <strong>Expert evaluator</strong> at <span className="font-mono text-[12px]">/admin/invitations</span>, have them accept the email link, then click <strong>Refresh list</strong>.</Notice>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {experts.map((ex: any) => (
                        <Checkbox
                          key={ex.userId}
                          checked={(f.reviewerPlan ?? []).includes(String(ex.userId))}
                          onChange={(checked) => toggleReviewer(String(ex.userId), checked)}
                          label={`${ex.name} (${ex.email})`}
                        />
                      ))}
                      <p className={`text-[12.5px] pt-1 ${(f.reviewerPlan ?? []).length > 0 ? 'text-teal font-medium' : 'text-red-text'}`}>
                        Selected: {(f.reviewerPlan ?? []).length} {(f.reviewerPlan ?? []).length > 0 ? '— ready' : '— select at least one expert before publishing'}
                      </p>
                    </div>
                  )}
                </div>
                <Field label="Reviewer plan note" htmlFor="e-rplan"><Textarea id="e-rplan" value={f.reviewerPlanNote} onChange={(e) => set('reviewerPlanNote', e.target.value)} placeholder="Planned number and kind of reviewers. Named assignments happen after close." /></Field>
                <Field label="Tie process" htmlFor="e-tie"><Textarea id="e-tie" value={f.tieProcess} onChange={(e) => set('tieProcess', e.target.value)} /></Field>
                <Field label="Data and IP terms" htmlFor="e-dataip"><Textarea id="e-dataip" value={f.dataIpTerms} onChange={(e) => set('dataIpTerms', e.target.value)} /></Field>
                <Field label="Security and sandbox expectations" htmlFor="e-sec"><Textarea id="e-sec" value={f.security} onChange={(e) => set('security', e.target.value)} /></Field>
                <Field label="Risk prompts for the agreement" htmlFor="e-risk"><Textarea id="e-risk" value={f.riskPrompts} onChange={(e) => set('riskPrompts', e.target.value)} /></Field>
              </div>
            </Card>
          )}

          {step === 5 && (
            <div className="space-y-5">
              <Card>
                <h2 className="font-semibold">Step 5 · Preview the exact public call</h2>
                <p className="text-sm text-muted mt-1">This preview reflects the saved draft. Missing fields and warnings are listed below; publishing freezes scope, terms, target, weights, eligibility, time zone, evidence requirements and closing time.</p>
                <MissingList missing={d.missing} onJump={setStep} />
                <PublicPreview round={previewRound} organisation={d.publishedRound ? undefined : undefined} />
              </Card>
              <Card>
                <h3 className="font-semibold">Attached saved research list</h3>
                <p className="text-sm text-muted mt-1">On first publication, every startup on your department’s private research list receives one durable invitation to this same public URL. Saving alone sends nothing.</p>
                {d.attachedProfiles?.length ? (
                  <ul className="mt-2 space-y-1.5 text-sm">{d.attachedProfiles.map((p: any) => <li key={p.profileId} className="flex flex-wrap items-center gap-2"><StartupMark name={p.name} size={16} /><span className="font-medium">{p.name}</span><span className="text-muted">{(p.tags ?? []).join(', ')}</span>{p.note && <span className="text-[12px] text-muted">· note: {p.note}</span>}</li>)}</ul>
                ) : <p className="text-sm text-muted mt-2">No startups are on the research list. You can still publish; the open call works without invitations.</p>}
                <div className="mt-2"><Link to="/gov/lists" className="link text-sm">Manage research list</Link></div>
              </Card>
              <Card>
                <h3 className="font-semibold">Public supporting files</h3>
                <p className="text-sm text-muted mt-1">PDF, PNG or JPEG supporting material only. Files become publicly readable only on publication.</p>
                <div className="mt-2 space-y-2">
                  {files.map((x) => <div key={x.id} className="flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-2"><FileText size={15} aria-hidden="true" />{x.name ?? x.id}</span><ActionButton variant="ghost" className="btn-sm" onClick={() => { setFiles((p) => p.filter((y) => y.id !== x.id)); setDirty(true); }}>Remove</ActionButton></div>)}
                  <Input type="file" accept=".pdf,.png,.jpg,.jpeg" aria-label="Attach public supporting file" onChange={(e) => { const file = e.target.files?.[0]; if (file) uploadFile(file); }} />
                </div>
              </Card>
              <Card>
                <h3 className="font-semibold">Final confirmation</h3>
                <p className="text-sm text-muted mt-1">Publish exactly one versioned public round. After publication the round cannot be edited; a material change creates a new reviewed draft revision with preserved history and explicit notice.</p>
                <PublishButton id={id as string} round={fixedRound} draftDirty={dirty} onSaveFirst={() => save(false)} onPublished={(r) => { qc.invalidateQueries({ queryKey: ['gov'] }); nav(`/gov/challenges/${id}?tab=overview`); }} />
              </Card>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-4">
            <ActionButton variant="ghost" disabled={step <= 1} onClick={() => setStep((s) => Math.max(1, s - 1))}>← Previous step</ActionButton>
            <div className="flex flex-wrap gap-2">
              <ActionButton variant="secondary" busy={busy} onClick={() => save(false)}>Save draft</ActionButton>
              {step < 5 && <ActionButton busy={busy} onClick={() => save(true)}>Save and continue →</ActionButton>}
            </div>
          </div>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-24">
          <Card>
            <h2 className="font-semibold text-sm">Draft checklist</h2>
            <ul className="mt-2 space-y-1.5 text-[13px]">
              {stepTitles.map((t, i) => <li key={t}><button type="button" className={step === i + 1 ? 'text-teal font-medium' : 'text-muted hover:text-ink'} onClick={() => setStep(i + 1)}>{i + 1}. {t}</button></li>)}
            </ul>
            <div className="rule-t mt-3 pt-3 text-[13px] space-y-1.5 text-muted">
              <p>Weights total: <span className={weightsTotal === 100 ? 'text-teal' : 'text-red-text'}>{weightsTotal}/100</span></p>
              <p>Milestones: {f.milestones.length} · total ₹{new Intl.NumberFormat('en-IN').format(milestoneTotal)} vs ceiling ₹{new Intl.NumberFormat('en-IN').format(Number(f.budgetINR) || 0)}</p>
              <p>Correction window closes {f.trialStartAt ? fmtIST(new Date(new Date(fromLocalInput(f.trialStartAt)).getTime() + ((Number(f.trialDays) || 0) + (Number(f.correctionWindowDays) || 0)) * 86400000)) : '—'}</p>
            </div>
          </Card>
          <Card>
            <h2 className="font-semibold text-sm">Frozen when published</h2>
            <p className="text-[13px] text-muted mt-1">Scope, terms, target, weights, gates, time zone, evidence requirements and closing time. Ordinary clarifications are added to one public log and never silently change criteria.</p>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function draftBadge(dirty: boolean, flash: string | null) {
  if (dirty) return <span className="status-pending">Unsaved edits</span>;
  if (flash) return <span className="status-good">Saved</span>;
  return <span className="status-neutral">Draft on server</span>;
}

function MissingList({ missing, onJump }: { missing: any[]; onJump?: (step: number) => void }) {
  if (!missing?.length) return <Notice kind="good">All required fields are complete. Review the preview and publish when ready.</Notice>;
  return (
    <div className="mt-3">
      <Notice kind="warn">Before publishing, complete these {missing.length} item(s):</Notice>
      <ul className="mt-2 text-sm list-disc pl-5 space-y-1">
        {missing.map((m: any, i: number) => {
          const targetStep = stepForField(m.field);
          return (
            <li key={i}>
              <span className="font-medium">{m.field ?? m.label ?? 'Field'}:</span> {m.message ?? m.reason ?? String(m)}
              {onJump ? (
                <button type="button" className="link ml-2 text-[12.5px] font-medium" onClick={() => onJump(targetStep)}>
                  Go to Step {targetStep} →
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PublicPreview({ round, organisation }: { round: any; organisation?: string }) {
  void organisation;
  return (
    <div className="mt-4 border border-rule rounded p-4 bg-paper">
      <p className="kicker">Public call preview · {round.code} {round.status === 'DRAFT' ? `draft v${round.version}` : `${humanise(round.status)} v${round.version}`}</p>
      <h3 className="font-serif text-2xl mt-1">{round.title || 'Untitled challenge'}</h3>
      <p className="text-muted mt-1">{round.outcome}</p>
      <dl className="grid sm:grid-cols-2 gap-3 text-sm mt-4">
        <div><dt className="kicker">Sector / geography / stage</dt><dd>{humanise(round.sector)} · {round.geography || '—'} · {humanise(round.stage)}</dd></div>
        <div><dt className="kicker">Ceiling</dt><dd className="tnum">₹{new Intl.NumberFormat('en-IN').format(Number(round.budgetINR) || 0)}</dd></div>
        <div><dt className="kicker">Trial</dt><dd>{round.trialDays} days · starts {round.trialStartAt ? fmtIST(round.trialStartAt) : '—'}</dd></div>
        <div><dt className="kicker">Closes</dt><dd>{round.closeAt ? fmtIST(round.closeAt) : '—'} (Asia/Kolkata)</dd></div>
        <div><dt className="kicker">Target</dt><dd>{round.measurementMode === 'REVIEWED_METRIC' && round.metric ? `${round.metric.operator} ${round.metric.target ?? '—'} ${round.metric.unit}` : `≥ ${round.targetPercent}%`}</dd></div>
        <div><dt className="kicker">Weights</dt><dd>Quality {round.weights?.quality} · Rollout {round.weights?.rollout} · Cost value {round.weights?.costValue}</dd></div>
        <div><dt className="kicker">Eligibility</dt><dd>Verified and field-ready required; min turnover ₹{round.eligibility?.minTurnoverLakh ?? 0} lakh; min years {round.eligibility?.minYears ?? 0}</dd></div>
        <div><dt className="kicker">Correction window</dt><dd>{round.correctionWindowDays} days after trial</dd></div>
      </dl>
      <p className="text-sm mt-3"><span className="font-medium">Current issue:</span> {round.currentIssue || '—'}</p>
      <p className="text-sm mt-1"><span className="font-medium">Scope:</span> {round.scope || '—'}</p>
      <p className="text-sm mt-1"><span className="font-medium">Tie process:</span> {round.tieProcess || '—'}</p>
    </div>
  );
}

function PublishButton({ id, round, draftDirty, onSaveFirst, onPublished }: { id: string; round: any; draftDirty: boolean; onSaveFirst: () => Promise<boolean>; onPublished: (r: any) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [done, setDone] = useState<any>(null);
  return (
    <div className="mt-3">
      {draftDirty && <Notice kind="warn">Save the draft first so the published version matches what you reviewed.</Notice>}
      {err ? <div className="mt-2"><ErrorPanel error={err} /></div> : null}
      {done ? <Notice kind="good" live>Published {done.round?.code} v{done.round?.version}. Public link: <Link to={done.publicUrl} className="link">{done.publicUrl}</Link> · Invitations created: {done.invitationsCreated ?? 0}.</Notice> : null}
      <ActionButton className="mt-2" busy={busy} disabled={draftDirty} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          const r = await api(`/api/v1/gov/rounds/${round.id}/publish`, { body: { expectedVersion: round.lockVersion }, idempotency: true });
          setDone(r); onPublished(r);
        } catch (e) { setErr(e); } finally { setBusy(false); }
      }}>Publish this round once</ActionButton>
    </div>
  );
}

function ImpactTable({ impact }: { impact: any }) {
  return (
    <div className="overflow-x-auto">
      <table className="table-base min-w-[680px]">
        <thead><tr><th>Scenario</th><th>Eligible / {impact.denominator}</th><th>Gained profiles</th><th>Reasons</th></tr></thead>
        <tbody>
          {(impact.scenarios ?? []).map((s: any) => (
            <tr key={s.key}>
              <td><p className="font-medium">{s.label ?? humanise(s.key)}</p><p className="text-[12px] text-muted">min turnover ₹{s.policy?.minTurnoverLakh ?? 0} lakh · min years {s.policy?.minYears ?? 0}</p></td>
              <td className="tnum font-semibold">{s.eligibleCount} / {impact.denominator}</td>
              <td>{s.gainedCount ?? 0}{s.key !== 'active' && s.gainedNames?.length ? <p className="text-[12px] text-muted">{s.gainedNames.join(', ')}</p> : null}</td>
              <td className="text-[13px] text-muted">{s.key === 'active' ? 'Authored thresholds. Verification and field readiness always required.' : (s.notes ?? []).join(' ') || 'No additional profiles become eligible.'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {impact.excluded?.some((e: any) => e.hidden && e.count > 0) && <p className="text-[12px] text-muted mt-2">Excluded from named results: {impact.excluded.filter((e: any) => e.hidden).map((e: any) => `${e.count} unverified record`).join(', ')} (counted in the denominator only; never searchable or named).</p>}
    </div>
  );
}

// ------------------------------- Challenge detail -------------------------------
export function GovChallengeDetailPage() {
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['gov', 'challenge', id], queryFn: () => api(`/api/v1/gov/challenges/${id}`) });
  const [flash, setFlash] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const pub = d.publishedRound;
  const draft = d.draftRound;
  const defaultTab = pub ? 'overview' : 'overview';
  const tab = sp.get('tab') ?? defaultTab;
  const setTab = (t: string) => { const next = new URLSearchParams(sp); next.set('tab', t); setSp(next, { replace: true }); };
  const reload = async () => { await q.refetch(); qc.invalidateQueries({ queryKey: ['gov'] }); };
  const tabs = [
    { key: 'overview', label: 'Overview' }, { key: 'matches', label: 'Matches', count: d.attachedProfiles?.length ?? 0 },
    { key: 'invitations', label: 'Invitations', count: d.invitations?.length ?? 0 }, { key: 'clarifications', label: 'Clarifications', count: d.clarifications?.length ?? 0 },
    { key: 'bids', label: 'Bids' }, { key: 'evaluation', label: 'Evaluation' }, { key: 'selection', label: 'Selection' }, { key: 'history', label: 'History', count: d.history?.length ?? 0 }
  ];
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/gov/challenges" className="link">Challenges</Link> / {d.challenge.title}</nav>
      <PageHeader kicker={pub ? `${pub.code} · published v${pub.version}` : draft ? `${draft.code} · draft` : 'Challenge'} title={d.challenge.title} description={pub ? <>Status <StatusBadge value={pub.status} /> · closes {fmtIST(pub.closeAt)} · target {pub.targetPercent}% · ceiling ₹{new Intl.NumberFormat('en-IN').format(pub.budgetINR)}</> : 'This challenge has not been published yet. Only the draft exists.'} actions={<>{draft && <Link to={`/gov/challenges/${id}/edit`} className="btn-primary">Edit draft</Link>}{pub && <Link to={`/challenges/${d.challenge.slug}`} className="btn-secondary" target="_blank" rel="noreferrer">Public page <ExternalLink size={13} aria-hidden="true" /></Link>}{pub && <Link to={`/gov/pilots`} className="btn-ghost">Pilots</Link>}</>} />
      {flash && <div className="mb-4"><Notice kind="good" live>{flash}</Notice></div>}
      {err ? <div className="mb-4"><ErrorPanel error={err} /></div> : null}
      <TabsNav items={tabs} active={tab} onChange={setTab} />

      {tab === 'overview' && (
        <div className="space-y-5">
          {draft && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Draft {draft.code} v{draft.version}</h2><StatusBadge value="DRAFT" /></div>
              {d.missing?.length > 0 ? <MissingList missing={d.missing} /> : <Notice kind="good">The draft passes the publish checklist.</Notice>}
              <div className="flex flex-wrap gap-2 mt-4"><Link to={`/gov/challenges/${id}/edit`} className="btn-primary btn-sm">Continue editing draft</Link></div>
              <details className="mt-4 text-sm"><summary className="cursor-pointer text-teal font-medium">Preview public call</summary><PublicPreview round={draft} /></details>
              {!pub && <PublishButton id={id as string} round={draft} draftDirty={false} onSaveFirst={async () => true} onPublished={async () => { await reload(); setFlash('Round published.'); }} />}
            </Card>
          )}
          {pub && (
            <Card>
              <h2 className="font-semibold">Published round · {pub.code} v{pub.version}</h2>
              <p className="text-[13px] text-muted mt-1">Published {fmtIST(pub.publishedAt)} · frozen terms; current status {humanise(pub.status)}{pub.closedAt ? ` · closed ${fmtIST(pub.closedAt)}` : ''}.</p>
              <div className="mt-4"><PublicPreview round={pub} /></div>
              {!draft && <div className="mt-4"><ActionButton variant="secondary" onClick={async () => { setErr(null); try { await api(`/api/v1/gov/challenges/${id}/revise`, { body: {} }); setFlash('Draft revision created. Published terms remain frozen until the revision is published.'); await reload(); } catch (e) { setErr(e); } }}>Create draft revision</ActionButton><span className="text-[12px] text-muted ml-2">A material change needs a new reviewed round with notice.</span></div>}
            </Card>
          )}
          {d.rounds?.length > 1 && (
            <Card><h2 className="font-semibold">Round versions</h2>
              <table className="table-base mt-2"><thead><tr><th>Version</th><th>Code</th><th>Status</th><th>Close</th><th>Published</th></tr></thead>
                <tbody>{d.rounds.map((r: any) => <tr key={r.id}><td>v{r.version}</td><td className="font-mono text-[12px]">{r.code}</td><td><StatusBadge value={r.status} /></td><td>{fmtIST(r.closeAt)}</td><td>{r.publishedAt ? fmtIST(r.publishedAt) : '—'}</td></tr>)}</tbody>
              </table>
            </Card>
          )}
          {!draft && !pub && <EmptyState title="No rounds found">This challenge has no draft or published round.</EmptyState>}
        </div>
      )}

      {tab === 'matches' && (
        <div className="space-y-4">
          <Card>
            <h2 className="font-semibold">Attached saved profiles</h2>
            <p className="text-sm text-muted mt-1">Profiles on the department’s private research list. Saving sends nothing; publishing or inviting creates invitation records to the same public URL.</p>
            {d.attachedProfiles?.length ? (
              <ul className="mt-3 space-y-2">{(d.attachedProfiles ?? []).map((p: any) => (
                <li key={p.profileId} className="border border-rule rounded p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0"><StartupMark name={p.name} size={18} /><div><Link to={`/gov/startups/${p.profileId}`} className="font-medium text-sm link">{p.name}</Link><p className="text-[12px] text-muted">{(p.tags ?? []).join(', ')} · {p.fieldReady ? 'Field ready' : 'Not field ready'}</p></div></div>
                  <div className="flex items-center gap-2"><Input aria-label={`Note for ${p.name}`} defaultValue={p.note} placeholder="Private note" className="max-w-[220px] !min-h-[36px] !py-1 text-[13px]" onBlur={async (e) => { try { await api('/api/v1/research-lists/items', { body: { profileId: p.profileId, note: e.target.value } }); setFlash('Private note saved. Nothing was sent.'); await reload(); } catch (e2) { setErr(e2); } }} /></div>
                </li>
              ))}</ul>
            ) : <p className="text-sm text-muted mt-2">No saved profiles attached. <Link to="/gov/startups" className="link">Search the directory</Link> to save or invite startups.</p>}
            <div className="mt-3"><Link to="/gov/startups" className="btn-secondary btn-sm">Search and invite startups</Link></div>
          </Card>
        </div>
      )}

      {tab === 'invitations' && <InvitationsTab d={d} reload={reload} setFlash={setFlash} setErr={setErr} />}
      {tab === 'clarifications' && <ClarificationsTab d={d} reload={reload} setFlash={setFlash} setErr={setErr} />}
      {tab === 'bids' && <BidsTab d={d} reload={reload} setFlash={setFlash} setErr={setErr} />}
      {tab === 'evaluation' && <EvaluationTab d={d} reload={reload} setFlash={setFlash} setErr={setErr} />}
      {tab === 'selection' && <SelectionTab d={d} reload={reload} setFlash={setFlash} setErr={setErr} />}
      {tab === 'history' && (
        <Card>
          <h2 className="font-semibold">Round and challenge history</h2>
          {(d.history ?? []).length === 0 ? <p className="text-sm text-muted mt-2">No history events yet.</p> : (
            <ol className="mt-3 space-y-3">{(d.history ?? []).map((h: any) => (
              <li key={h.id} className="border-l-2 border-rule pl-3"><p className="text-[12px] text-muted">{fmtIST(h.at)} · {h.actorName || 'System'} ({h.actorRole ?? 'system'})</p><p className="text-sm font-medium">{humanise(h.action)}</p><p className="text-[13px] text-muted">{h.reason}</p>{h.beforeStatus || h.afterStatus ? <p className="text-[12px] text-muted">{h.beforeStatus ? humanise(h.beforeStatus) : '—'} → {h.afterStatus ? humanise(h.afterStatus) : '—'}</p> : null}</li>
            ))}</ol>
          )}
        </Card>
      )}
    </div>
  );
}

function InvitationsTab({ d, reload, setFlash, setErr }: { d: any; reload: () => Promise<void>; setFlash: (s: string | null) => void; setErr: (e: unknown) => void }) {
  const round = d.publishedRound;
  const [search, setSearch] = useState('');
  const [candidates, setCandidates] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');
  const find = async () => {
    setSearching(true); setErr(null);
    try { const r = await api(`/api/v1/gov/startups?tags=${encodeURIComponent(search)}&roundId=${round?.id ?? ''}`); setCandidates(r.rows ?? []); }
    catch (e) { setErr(e); } finally { setSearching(false); }
  };
  if (!round) return <EmptyState title="Invitations open after publication">Publish a round first, then invite permitted matches to the same public URL while it is open.</EmptyState>;
  const open = round.status === 'OPEN' && new Date(round.closeAt).getTime() > Date.now();
  const invite = async (startupOrgId: string, name: string) => {
    setBusy(true); setErr(null); setFlash(null); setNote('');
    try { const r = await api(`/api/v1/gov/rounds/${round.id}/invitations`, { body: { startupOrgId } }); setNote(r.message ? `${name}: ${r.message}` : `${name} invited to ${round.code}. One invitation record; the close time is unchanged.`); await reload(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      {!open && <Notice kind="warn">The round is {humanise(round.status)} or past its closing time. New invitations are refused; a late invitation never moves the original close.</Notice>}
      <Card>
        <h2 className="font-semibold">Invite a match to {round.code}</h2>
        <p className="text-sm text-muted mt-1">Search approved opted-in profiles by capability tags. Invitation grants access to the same public link, form, deadline and rubric. It never affects eligibility or score.</p>
        <div className="flex flex-wrap gap-2 mt-3"><Input aria-label="Capability tags" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="routing gps" className="max-w-xs" /><ActionButton variant="secondary" busy={searching} onClick={find}>Search directory</ActionButton></div>
        {note && <div className="mt-3"><Notice kind="good" live>{note}</Notice></div>}
        {candidates.length > 0 && (
          <ul className="mt-3 space-y-2">{candidates.map((c: any) => (
            <li key={c.profileId} className="border border-rule rounded p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0"><Link to={`/gov/startups/${c.profileId}`} className="font-medium text-sm link">{c.name}</Link><p className="text-[12px] text-muted">{c.relevance !== null && c.relevance !== undefined ? `${c.relevance}% tag match · ` : ''}matched: {(c.matchedTags ?? []).join(', ') || 'none'} · missing: {(c.missingTags ?? []).join(', ') || 'none'}</p><p className="text-[12px] text-muted">{c.availability}{c.gateBlockers?.length ? ` · blockers: ${c.gateBlockers.join('; ')}` : ''}</p></div>
              <ActionButton variant="secondary" className="btn-sm" busy={busy} disabled={!open} onClick={() => invite(c.organisationId, c.name)}>Invite to {round.code}</ActionButton>
            </li>
          ))}</ul>
        )}
        <p className="text-[12px] text-muted mt-2">No match? You can still publish and run an open call. Invitations are refused after the common close.</p>
      </Card>
      <Card>
        <h2 className="font-semibold">Current invitations ({d.invitations?.length ?? 0})</h2>
        {(d.invitations ?? []).length === 0 ? <p className="text-sm text-muted mt-2">No invitations for this round.</p> : (
          <table className="table-base mt-2"><thead><tr><th>Startup</th><th>Status</th><th>Application</th><th>Round closed</th></tr></thead>
            <tbody>{d.invitations.map((i: any) => <tr key={i.id}><td><Link to={`/gov/startups`} className="link">{i.startupName}</Link></td><td><StatusBadge value={i.status} /></td><td>{i.applied ? <StatusBadge value={i.bidStatus} /> : 'Not applied yet'}</td><td>{i.roundClosed ? 'Yes' : 'No'}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function ClarificationsTab({ d, reload, setFlash, setErr }: { d: any; reload: () => Promise<void>; setFlash: (s: string | null) => void; setErr: (e: unknown) => void }) {
  const round = d.publishedRound;
  const [question, setQuestion] = useState(''); const [answer, setAnswer] = useState(''); const [busy, setBusy] = useState(false);
  if (!round) return <EmptyState title="Clarifications belong to a published round">Publish the round first. Ordinary clarifications appear in one public log for everyone and never silently change criteria.</EmptyState>;
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="font-semibold">Add a public clarification</h2>
        <p className="text-sm text-muted mt-1">Both question and answer become visible on the public brief. Notify invited and applied startups once. Cannot edit scope, target, weights, gates or the closing time.</p>
        <form className="mt-3 space-y-3 max-w-2xl" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); setFlash(null); try { await api(`/api/v1/gov/rounds/${round.id}/clarifications`, { body: { question, answer } }); setFlash('Clarification published to the single public log.'); setQuestion(''); setAnswer(''); await reload(); } catch (e2) { setErr(e2); } finally { setBusy(false); } }}>
          <Field label="Question (as asked)" htmlFor="cl-q"><Textarea id="cl-q" value={question} onChange={(e) => setQuestion(e.target.value)} /></Field>
          <Field label="Public answer" htmlFor="cl-a"><Textarea id="cl-a" value={answer} onChange={(e) => setAnswer(e.target.value)} /></Field>
          <ActionButton type="submit" busy={busy}>Publish clarification</ActionButton>
        </form>
      </Card>
      <Card>
        <h2 className="font-semibold">Public clarifications in {round.code} ({d.clarifications?.length ?? 0})</h2>
        {(d.clarifications ?? []).length === 0 ? <p className="text-sm text-muted mt-2">None published yet.</p> : <ol className="mt-3 space-y-3">{d.clarifications.map((c: any) => <li key={c.id} className="border border-rule rounded p-3"><p className="text-sm font-medium">Q: {c.question}</p><p className="text-sm mt-1">A: {c.answer}</p><p className="text-[12px] text-muted mt-1">{fmtIST(c.createdAt)}</p></li>)}</ol>}
      </Card>
    </div>
  );
}

function BidsTab({ d, reload, setFlash, setErr }: { d: any; reload: () => Promise<void>; setFlash: (s: string | null) => void; setErr: (e: unknown) => void }) {
  const pub = d.publishedRound;
  const bids = useQuery<any>({ queryKey: ['gov', 'bids', pub?.id], queryFn: () => api(`/api/v1/gov/rounds/${pub.id}/bids`), enabled: Boolean(pub) });
  const reviewers = useQuery<{ reviewers: any[] }>({ queryKey: ['gov', 'reviewers'], queryFn: () => api('/api/v1/gov/reviewers') });
  const [selectedExperts, setSelectedExperts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [, setTick] = useState(0);
  if (!pub) return <EmptyState title="Bids appear after the call opens">Publish the round to accept invited and open applications.</EmptyState>;
  const experts = (reviewers.data?.reviewers ?? []).filter((r) => r.role === 'EXPERT');
  const submitted = (bids.data?.bids ?? []).filter((b: any) => b.status !== 'DRAFT');
  const assign = async () => {
    setBusy(true); setErr(null); setFlash(null); setNote('');
    try {
      const r = await api(`/api/v1/rounds/${pub.id}/assignments`, { body: { reviewerUserIds: selectedExperts } });
      setNote(`${r.assignments?.length ?? 0} anonymous review assignment(s) recorded. Experts must declare conflicts before opening material.`);
      await reload(); await bids.refetch(); setSelectedExperts([]);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const closeNow = async () => {
    setBusy(true); setErr(null);
    try { await api(`/api/v1/gov/rounds/${pub.id}/close`, { body: {}, idempotency: true }); setNote('Round closed. Bid substance is now visible to authorised decision-makers.'); await reload(); await bids.refetch(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      {note && <Notice kind="good" live>{note}</Notice>}
      {bids.isLoading ? <LoadingBlock rows={3} /> : bids.isError ? <ErrorPanel error={bids.error} onRetry={() => bids.refetch()} /> : !bids.data?.closed ? (
        <Card>
          <h2 className="font-semibold">Bidding is open</h2>
          <p className="text-sm text-muted mt-1">Bid substance is concealed from officers until the common closing time. {bids.data?.submittedCount ?? 0} submitted bid(s) are on record and will be revealed after close.</p>
          <p className="text-[13px] text-muted mt-2">The round closes automatically at {fmtIST(pub.closeAt)}. Submissions at or after the deadline are rejected by the server.</p>
          <div className="flex flex-wrap gap-2 mt-3"><ActionButton variant="secondary" onClick={() => bids.refetch()} busy={bids.isFetching}>Refresh</ActionButton>{new Date(pub.closeAt).getTime() <= Date.now() && <ActionButton variant="secondary" busy={busy} onClick={closeNow}>Close round now</ActionButton>}</div>
        </Card>
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-semibold">Submitted bids ({submitted.length})</h2><p className="text-sm text-muted mt-1">Anonymised until the evaluation panel closes. Assigned experts score on the published rubric; only final reviews count.</p></div>
              {pub.status === 'CLOSED' && <ActionButton variant="secondary" busy={busy} onClick={closeNow}>Close round now</ActionButton>}
            </div>
            {submitted.length === 0 ? <EmptyState title="No submitted bids">This call can close with no selection. An insufficient eligible pool enters documented manual review; no second bid is manufactured.</EmptyState> : (
              <div className="mt-3 space-y-3">
                {submitted.map((b: any) => (
                  <div key={b.id} className="border border-rule rounded p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm font-medium">{b.alias}</span><StatusBadge value={b.status} /><span className="status-neutral">{b.source === 'INVITED' ? 'Invited route' : 'Open public route'}</span></div>
                      <span className="text-[12px] text-muted">Submitted {fmtIST(b.submittedAt)} · v{b.version} · receipt {b.receiptNumber}</span>
                    </div>
                    <p className="text-[13px] text-muted mt-1">Applicant: {b.applicant ? b.applicant.name : 'Concealed until the panel completes'} · Reviews: {b.reviewSummary?.finalReviews ?? 0}/{b.reviewSummary?.nonRecused ?? 0} final{b.reviewSummary?.mean !== null && b.reviewSummary?.mean !== undefined ? ` · mean ${b.reviewSummary.mean}` : ''}</p>
                    {b.technical && <details className="mt-2 text-sm"><summary className="cursor-pointer text-teal font-medium">Proposal substance</summary><div className="mt-2 grid sm:grid-cols-2 gap-3 text-[13px]">{Object.entries(b.technical).filter(([, v]) => v !== undefined && v !== null && String(v) !== '').map(([k, v]) => <div key={k}><p className="kicker">{humanise(k)}</p><p className="mt-0.5 whitespace-pre-wrap">{typeof v === 'string' ? v : JSON.stringify(v)}</p></div>)}</div></details>}
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card>
            <h2 className="font-semibold">Assign experts to anonymous bids</h2>
            <p className="text-sm text-muted mt-1">Only active approved experts in your department. A reviewer with a conflict must recuse; a reviewer cannot hold an incompatible role or belong to a bidding organisation.</p>
            {experts.length === 0 ? <Notice kind="warn">No approved expert memberships in this department yet. An administrator creates reviewer invitations; accepting one activates the scoped membership.</Notice> : (
              <>
                <div className="mt-3 grid sm:grid-cols-2 gap-2">{experts.map((e) => <Checkbox key={e.userId} label={`${e.name} · ${e.email}`} checked={selectedExperts.includes(e.userId)} onChange={(v) => setSelectedExperts((p) => v ? [...p, e.userId] : p.filter((x) => x !== e.userId))} />)}</div>
                <ActionButton className="mt-3" busy={busy} disabled={selectedExperts.length === 0 || submitted.length === 0} onClick={assign}>Assign selected expert(s) to all submitted bids</ActionButton>
              </>
            )}
            <p className="text-[12px] text-muted mt-2">Assignments appear in <button type="button" className="link" onClick={() => { const el = document.querySelector('[role="tablist"] button:nth-child(6)') as HTMLButtonElement | null; el?.click(); }}>Evaluation</button>. Existing assignments are never duplicated.</p>
          </Card>
        </>
      )}
    </div>
  );
}

function EvaluationTab({ d, reload, setFlash, setErr }: { d: any; reload: () => Promise<void>; setFlash: (s: string | null) => void; setErr: (e: unknown) => void }) {
  const pub = d.publishedRound;
  const reviews = useQuery<{ assignments: any[] }>({ queryKey: ['gov', 'reviews'], queryFn: () => api('/api/v1/gov/reviews') });
  const rows = (reviews.data?.assignments ?? []).filter((a) => !pub || a.roundId === pub.id);
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Review assignments and conflicts</h2><p className="text-sm text-muted mt-1">Scores are shown only after each review is finalised. A recused reviewer loses access and needs replacement.</p></div><ActionButton variant="secondary" className="btn-sm" onClick={() => reviews.refetch()} busy={reviews.isFetching}>Refresh</ActionButton></div>
        {!pub ? <p className="text-sm text-muted mt-3">No published round yet.</p> : reviews.isLoading ? <LoadingBlock rows={3} /> : reviews.isError ? <ErrorPanel error={reviews.error} /> : rows.length === 0 ? <p className="text-sm text-muted mt-3">No reviewers assigned yet. Assign approved experts from the Bids tab after close.</p> : (
          <div className="overflow-x-auto mt-3"><table className="table-base min-w-[720px]"><thead><tr><th>Bid</th><th>Reviewer</th><th>Conflict declaration</th><th>Assignment</th><th>Review</th><th>Final total</th></tr></thead>
            <tbody>{rows.map((a) => <tr key={a.id}><td className="font-mono text-sm">{a.bidAlias}</td><td>{a.reviewerName}</td><td>{a.conflictDeclared ? (a.hasConflict ? <><StatusBadge value="RECUSED" /><p className="text-[12px] text-muted mt-1">{a.conflictReason}</p></> : 'No conflict declared') : <span className="status-pending">Not declared yet</span>}</td><td><StatusBadge value={a.status} /></td><td><StatusBadge value={a.reviewStatus} /></td><td className="tnum font-semibold">{a.total !== null && a.total !== undefined ? a.total : '—'}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
      <Card><h2 className="font-semibold">Scoring rule</h2><p className="text-sm text-muted mt-1">Each criterion is an integer 0–100 with a reason. Total = (weight × quality + weight × rollout + weight × cost value) / 100. Complete final reviewer totals are averaged with equal weights and compared before display rounding. Search relevance and invitation status are never inputs.</p></Card>
    </div>
  );
}

function SelectionTab({ d, reload, setFlash, setErr }: { d: any; reload: () => Promise<void>; setFlash: (s: string | null) => void; setErr: (e: unknown) => void }) {
  const pub = d.publishedRound;
  const board = useQuery<any>({ queryKey: ['gov', 'selection', pub?.id], queryFn: () => api(`/api/v1/rounds/${pub.id}/selection`), enabled: Boolean(pub) });
  const [decision, setDecision] = useState<'SELECT' | 'NO_SELECTION' | 'RETURN_FOR_REVIEW'>('SELECT');
  const [selectedBidId, setSelectedBidId] = useState('');
  const [reason, setReason] = useState('');
  const [exceptionalRationale, setExceptionalRationale] = useState('');
  const [independentApproverId, setIndependentApproverId] = useState('');
  const [approvalPolicyRef, setApprovalPolicyRef] = useState('');
  const [busy, setBusy] = useState(false);
  if (!pub) return <EmptyState title="Selection happens after evaluation">Publish a round, close it and complete independent reviews first.</EmptyState>;
  if (board.isLoading) return <LoadingBlock rows={4} />;
  if (board.isError) {
    const status = (board.error as any)?.status;
    if (status === 409) {
      return (
        <Card>
          <h2 className="font-semibold">Selection opens after bidding closes</h2>
          <p className="text-sm text-muted mt-1">{(board.error as any)?.message ?? `This round is still ${humanise(pub.status).toLowerCase()}.`} Selection becomes available once the round closes ({fmtIST(pub.closeAt)}) and assigned experts finalise their anonymous reviews.</p>
          <div className="mt-3"><ActionButton variant="secondary" className="btn-sm" onClick={() => board.refetch()} busy={board.isFetching}>Check again</ActionButton></div>
        </Card>
      );
    }
    return <ErrorPanel error={board.error} onRetry={() => board.refetch()} />;
  }
  const b = board.data;
  const ranked: any[] = [...(b.bids ?? [])].sort((x, y) => (x.rank ?? 99) - (y.rank ?? 99));
  const topId = b.rankedBidIds?.[0];
  const chosen = ranked.find((r) => r.bidId === (selectedBidId || topId));
  const needsException = Boolean(chosen && (chosen.bidId !== topId || b.tie));
  const submit = async () => {
    setBusy(true); setErr(null); setFlash(null);
    try {
      const body: any = { decision, reason };
      if (decision === 'SELECT') {
        body.selectedBidId = selectedBidId || topId;
        if (needsException) { body.exceptionalRationale = exceptionalRationale; body.independentApproverId = independentApproverId; body.approvalPolicyRef = approvalPolicyRef; }
      }
      const r = await api(`/api/v1/rounds/${pub.id}/selection`, { body, idempotency: true });
      setFlash(r.result?.decision === 'SELECT' ? `Selection recorded. One pilot created: ${r.result.pilotId}` : 'Decision recorded.');
      await board.refetch(); await reload();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      {b.hiddenNote && <Notice kind="warn">{b.hiddenNote}</Notice>}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Weighted comparison · {b.round?.code}</h2><p className="text-sm text-muted mt-1">Weights: quality {b.round?.weights?.quality}% · rollout {b.round?.weights?.rollout}% · cost value {b.round?.weights?.costValue}%. {b.tie ? 'The top bids are tied; a panel decision with exceptional rationale and independent approval is required.' : ''}</p></div><ActionButton variant="secondary" className="btn-sm" onClick={() => board.refetch()} busy={board.isFetching}>Refresh</ActionButton></div>
        <div className="overflow-x-auto mt-3">
          <table className="table-base min-w-[600px]">
            <thead><tr><th>Rank</th><th>Bid</th><th>Applicant</th><th>Source</th><th>Reviews</th><th>Mean</th><th>Status</th></tr></thead>
            <tbody>
              {ranked.map((r) => (
                <tr key={r.bidId}>
                  <td className="tnum font-semibold">{r.rank ?? '—'}</td><td className="font-mono text-sm">{r.alias}</td>
                  <td>{r.applicant?.name ?? 'Concealed until complete'}</td><td>{r.source === 'INVITED' ? 'Invited' : 'Open'}</td>
                  <td>{r.finalReviews}/{r.activeAssignees}{r.recused ? ` · ${r.recused} recused` : ''}</td>
                  <td className="tnum font-semibold">{r.mean ?? '—'}</td><td><StatusBadge value={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {ranked.some((r) => r.mean !== null && r.mean !== undefined) && <SelectionScoreChart bids={ranked} />}
        {ranked.some((r) => r.criteria) && (
          <details className="mt-3 text-sm"><summary className="cursor-pointer text-teal font-medium">Score reasons by criterion</summary>
            <div className="mt-2 space-y-3">{ranked.map((r) => r.criteria ? <div key={r.bidId}><p className="font-mono text-[12px] font-semibold">{r.alias}</p>{r.criteria.map((c: any) => <div key={c.criterion} className="mt-1"><p className="kicker">{humanise(c.criterion)}</p><ul className="text-[13px] space-y-0.5">{c.entries.map((en: any, i: number) => <li key={i}>{en.reviewerName}: <span className="font-medium tnum">{en.mark}</span> — {en.reason}</li>)}</ul></div>)}</div> : null)}</div>
          </details>
        )}
      </Card>

      {(b.conflictHistory ?? []).length > 0 && (
        <Card><h2 className="font-semibold">Conflict history</h2><ul className="mt-2 space-y-1.5 text-sm">{b.conflictHistory.map((c: any, i: number) => <li key={i}><span className="font-mono">{c.bidAlias}</span>: {c.hasConflict ? `Recused — ${c.reason}` : 'Declared no conflict'} ({fmtIST(c.declaredAt)})</li>)}</ul></Card>
      )}

      <Card>
        <h2 className="font-semibold">Record the selection decision</h2>
        {b.selection ? (
          <div className="mt-2 space-y-2 text-sm">
            <Notice kind="good">Decision already recorded: {humanise(b.selection.decision)} on {fmtIST(b.selection.decidedAt)}. {b.selection.pilotId && <Link to={`/pilots/${b.selection.pilotId}`} className="link">Open the pilot workspace</Link>}</Notice>
            <p><span className="font-medium">Recorded reason:</span> {b.selection.reason}</p>
            {b.selection.exceptionalRationale && <p><span className="font-medium">Exceptional rationale:</span> {b.selection.exceptionalRationale}</p>}
            <p className="text-[13px] text-muted">A second decision is refused. Selecting awards no purchase order; it creates one linked agreement draft.</p>
          </div>
        ) : !b.readyForSelection ? (
          <Notice kind="warn">Selection stays blocked until every non-recused assigned reviewer has finalised their review. Scores and identities stay concealed until then.</Notice>
        ) : (
          <form className="mt-3 space-y-3 max-w-2xl" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <Field label="Decision" htmlFor="sel-dec"><Select id="sel-dec" value={decision} onChange={(e) => setDecision(e.target.value as any)}><option value="SELECT">Select a bid for a pilot</option><option value="NO_SELECTION">No selection</option><option value="RETURN_FOR_REVIEW">Return for review</option></Select></Field>
            {decision === 'SELECT' && (
              <Field label="Bid to select" htmlFor="sel-bid"><Select id="sel-bid" value={selectedBidId || topId || ''} onChange={(e) => setSelectedBidId(e.target.value)}>{ranked.map((r) => <option key={r.bidId} value={r.bidId}>{r.rank ? `#${r.rank} · ` : ''}{r.alias} · {r.applicant?.name ?? 'applicant'} · mean {r.mean ?? '—'}</option>)}</Select></Field>
            )}
            {decision === 'SELECT' && needsException && (
              <div className="border border-amber-text/30 bg-amber-bg rounded p-3 space-y-3">
                <p className="text-sm text-amber-text font-medium">{b.tie ? 'Top bids are tied.' : 'Selecting outside the top rank.'} Record an exceptional rationale and an independent approval from another active officer under configured policy.</p>
                <Field label="Exceptional rationale (min 10 characters)" htmlFor="sel-exc"><Textarea id="sel-exc" value={exceptionalRationale} onChange={(e) => setExceptionalRationale(e.target.value)} /></Field>
                <Field label="Independent approver (another officer's user ID)" htmlFor="sel-appr" hint="Self-approval is refused; the approver must be another active officer in this department."><Input id="sel-appr" value={independentApproverId} onChange={(e) => setIndependentApproverId(e.target.value)} /></Field>
                <Field label="Approval policy reference" htmlFor="sel-pref"><Input id="sel-pref" value={approvalPolicyRef} onChange={(e) => setApprovalPolicyRef(e.target.value)} /></Field>
              </div>
            )}
            <Field label="Reason (recorded and exported)" htmlFor="sel-reason"><Textarea id="sel-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain the comparison on the published rubric. Unsuccessful applicants receive private, non-disclosing feedback." /></Field>
            <p className="text-[12px] text-muted">This action creates exactly one pilot and one linked agreement draft. Other bids become unsuccessful and receive private feedback without competitor scores.</p>
            <ActionButton type="submit" busy={busy}>{decision === 'SELECT' ? 'Record selection and create pilot' : decision === 'NO_SELECTION' ? 'Record no selection' : 'Return for review'}</ActionButton>
          </form>
        )}
      </Card>
    </div>
  );
}

// ------------------------------- Directory -------------------------------
export function GovStartupsPage() {
  const [sp, setSp] = useSearchParams();
  const filters = { q: sp.get('q') ?? '', tags: sp.get('tags') ?? '', sector: sp.get('sector') ?? '', region: sp.get('region') ?? '', fieldReady: sp.get('fieldReady') ?? '', minTurnoverLakh: sp.get('minTurnoverLakh') ?? '', minYears: sp.get('minYears') ?? '', roundId: sp.get('roundId') ?? '' };
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => { if (v) query.set(k, v); });
  const q = useQuery<any>({ queryKey: ['gov', 'startups', query.toString()], queryFn: () => api(`/api/v1/gov/startups?${query.toString()}`), placeholderData: (prev: any) => prev });
  const roundsQ = useQuery<{ challenges: any[] }>({ queryKey: ['gov', 'challenges'], queryFn: () => api('/api/v1/gov/challenges') });
  const roundOptions = (roundsQ.data?.challenges ?? []).flatMap((c) => {
    const r = c.publishedRound ?? c.draftRound;
    const rid = r ? String(r.id ?? r._id ?? '') : '';
    return r && rid ? [{ id: rid, label: `${r.code} · ${c.title}` }] : [];
  });
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compare, setCompare] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => { if (!v) next.delete(k); else next.set(k, v); });
    setSp(next, { replace: true });
  };
  const save = async (profileId: string, name: string) => {
    setErr(null); setMsg(null);
    try { const r = await api('/api/v1/research-lists/items', { body: { profileId, note: '' } }); setMsg(`${name}: ${r.message}`); await q.refetch(); }
    catch (e) { setErr(e); }
  };
  const openCompare = async () => {
    setErr(null);
    try { setCompare(await api('/api/v1/research-lists/compare', { body: { profileIds: compareIds } })); }
    catch (e) { setErr(e); }
  };
  const rows = q.data?.rows ?? [];
  return (
    <div>
      <PageHeader
        title="Search approved startups"
        description="Search opted-in verified profiles by capability tags, sector and readiness. Tag relevance never affects eligibility or evaluation scores."
        actions={<Link to="/gov/lists" className="btn-secondary">Open research list</Link>}
      />
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <form className="sheet p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end mb-5" onSubmit={(e) => e.preventDefault()}>
        <div className="sm:col-span-2 lg:col-span-4">
          <Field label="Describe the problem (AI semantic search)" hint="Ranks opted-in startups by meaning using Gemini vector embeddings — zero bonus marks in evaluation." htmlFor="gs-q">
            <Input id="gs-q" value={filters.q} onChange={(e) => set({ q: e.target.value })} placeholder="e.g. municipal garbage fleet tracking, urban water pipe leaks, clinic cold-chain alerts" />
          </Field>
        </div>
        <Field label="Capability tags" htmlFor="gs-tags"><Input id="gs-tags" value={filters.tags} onChange={(e) => set({ tags: e.target.value, roundId: filters.roundId })} placeholder="routing, gps, dispatch" /></Field>
        <Field label="Sector" htmlFor="gs-sector"><Input id="gs-sector" value={filters.sector} onChange={(e) => set({ sector: e.target.value })} placeholder="sanitation, water…" /></Field>
        <Field label="Region" htmlFor="gs-region"><Input id="gs-region" value={filters.region} onChange={(e) => set({ region: e.target.value })} placeholder="Vadodara, Surat…" /></Field>
        <Field label="Field readiness" htmlFor="gs-ready"><Select id="gs-ready" value={filters.fieldReady} onChange={(e) => set({ fieldReady: e.target.value })}><option value="">Any readiness</option><option value="yes">Field ready</option><option value="no">Not field ready</option></Select></Field>
        <Field label="Min turnover (₹ lakh)" htmlFor="gs-turn"><Input id="gs-turn" type="number" min={0} value={filters.minTurnoverLakh} onChange={(e) => set({ minTurnoverLakh: e.target.value })} placeholder="0" /></Field>
        <Field label="Min operating years" htmlFor="gs-years"><Input id="gs-years" type="number" min={0} value={filters.minYears} onChange={(e) => set({ minYears: e.target.value })} placeholder="0" /></Field>
        <Field label="Check against challenge" htmlFor="gs-round">
          <Select id="gs-round" value={filters.roundId} onChange={(e) => set({ roundId: e.target.value })}>
            <option value="">No specific challenge</option>
            {roundOptions.map((ro) => <option key={ro.id} value={ro.id}>{ro.label}</option>)}
          </Select>
        </Field>
        <div><ActionButton variant="secondary" className="w-full" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Reset filters</ActionButton></div>
      </form>
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <p className="text-[13.5px] text-muted flex flex-wrap items-center gap-2" role="status">
              <span>
                <strong className="text-ink tnum">{q.data.total}</strong> approved profile{q.data.total === 1 ? '' : 's'}
                {q.data.browse ? ' · Browsing all opted-in profiles' : `${q.data.semanticQuery ? ` · Meaning search: “${q.data.semanticQuery}”` : ''}${q.data.queryTags?.length ? ` · Tags: ${(q.data.queryTags ?? []).join(', ')}` : ''}`}
              </span>
              {q.data.semanticMode === 'gemini' && <span className="status-good">Semantic · {q.data.semanticModel}</span>}
              {q.data.semanticMode === 'lexical_fallback' && <span className="status-neutral">Keyword fallback</span>}
            </p>
            <div className="flex items-center gap-2">
              <span className="text-[12.5px] text-muted tnum">Selected ({compareIds.length}/3)</span>
              <ActionButton variant="secondary" className="btn-sm" disabled={compareIds.length === 0} onClick={openCompare}>Compare</ActionButton>
            </div>
          </div>
          {rows.length === 0 ? <EmptyState title="No matching approved profiles" action={<ActionButton variant="secondary" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Clear filters</ActionButton>}>Zero overlaps are filtered out when searching tags. Unverified or non-consented records never appear here.</EmptyState> : (
            <div className="grid md:grid-cols-2 gap-4">
              {rows.map((r: any) => (
                <Card key={r.profileId} className="flex flex-col h-full">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <StartupMark name={r.name} size={26} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link to={`/gov/startups/${r.profileId}`} className="font-semibold text-[16px] text-ink hover:text-teal transition-colors truncate">{r.name}</Link>
                          {r.code && <span className="font-mono text-[11px] text-muted">{r.code}</span>}
                        </div>
                        <p className="text-[12.5px] text-muted truncate">{humanise(r.sector)} · {r.operatingLocation}</p>
                      </div>
                    </div>
                    {r.browse ? (
                      <span className={r.fieldReady ? 'status-good' : 'status-pending'}>{r.fieldReady ? 'Field ready' : 'Pending readiness'}</span>
                    ) : (
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="status-good tnum">{r.relevance ?? 0}% match</span>
                        {r.semanticScore !== null && r.semanticScore !== undefined && (
                          <span className="text-[11px] font-mono text-muted tnum">
                            sem {r.semanticScore}%{r.tagScore !== null && r.tagScore !== undefined ? ` · tag ${r.tagScore}%` : ''}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {r.summary && <p className="text-[13.5px] text-muted mt-3 line-clamp-2">{r.summary}</p>}

                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {r.browse ? (
                      (r.tags ?? []).map((t: string) => <span key={t} className="font-mono text-[11px] bg-paper border border-rule/80 px-2 py-0.5 rounded text-ink/80">{t}</span>)
                    ) : (
                      <>
                        {(r.matchedTags ?? []).map((t: string) => <span key={t} className="font-mono text-[11px] bg-green-bg border border-green-border px-2 py-0.5 rounded text-teal font-medium">✓ {t}</span>)}
                        {(r.missingTags ?? []).map((t: string) => <span key={t} className="font-mono text-[11px] bg-paper border border-dashed border-rule px-2 py-0.5 rounded text-muted">missing: {t}</span>)}
                      </>
                    )}
                  </div>

                  <div className="mt-3 text-[12.5px] text-muted flex flex-wrap gap-x-4 gap-y-1">
                    {r.turnoverBand && <span>Turnover: <strong className="text-ink font-medium">{r.turnoverBand}</strong></span>}
                    {r.yearsOperating !== undefined && <span>Experience: <strong className="text-ink font-medium tnum">{r.yearsOperating} yrs</strong></span>}
                    {r.identityReviewed && <span className="text-teal">Identity reviewed</span>}
                  </div>
                  {r.gateBlockers?.length > 0 && <p className="text-[12px] text-amber-text bg-amber-bg/70 border border-amber-border/60 rounded px-2.5 py-1 mt-2.5">Gate blockers: {r.gateBlockers.join('; ')}</p>}

                  <div className="mt-auto pt-3.5 border-t border-rule/80 flex flex-wrap items-center justify-between gap-2" style={{ marginTop: 14 }}>
                    <Checkbox label="Compare" checked={compareIds.includes(r.profileId)} onChange={(v) => setCompareIds((p) => v ? (p.length >= 3 ? p : [...p, r.profileId]) : p.filter((x) => x !== r.profileId))} />
                    <div className="flex items-center gap-2">
                      <ActionButton variant="secondary" className="btn-sm" onClick={() => save(r.profileId, r.name)}><Bookmark size={13} aria-hidden="true" />{r.saved ? 'Saved' : 'Save'}</ActionButton>
                      <Link to={`/gov/startups/${r.profileId}`} className="btn-ghost btn-sm">Profile →</Link>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
          {compare && <CompareModal compare={compare} onClose={() => setCompare(null)} />}
        </>
      )}
    </div>
  );
}

function CompareModal({ compare, onClose }: { compare: any; onClose: () => void }) {
  return (
    <Modal open onOpenChange={(v) => { if (!v) onClose(); }} title="Compare startups" description="Up to three approved profiles. Comparison uses the same facts; it never sends an invitation." wide>
      <div className="overflow-x-auto">
        <table className="table-base min-w-[640px]">
          <thead><tr><th>Field</th>{compare.profiles.map((p: any) => <th key={p.profileId}>{p.name}</th>)}</tr></thead>
          <tbody>
            <tr><td className="font-medium">Sector</td>{compare.profiles.map((p: any) => <td key={p.profileId}>{humanise(p.sector)}</td>)}</tr>
            <tr><td className="font-medium">Location</td>{compare.profiles.map((p: any) => <td key={p.profileId}>{p.operatingLocation}</td>)}</tr>
            <tr><td className="font-medium">Tags</td>{compare.profiles.map((p: any) => <td key={p.profileId}>{(p.tags ?? []).join(', ')}</td>)}</tr>
            <tr><td className="font-medium">Field ready</td>{compare.profiles.map((p: any) => <td key={p.profileId}>{p.fieldReady ? 'Yes' : 'No'}</td>)}</tr>
            <tr><td className="font-medium">Identity reviewed</td>{compare.profiles.map((p: any) => <td key={p.profileId}>{p.identityReviewed ? 'Yes' : 'No'}</td>)}</tr>
            <tr><td className="font-medium">Years operating</td>{compare.profiles.map((p: any) => <td key={p.profileId} className="tnum">{p.yearsOperating}</td>)}</tr>
            <tr><td className="font-medium">Turnover band</td>{compare.profiles.map((p: any) => <td key={p.profileId}>{p.turnoverBand ?? '—'}</td>)}</tr>
            <tr><td className="font-medium">Summary</td>{compare.profiles.map((p: any) => <td key={p.profileId} className="text-[13px]">{p.summary}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

export function GovStartupDetailPage() {
  const { profileId: id } = useParams();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['gov', 'startup', id], queryFn: () => api(`/api/v1/gov/startups/${id}`), enabled: Boolean(id) });
  const detail = q.data?.profile ? q.data : { profile: q.data };
  const openRounds = useQuery<any>({ queryKey: ['gov', 'challenges'], queryFn: () => api('/api/v1/gov/challenges') });
  const [note, setNote] = useState('');
  const [roundId, setRoundId] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (q.data?.note) setNote(q.data.note); }, [q.data?.note]);
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data.profile ?? q.data;
  const openRoundsList = (openRounds.data?.challenges ?? []).flatMap((c: any) => c.publishedRound && (c.publishedRound.status === 'OPEN' || c.publishedRound.status === 'CLOSED') ? [{ id: String(c.publishedRound.id ?? c.publishedRound._id), label: `${c.publishedRound.code} v${c.publishedRound.version} · ${c.publishedRound.title}` }] : []).filter((r: any) => !r.label.includes('DECIDED'));
  const save = async () => { setErr(null); setMsg(null); try { const r = await api('/api/v1/research-lists/items', { body: { profileId: p.profileId ?? id, note } }); setMsg(r.message); await q.refetch(); qc.invalidateQueries({ queryKey: ['gov', 'startups'] }); } catch (e) { setErr(e); } };
  const invite = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try { const orgId = p.organisationId ?? q.data?.profile?.organisationId; const r = await api(`/api/v1/gov/rounds/${roundId}/invitations`, { body: { startupOrgId: orgId } }); setMsg(r.message ?? 'Invited to the same public URL. The original close time is unchanged.'); await q.refetch(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/gov/startups" className="link">Search startups</Link> / {p.name}</nav>
      <PageHeader kicker={p.code ? `Profile ${p.code}` : 'Approved startup profile'} title={p.name} description={<span className="flex flex-wrap items-center gap-2"><StartupMark name={p.name} size={18} /><span>{p.sector ? humanise(p.sector) : ''} {p.operatingLocation ? `· ${p.operatingLocation}` : ''}</span></span>} />
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="font-semibold">Approved profile summary</h2>
            <div className="mt-3"><KeyValue rows={[
              { label: 'Sector', value: humanise(p.sector) },
              { label: 'Operating location', value: p.operatingLocation },
              { label: 'Capability tags', value: (p.tags ?? []).join(', ') || '—' },
              { label: 'Field readiness', value: p.fieldReady ? 'Field ready' : 'Not field ready' },
              { label: 'Identity review', value: p.identityReviewed ? 'Reviewed' : 'Not yet reviewed' },
              { label: 'Years operating', value: p.yearsOperating ?? '—' },
              { label: 'Turnover band', value: p.turnoverBand ?? (p.turnoverLakh !== undefined && p.turnoverLakh !== null ? `₹${p.turnoverLakh} lakh` : 'Not provided') },
              { label: 'Recognition reference', value: p.recognitionRef ? `${p.recognitionRef} (self-entered, never verified as DPIIT or government)` : 'None' },
              { label: 'Readiness evidence', value: p.readinessEvidence ?? p.summary ?? '—' },
              { label: 'Verification note', value: p.verificationNote ?? 'Reviewed by a platform verification administrator in this prototype. Not a government certificate.' }
            ]} /></div>
            <p className="text-[12px] text-muted mt-3">Private financial documents and contact details are never shown in directory search. Only accessible evidence summaries appear here.</p>
          </Card>
          {q.data?.history?.length > 0 && (
            <Card><h2 className="font-semibold">Invitation history</h2><ul className="mt-2 space-y-1.5 text-sm">{q.data.history.map((h: any, i: number) => <li key={i}><StatusBadge value={h.status} /> <span className="ml-1">{h.roundCode ?? h.round ?? ''} · {fmtIST(h.createdAt ?? h.at, 'd MMM yyyy')}</span></li>)}</ul></Card>
          )}
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Save privately</h2>
            <p className="text-sm text-muted mt-1">Saving adds this profile to your department-only research list with a note. It sends nothing to the startup.</p>
            <Field label="Private note" htmlFor="sd-note"><Textarea id="sd-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why this profile is relevant" /></Field>
            <ActionButton className="mt-2 w-full" onClick={save}>{q.data?.saved ? 'Update saved note' : 'Save to research list'}</ActionButton>
            {q.data?.saved && <p className="text-[12px] text-teal mt-2">Saved on your research list.</p>}
          </Card>
          <Card>
            <h2 className="font-semibold">Invite to an open challenge</h2>
            <p className="text-sm text-muted mt-1">Invites to the SAME public URL, form, deadline and rubric. One invitation per round and startup. A late invitation never moves the close.</p>
            <Field label="Published round" htmlFor="sd-round"><Select id="sd-round" value={roundId} onChange={(e) => setRoundId(e.target.value)}><option value="">Select a published round</option>{openRoundsList.map((r: any) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select></Field>
            <ActionButton className="mt-2 w-full" busy={busy} disabled={!roundId} onClick={invite}>Send invitation record</ActionButton>
            {openRoundsList.length === 0 && <p className="hint">No published round yet. Keep the profile on your list and create a challenge when ready.</p>}
            <div className="mt-2"><Link to="/gov/challenges/new" className="link text-sm">Create a new challenge from the shared need →</Link></div>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export function GovListsPage() {
  const qc = useQueryClient();
  const q = useQuery<{ list: any; privacyNote: string }>({ queryKey: ['research-list'], queryFn: () => api('/api/v1/research-lists') });
  const [selected, setSelected] = useState<string[]>([]);
  const [compare, setCompare] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const items = q.data?.list?.items ?? [];
  const act = async (fn: () => Promise<any>, ok: string) => { setErr(null); setMsg(null); try { await fn(); setMsg(ok); await q.refetch(); qc.invalidateQueries({ queryKey: ['gov', 'startups'] }); } catch (e) { setErr(e); } };
  const doCompare = async () => { setErr(null); try { setCompare(await api('/api/v1/research-lists/compare', { body: { profileIds: selected } })); } catch (e) { setErr(e); } };
  return (
    <div>
      <PageHeader kicker="Saved profiles" title="Private research list" description={q.data?.privacyNote ?? 'Private to your department. Saving a profile sends nothing to the startup.'} actions={<><Link to="/gov/startups" className="btn-secondary">Search directory</Link><Link to="/gov/challenges/new" className="btn-primary">Create challenge</Link></>} />
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : items.length === 0 ? (
        <EmptyState title="Your research list is empty" action={<Link to="/gov/startups" className="btn-primary btn-sm">Search approved startups</Link>}>Save profiles you want to remember. Saving sends nothing. When you publish a challenge, attached list members get one invitation to its public URL.</EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <p className="text-sm text-muted">{items.length} saved profile{items.length === 1 ? '' : 's'}. Publishing a draft challenge invites this list to the same public call.</p>
            <ActionButton variant="secondary" className="btn-sm" disabled={selected.length === 0} onClick={doCompare}>Compare selected ({selected.length}/3)</ActionButton>
          </div>
          <div className="space-y-3">
            {items.map((it: any) => (
              <Card key={it.profileId}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><Checkbox label="" checked={selected.includes(it.profileId)} onChange={(v) => setSelected((p) => v ? (p.length >= 3 ? p : [...p, it.profileId]) : p.filter((x) => x !== it.profileId))} /><StartupMark name={it.name} size={18} /><Link to={`/gov/startups/${it.profileId}`} className="font-semibold link">{it.name}</Link><span className="status-neutral">{(it.tags ?? []).join(', ') || 'no tags'}</span></div>
                    <p className="text-[13px] text-muted mt-1">Field ready {it.fieldReady ? 'yes' : 'no'} · identity reviewed {it.identityReviewed ? 'yes' : 'no'} · saved {fmtIST(it.addedAt, 'd MMM yyyy')}</p>
                    <div className="flex flex-wrap items-center gap-2 mt-2"><Input aria-label={`Note for ${it.name}`} defaultValue={it.note} placeholder="Private note" className="max-w-xs !min-h-[36px] !py-1 text-[13px]" onBlur={async (e) => { if (e.target.value !== it.note) await act(() => api('/api/v1/research-lists/items', { body: { profileId: it.profileId, note: e.target.value } }), `${it.name}: note saved privately.`); }} /></div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link to={`/gov/startups/${it.profileId}`} className="btn-secondary btn-sm">Open profile</Link>
                    <ActionButton variant="ghost" className="btn-sm" onClick={() => act(() => api(`/api/v1/research-lists/items/${it.profileId}`, { method: 'DELETE' }), `${it.name} removed from the list.`)}>Remove</ActionButton>
                  </div>
                </div>
              </Card>
            ))}
          </div>
          {compare && <CompareModal compare={compare} onClose={() => setCompare(null)} />}
        </>
      )}
    </div>
  );
}

// ------------------------------- Gov pilots, reviews, reports -------------------------------
export function GovPilotsPage() {
  const q = useQuery<{ pilots: any[] }>({ queryKey: ['gov', 'pilots'], queryFn: () => api('/api/v1/gov/pilots') });
  return (
    <div>
      <PageHeader kicker="Department pilots" title="Awarded pilots" description="Every pilot comes from exactly one recorded selection. Open a pilot to see agreements, milestones, evidence, obligations, validation, finance and expansion." />
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.pilots ?? []).length === 0 ? <EmptyState title="No pilots yet" action={<Link to="/gov/challenges" className="btn-secondary">Open challenges</Link>}>A pilot is created when an officer records Select for pilot after evaluation is complete.</EmptyState> : (
        <div className="space-y-3">{(q.data?.pilots ?? []).map((p) => (
          <Card key={p.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{p.code}</span><StatusBadge value={p.status} /></div><h2 className="font-serif text-xl mt-1">{p.title}</h2><p className="text-sm text-muted mt-1">Startup: {p.startupName} · ceiling {formatINRLocal(p.amountPaise)} · trial {fmtIST(p.startAt, 'd MMM yyyy')} – {fmtIST(p.endAt, 'd MMM yyyy')}</p><p className="text-[13px] text-muted mt-1">Milestones: {(p.milestones ?? []).map((m: any) => `${m.key} ${humanise(m.status)}`).join(' · ') || 'none'} · Finance reviews: {p.PaymentReviewCount ?? 0}</p></div>
              <Link to={`/pilots/${p.id}`} className="btn-primary btn-sm">Open pilot <ArrowRight size={14} aria-hidden="true" /></Link>
            </div>
          </Card>
        ))}</div>
      )}
    </div>
  );
}
function formatINRLocal(paise: number) { return `₹${new Intl.NumberFormat('en-IN').format(Math.round((paise ?? 0) / 100))}`; }

export function GovReviewsPage() {
  const q = useQuery<{ assignments: any[] }>({ queryKey: ['gov', 'reviews'], queryFn: () => api('/api/v1/gov/reviews') });
  return (
    <div>
      <PageHeader kicker="Expert evaluation" title="Review assignments and conflicts" description="Only final scores count. A conflicted reviewer must recuse, loses further access and is replaced. Scores are hidden until finalisation." />
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.assignments ?? []).length === 0 ? <EmptyState title="No expert assignments yet">Close a round and assign an approved expert to its anonymous bids from the challenge’s Bids tab.</EmptyState> : (
        <div className="sheet overflow-x-auto">
          <table className="table-base min-w-[820px]">
            <thead><tr><th>Round</th><th>Bid</th><th>Reviewer</th><th>Conflict declaration</th><th>Assignment</th><th>Review status</th><th>Final total</th></tr></thead>
            <tbody>{q.data!.assignments.map((a) => (
              <tr key={a.id}>
                <td className="font-mono text-[12px]">{a.roundCode}<p className="text-muted">{a.roundId}</p></td><td className="font-mono">{a.bidAlias}</td><td>{a.reviewerName}</td>
                <td>{a.conflictDeclared ? (a.hasConflict ? <><StatusBadge value="RECUSED" /><p className="text-[12px] text-muted mt-1">{a.conflictReason}</p></> : 'No conflict') : <span className="status-pending">Not declared</span>}</td>
                <td><StatusBadge value={a.status} /></td><td><StatusBadge value={a.reviewStatus} /></td><td className="tnum font-semibold">{a.total !== null && a.total !== undefined ? a.total : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function GovReportsPage() {
  const q = useQuery<any>({ queryKey: ['gov', 'reports'], queryFn: () => api('/api/v1/gov/reports') });
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const m = q.data.metrics;
  const statusNote = (s: any, detail: ReactNode) => s?.status === 'insufficient_data' ? <span className="text-muted">{detail}</span> : detail;
  return (
    <div>
      <PageHeader kicker="Computed metrics" title="Department reports" description="Every figure is computed from this organisation’s actual records. Denominators and units are stated. “Insufficient data” replaces an invented percentage." />
      <p className="text-[13px] text-muted mb-4">Generated {fmtIST(q.data.generatedAt)}. {q.data.notes}</p>
      <div className="grid md:grid-cols-2 gap-4">
        <Card><p className="kicker">{m.timeToFirstBid.label}</p><p className="text-2xl font-semibold tnum mt-1">{m.timeToFirstBid.medianHours !== null ? `${m.timeToFirstBid.medianHours} h` : 'Insufficient data'}</p><p className="text-[13px] text-muted mt-1">{m.timeToFirstBid.explanation}</p>{m.timeToFirstBid.samples?.length > 0 && <ul className="mt-3 text-[13px] space-y-1">{m.timeToFirstBid.samples.map((s: any, i: number) => <li key={i}><span className="font-mono">{s.roundCode}</span>: {s.hours} h from publish to first submitted bid</li>)}</ul>}</Card>
        <Card><p className="kicker">{m.applicationsBySource.label}</p><p className="text-2xl font-semibold tnum mt-1">{statusNote(m.applicationsBySource, `${m.applicationsBySource.total} submitted`)}</p>{m.applicationsBySource.total > 0 ? <><p className="text-sm mt-1">Open: {m.applicationsBySource.open} ({m.applicationsBySource.openShare}%) · Invited: {m.applicationsBySource.invited} ({m.applicationsBySource.invitedShare}%)</p><SourceSplitChart openCount={m.applicationsBySource.open} invitedCount={m.applicationsBySource.invited} /></> : null}<p className="text-[13px] text-muted mt-1">{m.applicationsBySource.explanation}</p></Card>
        <Card><p className="kicker">{m.pilotsMeetingTargets.label}</p><p className="text-2xl font-semibold tnum mt-1">{m.pilotsMeetingTargets.withClaim ? `${m.pilotsMeetingTargets.meeting} of ${m.pilotsMeetingTargets.withClaim} (${m.pilotsMeetingTargets.share}%)` : 'Insufficient data'}</p><p className="text-[13px] text-muted mt-1">{m.pilotsMeetingTargets.explanation}</p>{m.pilotsMeetingTargets.pilots?.length > 0 && <ul className="mt-3 text-[13px] space-y-1">{m.pilotsMeetingTargets.pilots.map((p: any, i: number) => <li key={i}><span className="font-mono">{p.code}</span>: {p.signed ? 'Signed and met target' : p.pass ? `Passing, ${humanise(p.assessmentStatus)}` : `Below target (${humanise(p.assessmentStatus)})`}</li>)}</ul>}</Card>
        <Card><p className="kicker">{m.signingToFinance.label}</p><p className="text-2xl font-semibold tnum mt-1">{m.signingToFinance.medianHours !== null ? `${m.signingToFinance.medianHours} h` : 'Insufficient data'}</p><p className="text-[13px] text-muted mt-1">{m.signingToFinance.explanation}</p>{m.signingToFinance.samples?.length > 0 && <ul className="mt-3 text-[13px] space-y-1">{m.signingToFinance.samples.map((s: any, i: number) => <li key={i}><span className="font-mono">{s.pilotCode}</span>: {s.hours} h from sign-off to finance review creation</li>)}</ul>}</Card>
        <Card className="md:col-span-2"><p className="kicker">{m.overdueActions.label}</p><p className="text-2xl font-semibold tnum mt-1">{m.overdueActions.total} overdue</p><p className="text-[13px] text-muted mt-1">{m.overdueActions.explanation}</p>{m.overdueActions.rows?.length > 0 ? <ul className="mt-3 text-sm space-y-1">{m.overdueActions.rows.map((r: any, i: number) => <li key={i}><span className="font-mono text-[12px]">{r.pilotCode}</span> · {r.title} · owner {r.owner} · {r.overdueDays} day(s) overdue · impact {humanise(r.impact)} · {humanise(r.status)}</li>)}</ul> : <p className="text-sm text-teal mt-2">No overdue actions on current records.</p>}</Card>
      </div>
    </div>
  );
}

export { WardGrid };
