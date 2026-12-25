import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Download, FileText, RefreshCw, ShieldAlert } from 'lucide-react';
import { api, ApiError, downloadFile } from '../lib/api';
import { fmtIST, formatINR, formatNumber, humanise } from '../lib/format';
import { WardGrid } from '../components/brand';
import { BlockedDaysTimeline, PickupDotMatrix } from '../components/charts';
import { ActionButton, Card, Checkbox, CopyHash, EmptyState, ErrorPanel, Field, Input, KeyValue, LoadingBlock, Notice, PageHeader, Section, Select, StatusBadge, Textarea } from '../components/ui';

const TAB_LABELS: Record<string, string> = {
  overview: 'Overview', agreement: 'Agreement', milestones: 'Milestones', evidence: 'Evidence', obligations: 'Obligations',
  validation: 'Validation', finance: 'Finance', expansion: 'Expansion', timeline: 'Timeline'
};

type Ctx = { ws: any; refetchWs: () => Promise<any>; role: string; roles: string[]; pilotId: string };
export function usePilot(): Ctx { return useOutletContext<Ctx>(); }

export function PilotLayout() {
  const { id } = useParams();
  const loc = useLocation();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['pilot', id, 'workspace'], queryFn: () => api(`/api/v1/pilots/${id}`), retry: false });
  const home = q.data?.roles?.includes('OFFICER') ? '/gov/pilots' : q.data?.roles?.includes('STARTUP_MEMBER') ? '/startup/pilots' : q.data?.roles?.includes('VALIDATOR') ? '/validator' : q.data?.roles?.includes('FINANCE') ? '/finance' : '/';
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) {
    const status = (q.error as any)?.status;
    return <EmptyState title={status === 404 ? 'Pilot not found' : status === 403 ? 'You do not have access to this pilot' : 'Could not load this pilot'} action={<Link to={home} className="btn-secondary">Back</Link>}>{status === 404 ? 'The pilot may belong to another department, or it does not exist.' : status === 403 ? 'Only the department, the selected startup and assigned reviewers can open this workspace.' : 'Try again from your workspace.'}</EmptyState>;
  }
  const ws = q.data;
  const tabs = (ws.tabs ?? ['overview']).map((t: string) => ({ key: t, label: TAB_LABELS[t] ?? humanise(t) }));
  const active = loc.pathname.split('/')[3] ?? 'overview';
  const decisions = ws.decisions ?? {};
  const toneCls = (tone: string) => tone === 'good' ? 'border-teal/40 bg-green-bg' : tone === 'bad' ? 'border-red-text/30 bg-red-bg' : tone === 'warn' ? 'border-amber-text/30 bg-amber-bg' : 'border-rule bg-white';
  const ctx: Ctx = { ws, refetchWs: () => q.refetch(), role: ws.role, roles: ws.roles, pilotId: id! };
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to={home} className="link">Your workspace</Link> / {ws.pilot.code}</nav>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-4">
        <div className="max-w-3xl">
          <p className="kicker mb-1">{ws.pilot.code} · {ws.pilot.departmentName} with {ws.pilot.startupName} · your role {humanise(ws.role)}</p>
          <h1 className="font-serif text-3xl md:text-[34px] text-ink">{ws.pilot.title}</h1>
          <p className="text-muted mt-2 text-[15px]">Trial {fmtIST(ws.pilot.startAt, 'd MMM yyyy')} – {fmtIST(ws.pilot.endAt, 'd MMM yyyy')} · {ws.pilot.trialDays} days · {formatINR(ws.pilot.amountPaise)}{ws.pilot.measureMode === 'REVIEWED_METRIC' && ws.pilot.metric ? ` · target ${ws.pilot.metric.operator} ${ws.pilot.metric.target} ${ws.pilot.metric.unit}` : ` · target ≥ ${ws.pilot.targetPercent}% on-time pickups`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2"><StatusBadge value={ws.pilot.status} /><span className="status-neutral">Agreement v{ws.agreement?.version ?? '—'}</span>{ws.pilot.correctionClosesAt && <span className="status-neutral">Correction window closes {fmtIST(ws.pilot.correctionClosesAt)}</span>}</div>
      </div>
      {ws.nextAction && (
        <div className="mb-4 rounded-lg border border-teal/30 bg-green-bg/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm"><span className="font-semibold">Next action</span> · {ws.nextAction.owner}: {ws.nextAction.text}</p>
          <Link to={ws.nextAction.link} className="btn-secondary btn-sm">Go there <ArrowRight size={14} aria-hidden="true" /></Link>
        </div>
      )}
      <div className="grid sm:grid-cols-3 gap-3 mb-5">
        {([['performance', 'Performance'], ['payment', 'Payment'], ['expansion', 'Expansion']] as [string, string][]).map(([key, label]) => (
          <div key={key} className={`rounded-lg border px-4 py-3 ${toneCls(decisions[key]?.tone ?? 'neutral')}`}>
            <p className="kicker">{label}</p>
            <p className="text-sm font-semibold mt-0.5">{humanise(decisions[key]?.status ?? 'not started').replace(/Pilot Pending/i, 'Pending')}</p>
            <p className="text-[13px] text-muted mt-0.5">{decisions[key]?.answer}</p>
          </div>
        ))}
      </div>
      <nav aria-label="Pilot sections" className="flex flex-nowrap overflow-x-auto no-scrollbar gap-1 border-b border-rule mb-6">
        {tabs.map((t: any) => (
          <NavLink key={t.key} to={t.key === 'overview' ? `/pilots/${id}` : `/pilots/${id}/${t.key}`} end={t.key === 'overview'} className={({ isActive }) => `px-3.5 py-2.5 text-[13.5px] whitespace-nowrap shrink-0 rounded-t border-b-2 -mb-px transition-colors ${isActive || (t.key === 'overview' && active === 'overview') ? 'border-teal text-teal font-semibold bg-teal/[0.03]' : 'border-transparent text-muted hover:text-ink hover:bg-paper'}`}>{t.label}</NavLink>
        ))}
      </nav>
      <Outlet context={ctx} />
    </div>
  );
}

export function PilotOverviewTab() {
  const { ws, refetchWs } = usePilot();
  useEffect(() => { refetchWs(); /* refresh on open */ }, []);
  const d = ws;
  return (
    <div className="space-y-6">
      <Section title="What is owed" subtitle="Derived directly from current evidence, certificate and clearance records.">
        {(d.derivedOutstanding ?? []).length === 0 ? <Notice kind="good">No outstanding item is derived for the focus milestone{s(d)}.</Notice> : (
          <ul className="grid md:grid-cols-2 gap-3">{(d.derivedOutstanding ?? []).map((o: any, i: number) => (
            <li key={i} className="sheet p-4 text-sm flex flex-col justify-between gap-2">
              <div>
                <p className="font-semibold text-ink">{o.title ?? o.text ?? humanise(o.code ?? 'item')}</p>
                {(o.detail || o.reason) && <p className="text-[13px] text-muted mt-1">{o.detail ?? o.reason}</p>}
              </div>
              {o.link && <Link to={o.link} className="link text-[13px] font-medium self-start">Open →</Link>}
            </li>
          ))}</ul>
        )}
      </Section>

      <Section title="Milestones" actions={<Link to={`/pilots/${d.pilot.id}/milestones`} className="btn-ghost btn-sm">All milestone detail</Link>}>
        <div className="sheet overflow-x-auto">
          <table className="table-base min-w-[640px]">
            <thead><tr><th>Milestone</th><th>Amount</th><th>Status</th><th>Assessment</th><th>Signature</th><th>Certificate</th></tr></thead>
            <tbody>{(d.milestones ?? []).map((m: any) => (
              <tr key={m.id} className={m.id === d.focusMilestoneId ? 'bg-teal/[0.03]' : ''}>
                <td><p className="font-semibold">{m.key} · {m.title}</p><p className="text-[12px] text-muted mt-0.5">Target {m.comparator} {m.target} {m.unit} · claim v{m.latestClaimVersion ?? '—'}</p></td>
                <td className="tnum font-semibold whitespace-nowrap">{formatINR(m.amountPaise)}</td>
                <td><StatusBadge value={m.status} /></td>
                <td>{m.assessment ? <div className="flex flex-wrap items-center gap-1.5"><StatusBadge value={m.assessment.pass ? 'PASS' : 'BELOW_TARGET'} /> <span className="text-[12px] text-muted tnum">{m.assessment.matchedCount ?? '—'} matched</span></div> : <span className="text-muted text-[13px]">No claim</span>}</td>
                <td>{m.signedOff ? <span className="status-good">Signed off</span> : <span className="status-neutral">Not signed</span>}</td>
                <td>{m.certificate ? <StatusBadge value={m.certificate.status} /> : <span className="status-pending">Certificate due</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Section>

      <div className="grid lg:grid-cols-[1.4fr_1fr] gap-6 items-start">
        <Section title="Open obligations" actions={<Link to={`/pilots/${d.pilot.id}/obligations`} className="btn-ghost btn-sm">Full ledger & timeline</Link>}>
          {(d.openObligations ?? []).length === 0 ? <p className="text-sm text-muted">No open or disputed obligations.</p> : (
            <ul className="space-y-2">{(d.openObligations ?? []).map((o: any) => (
              <li key={o.id} className="sheet p-3.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">{o.title}</p>
                  <p className="text-[12px] text-muted mt-0.5">{humanise(o.category)} · affects {humanise(o.impact)} · {o.responsiblePerson || 'unassigned'}{o.dueAt ? ` · due ${fmtIST(o.dueAt, 'd MMM yyyy')}` : ''}</p>
                </div>
                <StatusBadge value={o.status} />
              </li>
            ))}</ul>
          )}
        </Section>
        <div className="space-y-4">
          <Card>
            <h2 className="font-semibold">Parties & access</h2>
            <div className="mt-3"><KeyValue rows={[
              { label: 'Department', value: d.pilot.departmentName },
              { label: 'Startup', value: d.pilot.startupName },
              { label: 'Your roles', value: (d.roles ?? []).map(humanise).join(', ') },
              { label: 'Sites cleared', value: `${d.clearedSites} of ${d.totalSites}` },
              { label: 'All milestones signed', value: d.allMilestonesSigned ? 'Yes' : 'No' },
              { label: 'Measure mode', value: humanise(d.pilot.measureMode) }
            ]} /></div>
          </Card>
          <Card>
            <h2 className="font-semibold">Assigned validators</h2>
            {(d.validators ?? []).length === 0 ? <p className="text-sm text-muted mt-1">No independent validator assigned yet.</p> : <ul className="mt-2 space-y-1.5 text-sm">{(d.validators ?? []).map((v: any) => <li key={v.id} className="flex items-center justify-between gap-2"><span>{humanise(v.status)}</span><span className="text-[12px] text-muted">{v.hasConflict ? 'Recused' : v.conflictDeclared ? 'No conflict declared' : 'Declaration pending'}</span></li>)}</ul>}
          </Card>
        </div>
      </div>
    </div>
  );
}
function s(d: any) { return d.milestones?.length === 1 ? '' : 's'; }

// ----------------------------- Agreement -----------------------------
const TERM_FIELDS: [string, string, boolean?][] = [
  ['scope', 'Scope'], ['sandboxBoundaries', 'Sandbox boundaries'], ['participants', 'Participants'], ['operatingSites', 'Operating sites'],
  ['baseline', 'Baseline'], ['outcome', 'Outcome'], ['targets', 'Targets'], ['safetyStopConditions', 'Safety stop conditions'],
  ['responsibilities', 'Responsibilities'], ['schedule', 'Schedule'], ['sourceCustodian', 'Source custodian'], ['allowedData', 'Allowed data'],
  ['retentionAndDeletion', 'Retention and deletion'], ['priorIP', 'Prior IP'], ['newIP', 'New IP'], ['access', 'Access'],
  ['incidentContacts', 'Incident contacts'], ['fallback', 'Fallback'], ['riskOwner', 'Risk owner'], ['paymentDocuments', 'Payment documents'],
  ['paymentDueDates', 'Payment due dates'], ['correctionRights', 'Correction rights'], ['disputeHandling', 'Dispute handling'], ['exitAndReuse', 'Exit and reuse']
];

export function PilotAgreementTab() {
  const { ws, refetchWs, role, pilotId } = usePilot();
  const qc = useQueryClient();
  const ag = ws.agreement;
  const [editing, setEditing] = useState(false);
  const [terms, setTerms] = useState<Record<string, string>>({});
  const [area, setArea] = useState<'RISK' | 'CLAUSES' | 'DATA_ACCESS'>('RISK');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const startEdit = () => { setTerms(Object.fromEntries(TERM_FIELDS.map(([k]) => [k, ag?.terms?.[k] ?? '']))); setEditing(true); };
  const run = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true); setErr(null); setMsg(null);
    try { await fn(); setMsg(ok); await refetchWs(); qc.invalidateQueries({ queryKey: ['pilot'] }); return true; } catch (e) { setErr(e); return false; } finally { setBusy(false); }
  };
  if (!ag) return <EmptyState title="No agreement draft yet">The department creates the agreement from the selected bid. Contact the responsible officer.</EmptyState>;
  const acked = (orgId: string) => (ag.acknowledgements ?? []).some((a: any) => String(a.partyOrgId) === String(orgId));
  const deptAck = acked(ws.pilot.departmentOrgId); const startupAck = acked(ws.pilot.startupOrgId);
  const myAck = role === 'OFFICER' ? deptAck : role === 'STARTUP_MEMBER' ? startupAck : true;
  const canAck = ['OFFICER', 'STARTUP_MEMBER'].includes(role) && ['DRAFT', 'AWAITING_ACKNOWLEDGEMENTS'].includes(ag.status) && !myAck;
  const reviewAreas = ['RISK', 'CLAUSES', 'DATA_ACCESS'] as const;
  const reviewed = new Set((ag.reviews ?? []).map((r: any) => r.area));
  const allReviewed = reviewAreas.every((a) => reviewed.has(a));
  const canReview = role === 'OFFICER';
  const canActivate = role === 'OFFICER' && deptAck && startupAck && allReviewed && ['AWAITING_ACKNOWLEDGEMENTS', 'AGREEMENT_DRAFT', 'DRAFT'].includes(ag.status);
  return (
    <div>
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h2 className="font-semibold">Agreement version {ag.version} · <StatusBadge value={ag.status} /></h2><p className="text-[13px] text-muted mt-1">In-app acknowledgements are prototype records, not legal signatures. Any term change creates a new draft version that needs fresh acknowledgements, designated reviews and activation.</p></div>
              {role === 'OFFICER' && ag.status !== 'SUPERSEDED' && !editing && <ActionButton variant="secondary" className="btn-sm" onClick={startEdit}>Edit terms (new version)</ActionButton>}
            </div>
            {!editing ? (
              <div className="mt-3"><KeyValue rows={TERM_FIELDS.map(([k, label]) => ({ label, value: ag.terms?.[k] ?? '—' }))} /></div>
            ) : (
              <div className="mt-3 space-y-3">
                <Notice kind="warn">Saving creates a new draft version and supersedes version {ag.version}. Earlier acknowledgements stay on record but do not apply to the new version.</Notice>
                <div className="grid sm:grid-cols-2 gap-3">{TERM_FIELDS.map(([k, label]) => <Field key={k} label={label} htmlFor={`term-${k}`}><Textarea id={`term-${k}`} value={terms[k] ?? ''} onChange={(e) => setTerms((p) => ({ ...p, [k]: e.target.value }))} /></Field>)}</div>
                <div className="flex gap-2"><ActionButton busy={busy} onClick={async () => { const ok = await run(() => api(`/api/v1/agreements/${ag.id}`, { method: 'PATCH', body: { terms } }), 'Agreement terms saved. A new draft version was created and requires acknowledgements, reviews and activation.'); if (ok) setEditing(false); }}>Save as new version</ActionButton><ActionButton variant="secondary" onClick={() => setEditing(false)}>Cancel</ActionButton></div>
              </div>
            )}
          </Card>
          <Card>
            <h2 className="font-semibold">Designated reviews</h2>
            <p className="text-sm text-muted mt-1">Risk, clauses and data access must each be reviewed by the department officer or an assigned validator before activation.</p>
            <ul className="mt-2 space-y-1.5 text-sm">{reviewAreas.map((a) => { const r = (ag.reviews ?? []).find((x: any) => x.area === a); return <li key={a}><span className="font-medium">{humanise(a)}</span>: {r ? <>{r.reviewerName} · {fmtIST(r.reviewedAt)} · <span className="text-muted">{r.note}</span></> : <span className="text-muted">Not reviewed</span>}</li>; })}</ul>
            {canReview && (
              <div className="mt-3 grid sm:grid-cols-[180px_1fr_auto] gap-2 items-end">
                <Field label="Area" htmlFor="ag-area"><Select id="ag-area" value={area} onChange={(e) => setArea(e.target.value as any)}>{reviewAreas.map((a) => <option key={a} value={a}>{humanise(a)}</option>)}</Select></Field>
                <Field label={`${humanise(area)} review note`} htmlFor="ag-note"><Textarea id="ag-note" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-[44px]" /></Field>
                <ActionButton busy={busy} disabled={note.trim().length < 5} onClick={async () => { const ok = await run(() => api(`/api/v1/agreements/${ag.id}/review`, { body: { area, note: note.trim() } }), `${humanise(area)} review recorded on version ${ag.version}.`); if (ok) setNote(''); }}>Record review</ActionButton>
              </div>
            )}
            {role !== 'OFFICER' && role !== 'VALIDATOR' && <p className="text-[12px] text-muted mt-2">Only the department officer or an assigned validator records these reviews.</p>}
          </Card>
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Acknowledgements and activation</h2>
            <div className="mt-2"><KeyValue rows={[
              { label: 'Department acknowledgement', value: deptAck ? `Recorded · ${ws.pilot.departmentName}` : 'Pending' },
              { label: 'Startup acknowledgement', value: startupAck ? `Recorded · ${ws.pilot.startupName}` : 'Pending' },
              { label: 'Designated reviews', value: `${reviewAreas.filter((a) => reviewed.has(a)).length} of 3 recorded` }
            ]} /></div>
            {canAck && <ActionButton className="mt-3 w-full" busy={busy} onClick={() => run(() => api(`/api/v1/agreements/${ag.id}/acknowledge`, { body: {}, idempotency: true }), `You acknowledged agreement v${ag.version} in the app. This is not a legal signature.`)}>Acknowledge agreement v{ag.version}</ActionButton>}
            {role === 'OFFICER' && (
              <>
                <ActionButton className="mt-2 w-full" busy={busy} disabled={!canActivate} onClick={() => run(() => api(`/api/v1/pilots/${pilotId}/activate`, { body: {}, idempotency: true }), 'Pilot activated. The trial clock and evidence workspace are now live.')}>Activate pilot</ActionButton>
                {!canActivate && <p className="hint">Activation needs both acknowledgements on the latest version and all three designated reviews{!startupAck ? ' (startup acknowledgement pending)' : ''}.</p>}
              </>
            )}
          </Card>
          <Card>
            <h2 className="font-semibold text-sm">Version history</h2>
            <ul className="mt-2 space-y-2 text-sm">{(ws.agreementVersions ?? []).map((v: any) => (
              <li key={v.id} className="border-l-2 border-rule pl-2"><p className="font-medium">v{v.version} · <StatusBadge value={v.status} /></p><p className="text-[12px] text-muted">{fmtIST(v.createdAt)} · {(v.acknowledgements ?? []).length} acknowledgement(s) · {(v.reviews ?? []).length} review(s)</p></li>
            ))}</ul>
            <p className="text-[12px] text-muted mt-2">Superseded versions stay readable and are never overwritten.</p>
          </Card>
        </aside>
      </div>
    </div>
  );
}

// ----------------------------- Milestones -----------------------------
export function PilotMilestonesTab() {
  const { ws, pilotId } = usePilot();
  return (
    <div className="space-y-4">
      <Notice kind="info">Milestone outcomes, independent sign-off, certificate acceptance and finance status are shown separately. Finance reviews a milestone only after a signed passing result and an accepted certificate.</Notice>
      {(ws.milestones ?? []).map((m: any) => (
        <Card key={m.id} className={m.id === ws.focusMilestoneId ? 'ring-1 ring-teal/40' : ''}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{m.key}</span><StatusBadge value={m.status} />{m.id === ws.focusMilestoneId && <span className="status-neutral">Focus milestone</span>}</div><h2 className="font-serif text-xl mt-1">{m.title}</h2><p className="text-sm text-muted mt-1">{formatINR(m.amountPaise)} · target {m.comparator} {m.target} {m.unit}{m.baseline !== null && m.baseline !== undefined ? ` from baseline ${m.baseline}` : ''}{m.dueAt ? ` · due ${fmtIST(m.dueAt)}` : ''}</p></div>
            <div className="flex flex-wrap gap-2"><Link to={`/pilots/${pilotId}/evidence`} className="btn-secondary btn-sm">Evidence</Link>{m.financeReview && <Link to={`/finance/reviews/${m.financeReview.id}`} className="btn-secondary btn-sm">Finance review</Link>}</div>
          </div>
          <div className="mt-3 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="border border-rule rounded p-3"><p className="kicker">Claim</p>{m.claimCount ? <p className="mt-1">v{m.latestClaimVersion} · {m.claimCount} version(s)</p> : <p className="text-muted mt-1">Not uploaded</p>}</div>
            <div className="border border-rule rounded p-3"><p className="kicker">Assessment</p>{m.assessment ? <><p className="mt-1"><StatusBadge value={m.assessment.pass ? 'PASS' : 'BELOW_TARGET'} /> <span className="text-[12px]">matched {m.assessment.matchedCount ?? '—'} of {m.assessment.total ?? '—'}</span></p><p className="text-[12px] text-muted mt-1">Status {humanise(m.assessment.status)}{m.assessment.shortfall ? ` · shortfall ${m.assessment.shortfall}` : ''}</p></> : <p className="text-muted mt-1">No assessment yet</p>}</div>
            <div className="border border-rule rounded p-3"><p className="kicker">Independent sign-off</p>{m.signedOff ? <><p className="mt-1 status-good inline-block">Signed</p><p className="text-[12px] text-muted mt-1">{fmtIST(m.signoff.signedAt)} · evidence v{m.signoff.evidenceVersion}</p></> : <p className="text-muted mt-1">Not signed</p>}</div>
            <div className="border border-rule rounded p-3"><p className="kicker">Certificate and finance</p><p className="mt-1">{m.certificate ? <>Certificate v{m.certificate.version} <StatusBadge value={m.certificate.status} /></> : 'Certificate not uploaded'}</p><p className="text-[12px] text-muted mt-1">{m.financeReview ? <>Finance: <StatusBadge value={m.financeReview.status} />{m.financeReview.settlement ? ` · simulated settlement ${m.financeReview.settlement.reference}` : ''}</> : 'No finance review yet'}</p></div>
          </div>
        </Card>
      ))}
    </div>
  );
}

// ----------------------------- Evidence -----------------------------
const TECH_SHORT: Record<string, string> = { solution: 'Solution', implementationSteps: 'Implementation steps', timeline: 'Timeline', risks: 'Risks', deliverables: 'Deliverables', costBreakdown: 'Cost breakdown', expectedOutcomes: 'Expected outcomes' };

function AnomalySignalCard({ report }: { report: any }) {
  const sev = String(report.severity ?? 'LOW');
  const score = Number(report.score ?? 0);
  const badgeCls = sev === 'HIGH' ? 'status-bad' : sev === 'ELEVATED' ? 'status-pending' : 'status-good';
  const barCls = sev === 'HIGH' ? 'bg-red-text' : sev === 'ELEVATED' ? 'bg-[#C0893D]' : 'bg-teal';
  const m = report.metrics ?? {};
  return (
    <div className="rounded-lg border border-rule bg-paper/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="kicker text-teal">AI/ML · Unsupervised evidence anomaly detector</p>
          <p className="text-[13px] text-muted mt-0.5">{report.method}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="status-neutral">Advisory only</span>
          <span className={badgeCls}>{humanise(sev)} · {score}/100</span>
        </div>
      </div>
      <div className="h-2 w-full rounded-full bg-rule/50 overflow-hidden" role="meter" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label="Evidence anomaly score">
        <div className={`h-full rounded-full transition-all ${barCls}`} style={{ width: `${Math.max(4, Math.min(100, score))}%` }} />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[12.5px]">
        <div className="rounded border border-rule/80 bg-sheet px-3 py-2"><p className="kicker">Median gap</p><p className="font-semibold tnum mt-0.5">{m.medianGapSeconds !== null && m.medianGapSeconds !== undefined ? `${m.medianGapSeconds}s` : '—'}</p></div>
        <div className="rounded border border-rule/80 bg-sheet px-3 py-2"><p className="kicker">Gap CV</p><p className="font-semibold tnum mt-0.5">{m.gapCv !== null && m.gapCv !== undefined ? m.gapCv : '—'}</p></div>
        <div className="rounded border border-rule/80 bg-sheet px-3 py-2"><p className="kicker">SLA cutoff</p><p className="font-semibold tnum mt-0.5">{m.slaCutoffSharePercent !== null && m.slaCutoffSharePercent !== undefined ? `${m.slaCutoffSharePercent}%` : '—'}</p></div>
        <div className="rounded border border-rule/80 bg-sheet px-3 py-2"><p className="kicker">Missing streak</p><p className="font-semibold tnum mt-0.5">{m.maxMissingStreak ?? 0}</p></div>
      </div>
      {(report.flags ?? []).length === 0 ? (
        <p className="text-[13px] text-teal">No unusual timestamp bursts, bot-like uniform intervals, or SLA-cutoff clusters detected in this snapshot.</p>
      ) : (
        <ul className="space-y-2">
          {report.flags.map((f: any) => (
            <li key={f.code} className="rounded border border-rule bg-sheet px-3 py-2.5 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">{f.title}</span>
                <span className="font-mono text-[11.5px] text-muted">{f.metric}</span>
              </div>
              <p className="text-muted mt-0.5">{f.detail}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11.5px] text-muted">{report.disclaimer}</p>
    </div>
  );
}

export function EvidenceFlags({ flags }: { flags: any[] }) {
  const [filter, setFilter] = useState<string>('all');
  if (!flags?.length) return <p className="text-sm text-muted">No exception flags in this assessment.</p>;
  const counts = flags.reduce((acc: Record<string, number>, f: any) => {
    const r = String(f.reason ?? 'other');
    acc[r] = (acc[r] ?? 0) + 1;
    return acc;
  }, {});
  const visible = filter === 'all' ? flags : flags.filter((f) => String(f.reason) === filter);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter exception flags">
        <button type="button" onClick={() => setFilter('all')} className={`px-2.5 py-1 rounded-full text-[12px] font-medium border transition-colors ${filter === 'all' ? 'bg-ink text-white border-ink' : 'bg-white border-rule text-muted hover:text-ink'}`}>All ({flags.length})</button>
        {Object.entries(counts).map(([reason, count]) => (
          <button key={reason} type="button" onClick={() => setFilter(reason)} className={`px-2.5 py-1 rounded-full text-[12px] font-medium border transition-colors ${filter === reason ? 'bg-teal text-white border-teal' : 'bg-white border-rule text-muted hover:text-ink'}`}>
            {humanise(reason)} ({String(count)})
          </button>
        ))}
      </div>
      <div className="border border-rule rounded-lg overflow-x-auto bg-white">
        <table className="table-base">
          <thead><tr><th className="w-20">Row</th><th className="w-32">Pickup ID</th><th>Exception reason</th></tr></thead>
          <tbody>{visible.map((f: any, i: number) => (
            <tr key={i}>
              <td className="tnum text-muted">{f.line ?? f.row ?? i + 1}</td>
              <td className="font-mono text-[12.5px] font-medium">{f.id ?? f.pickup_id ?? '—'}</td>
              <td><StatusBadge value={f.reason} tone={f.reason === 'repeat' ? 'status-bad' : f.reason === 'late' ? 'status-pending' : 'status-neutral'} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

export function PilotEvidenceTab() {
  const { ws, refetchWs, pilotId, roles } = usePilot();
  const qc = useQueryClient();
  const reduce = useReducedMotion();
  const [milestoneId, setMilestoneId] = useState<string>(ws.focusMilestoneId ?? '');
  useEffect(() => { if (!milestoneId && ws.focusMilestoneId) setMilestoneId(ws.focusMilestoneId); }, [ws.focusMilestoneId]);
  const q = useQuery<any>({ queryKey: ['pilot', pilotId, 'evidence', milestoneId], queryFn: () => api(`/api/v1/pilots/${pilotId}/evidence${milestoneId ? `?milestoneId=${milestoneId}` : ''}`) });
  const [selectedAssessment, setSelectedAssessment] = useState<string>('');
  const [csvFile, setCsvFile] = useState<File | null>(null); const [reason, setReason] = useState('');
  const [metric, setMetric] = useState({ observed: '', sampleSize: '', note: '', reason: '', file: null as File | null });
  const [refKind, setRefKind] = useState<'SCHEDULE' | 'MUNICIPAL_LOG'>('MUNICIPAL_LOG'); const [refFile, setRefFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setMsg(null); setErr(null); setSelectedAssessment(''); }, [milestoneId]);
  const d = q.data;
  const assessments: any[] = d?.assessments ?? [];
  const currentA = assessments.find((a) => a.isCurrent) ?? assessments[assessments.length - 1];
  const selected = assessments.find((a) => a.id === selectedAssessment) ?? currentA;
  const selIndex = selected ? assessments.findIndex((a) => a.id === selected.id) : -1;
  const prev = selIndex > 0 ? assessments[selIndex - 1] : null;
  const refresh = async () => { await q.refetch(); await refetchWs(); qc.invalidateQueries({ queryKey: ['pilot'] }); };

  const uploadClaim = async () => {
    if (!d?.milestone || !csvFile) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const fd = new FormData(); fd.append('file', csvFile); if (reason.trim()) fd.append('reason', reason.trim());
      const r = await api(`/api/v1/milestones/${d.milestone.id}/claims`, { form: fd, idempotency: true });
      setMsg(`Claim uploaded and assessed as version ${r.claim?.version ?? ''}. ${r.assessment?.result?.pass ? 'The reported outcome passes. It still needs independent validation.' : `The reported outcome does not pass yet${r.assessment?.result?.shortfall ? ` (shortfall ${r.assessment.result.shortfall})` : ''}.`}`);
      setCsvFile(null); setReason(''); await refresh();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const uploadMetric = async () => {
    if (!d?.milestone) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const fd = new FormData(); fd.append('observed', metric.observed); if (metric.sampleSize !== '') fd.append('sampleSize', metric.sampleSize); fd.append('note', metric.note); fd.append('reason', metric.reason);
      if (metric.file) fd.append('file', metric.file);
      const r = await api(`/api/v1/milestones/${d.milestone.id}/claims`, { form: fd, idempotency: true });
      setMsg(`Reviewed-metric claim version ${r.claim?.version ?? ''} submitted. ${r.assessment?.result?.pass ? 'The reported value meets the target.' : 'The reported value does not meet the target.'} Independent confirmation is still required.`);
      setMetric({ observed: '', sampleSize: '', note: '', reason: '', file: null }); await refresh();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const uploadRef = async () => {
    if (!refFile) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const fd = new FormData(); fd.append('file', refFile); fd.append('kind', refKind);
      const r = await api(`/api/v1/pilots/${pilotId}/references`, { form: fd, idempotency: true });
      setMsg(`${humanise(refKind)} uploaded as version ${r.reference?.version ?? r.version ?? ''}.`);
      setRefFile(null); await refresh();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  if (!d) return null;
  const isOfficer = roles.includes('OFFICER'); const isStartup = roles.includes('STARTUP_MEMBER'); const isReviewed = d.pilot.measureMode === 'REVIEWED_METRIC';
  const res = selected?.result; const milestone = d.milestone;
  const total = res?.total ?? 0; const matched = res?.matchedCount ?? 0; const required = res?.required ?? Math.ceil(((milestone?.target ?? d.pilot.targetPercent ?? 0) / 100) * total);
  const targetPct = res?.targetPercent ?? milestone?.targetPercent ?? d.pilot.targetPercent ?? 90;
  const shortfall = res?.shortfall ?? Math.max(0, required - matched);

  return (
    <div className="space-y-6">
      {msg && <Notice kind="good" live>{msg}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker text-teal">Evidence workspace</p>
          <p className="text-[13.5px] text-muted mt-1 max-w-2xl">
            Matching two files proves record consistency only. Any disputed underlying event requires human field verification.
          </p>
        </div>
        {(ws.milestones ?? []).length > 1 && (
          <Field label="Milestone" htmlFor="ev-ms">
            <Select id="ev-ms" value={milestoneId} onChange={(e) => setMilestoneId(e.target.value)}>
              {(ws.milestones ?? []).map((m: any) => <option key={m.id} value={m.id}>{m.key} · {m.title}</option>)}
            </Select>
          </Field>
        )}
      </div>

      {/* Hero Target Meter & Matrix — full width */}
      {milestone && (
        <Card className="p-5 md:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl text-ink">{milestone.key} · {milestone.title}</h2>
              <p className="text-[13.5px] text-muted mt-1">
                {formatINR(milestone.amountPaise)} · {isReviewed ? <>target {d.pilot.metric?.operator ?? milestone.comparator} {d.pilot.metric?.target ?? milestone.target} {d.pilot.metric?.unit ?? milestone.unit}</> : <>target {milestone.comparator} {targetPct}% of {total || '—'} fixed scheduled pickups</>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selected && <StatusBadge value={res?.pass ? 'PASS' : 'BELOW_TARGET'} tone={res?.pass ? 'status-good' : 'status-bad'} />}
              <StatusBadge value={milestone.status} />
            </div>
          </div>

          {!isReviewed && total > 0 && (
            <div className="space-y-4">
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 mb-2">
                  <p className="text-[15px] font-semibold text-ink tnum">
                    {matched} of {total} verified ·{' '}
                    <span className={res?.pass ? 'text-teal' : 'text-red-text'}>
                      {res?.pass ? 'Meets target' : `${shortfall} short of target`}
                    </span>
                  </p>
                  <p className="text-[12.5px] text-muted tnum">
                    Target marker fixed at <strong>{targetPct}%</strong> ({required} of {total} distinct IDs)
                  </p>
                </div>
                <div className="relative h-7 w-full rounded-md bg-paper border border-rule">
                  <motion.div
                    className={`h-full rounded-l-md ${res?.pass ? 'bg-teal' : 'bg-[#C0893D]'}`}
                    initial={false}
                    animate={{ width: `${Math.min(100, total ? (matched / total) * 100 : 0)}%` }}
                    transition={reduce ? { duration: 0 } : { duration: 0.35, ease: 'easeOut' }}
                  />
                  <div className="absolute top-[-4px] bottom-[-4px] w-[2px] bg-ink" style={{ left: `${targetPct}%` }} title={`Target line: ${targetPct}%`}>
                    <span className="sr-only">Target {targetPct}%</span>
                  </div>
                </div>
                <p className="text-[12px] text-muted mt-1.5">
                  Equality with the scheduled due time counts as on time. Repeated IDs are stripped before counting.
                </p>
              </div>

              <PickupDotMatrix total={total} matched={res?.matched ?? []} flags={res?.flags ?? []} addedIds={selected?.diff?.added ?? []} />
            </div>
          )}
        </Card>
      )}

      {/* Upload panels — full width, responsive grid so file input is NEVER crushed */}
      {d.permissions?.requiresReason && !d.permissions.windowOpen && isStartup && (
        <Notice kind="warn">The correction window closed on {fmtIST(d.pilot.correctionClosesAt)}. Contact the officer for a reasoned extension before uploading a new snapshot.</Notice>
      )}

      {isStartup && d.permissions?.canUpload && milestone && (
        <Card>
          <h2 className="font-semibold text-[16px]">{isReviewed ? 'Submit reviewed-metric claim' : d.permissions.requiresReason ? 'Upload corrected claim snapshot' : 'Upload first claim'}</h2>
          <p className="text-[13.5px] text-muted mt-1">
            {isReviewed ? 'Enter the observed value and supporting note. A person independently validates the submission.' : 'Upload a single-column CSV with header pickup_id. Duplicates are flagged as repeats and never counted twice.'}
          </p>
          {!isReviewed ? (
            <div className="mt-4 grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
              <Field label="Claim CSV (pickup_id)" htmlFor="ev-csv"><Input id="ev-csv" type="file" accept=".csv,text/csv" onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)} /></Field>
              <Field label={d.permissions.requiresReason ? 'Reason for correction (required)' : 'Note (optional)'} htmlFor="ev-reason"><Input id="ev-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain what changed in this snapshot" /></Field>
              <ActionButton busy={busy} disabled={!csvFile || (d.permissions.requiresReason && reason.trim().length < 3)} onClick={uploadClaim}>{d.permissions.requiresReason ? 'Upload corrected claim' : 'Upload & assess'}</ActionButton>
            </div>
          ) : (
            <div className="mt-4 grid sm:grid-cols-2 gap-3">
              <Field label="Observed value (required)" htmlFor="ev-obs"><Input id="ev-obs" type="number" step="any" value={metric.observed} onChange={(e) => setMetric((p) => ({ ...p, observed: e.target.value }))} /></Field>
              <Field label="Sample size (optional)" htmlFor="ev-ss"><Input id="ev-ss" type="number" min={0} step="any" value={metric.sampleSize} onChange={(e) => setMetric((p) => ({ ...p, sampleSize: e.target.value }))} /></Field>
              <Field label="Method note" htmlFor="ev-note"><Textarea id="ev-note" value={metric.note} onChange={(e) => setMetric((p) => ({ ...p, note: e.target.value }))} /></Field>
              <Field label={d.permissions.requiresReason ? 'Reason for correction (required)' : 'Reason (optional)'} htmlFor="ev-reason2"><Textarea id="ev-reason2" value={metric.reason} onChange={(e) => setMetric((p) => ({ ...p, reason: e.target.value }))} /></Field>
              <Field label="Supporting file (optional PDF/PNG/JPEG)" htmlFor="ev-support"><Input id="ev-support" type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setMetric((p) => ({ ...p, file: e.target.files?.[0] ?? null }))} /></Field>
              <div className="flex items-end"><ActionButton busy={busy} disabled={metric.observed === '' || (d.permissions.requiresReason && metric.reason.trim().length < 3)} onClick={uploadMetric}>Submit reviewed-metric claim</ActionButton></div>
            </div>
          )}
        </Card>
      )}

      {isOfficer && (
        <Card>
          <h2 className="font-semibold text-[16px]">Authorised source files (department custodian only)</h2>
          <p className="text-[13.5px] text-muted mt-1">Upload the fixed schedule (<span className="font-mono text-[12px]">pickup_id,due_at</span>) or a new version of the municipal completion log (<span className="font-mono text-[12px]">pickup_id,completed_at</span>).</p>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-[230px_1fr_auto] gap-3 items-end">
            <Field label="Reference type" htmlFor="ref-kind">
              <Select id="ref-kind" value={refKind} onChange={(e) => setRefKind(e.target.value as any)}>
                <option value="MUNICIPAL_LOG">Municipal log (versioned)</option>
                <option value="SCHEDULE">Schedule (fixed & locked)</option>
              </Select>
            </Field>
            <Field label="CSV file" htmlFor="ref-file">
              <Input id="ref-file" type="file" accept=".csv,text/csv" onChange={(e) => setRefFile(e.target.files?.[0] ?? null)} />
            </Field>
            <ActionButton variant="secondary" busy={busy} disabled={!refFile} onClick={uploadRef}>Upload reference</ActionButton>
          </div>
        </Card>
      )}

      {/* Assessment comparison & version switcher — FULL WIDTH */}
      <Card className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-[17px]">Claims, assessments & version comparison</h2>
            <p className="text-[13.5px] text-muted mt-0.5">
              {(d.claims ?? []).length} claim version{(d.claims ?? []).length === 1 ? '' : 's'} · {assessments.length} assessment{assessments.length === 1 ? '' : 's'}. Earlier records stay immutable.
            </p>
          </div>
          {assessments.length > 0 && !isReviewed && (
            <ActionButton
              variant="secondary"
              className="btn-sm"
              onClick={() => {
                const latest = d.claims?.[d.claims.length - 1];
                if (latest) api(`/api/v1/claims/${latest.id}/compare`, { body: {} }).then(() => refresh()).catch((er) => setErr(er));
              }}
            >
              <RefreshCw size={13} aria-hidden="true" /> Re-compare latest claim
            </ActionButton>
          )}
        </div>

        {(d.claims ?? []).length === 0 ? (
          <p className="text-sm text-muted">No claim has been uploaded for this milestone yet.</p>
        ) : (
          <div className="border border-rule rounded-lg overflow-x-auto">
            <table className="table-base min-w-[680px]">
              <thead><tr><th className="w-20">Version</th><th className="w-44">Uploaded</th><th className="w-20">Rows</th><th className="w-48">SHA-256 Digest</th><th>Reason</th></tr></thead>
              <tbody>{d.claims.map((c: any) => (
                <tr key={c.id}>
                  <td className="font-mono font-semibold text-teal">v{c.version}</td>
                  <td className="whitespace-nowrap">{fmtIST(c.uploadedAt)}</td>
                  <td className="tnum font-medium">{formatNumber(c.rowCount)}</td>
                  <td><CopyHash value={c.digest} /></td>
                  <td className="text-[13px] text-muted">{c.reason || 'Initial claim snapshot'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}

        {assessments.length > 0 && (
          <div className="pt-4 border-t border-rule space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-[280px] flex-1 max-w-md">
                <Field label="Inspect assessment version" htmlFor="ev-version">
                  <Select id="ev-version" value={selected?.id ?? ''} onChange={(e) => setSelectedAssessment(e.target.value)}>
                    {assessments.map((a: any) => (
                      <option key={a.id} value={a.id}>
                        Claim v{a.claimVersion ?? '—'} · {humanise(a.status)}{a.isCurrent ? ' (current)' : ''} · {fmtIST(a.createdAt, 'd MMM, HH:mm')}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              {selected && (
                <div className="flex flex-wrap gap-2">
                  <ActionButton variant="secondary" className="btn-sm" onClick={() => downloadFile(`/api/v1/assessments/${selected.id}/report?format=json`, `reason-report-${d.pilot.code}.json`).catch((e) => setErr(e))}><Download size={13} aria-hidden="true" />JSON</ActionButton>
                  <ActionButton variant="secondary" className="btn-sm" onClick={() => downloadFile(`/api/v1/assessments/${selected.id}/report?format=csv`, `reason-report-${d.pilot.code}.csv`).catch((e) => setErr(e))}><Download size={13} aria-hidden="true" />CSV</ActionButton>
                  <ActionButton variant="secondary" className="btn-sm" onClick={() => downloadFile(`/api/v1/assessments/${selected.id}/report?format=pdf`, `reason-report-${d.pilot.code}.pdf`).catch((e) => setErr(e))}><Download size={13} aria-hidden="true" />PDF</ActionButton>
                </div>
              )}
            </div>

            {selected && (
              <div className="space-y-4">
                <Notice kind={selected.result?.pass ? 'good' : 'warn'}>
                  <p className="font-semibold">
                    {selected.isCurrent ? 'Current assessment' : 'Earlier snapshot'} · {humanise(selected.status)} · {selected.result?.pass ? 'Passes target' : 'Below target'}
                  </p>
                  <p className="text-[12.5px] mt-0.5">
                    Claim v{selected.claimVersion ?? '—'} · assessed {fmtIST(selected.createdAt)}{selected.validatedAt ? ` · signed ${fmtIST(selected.validatedAt)}` : ''}
                  </p>
                </Notice>

                {isReviewed ? (
                  <KeyValue rows={[
                    { label: 'Observed', value: `${res?.observed ?? '—'} ${res?.unit ?? ''}` },
                    { label: 'Target', value: `${res?.operator ?? ''} ${res?.target ?? '—'} ${res?.unit ?? ''}` },
                    { label: 'Baseline', value: res?.baseline ?? '—' },
                    { label: 'Sample size', value: res?.sampleSize ?? '—' },
                    { label: 'Arithmetic', value: res?.arithmetic ?? '—' },
                    { label: 'Outcome', value: res?.pass ? 'Meets target (awaiting independent confirmation)' : 'Does not meet target' }
                  ]} />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {[
                      { l: 'Claim rows', v: formatNumber(res?.rows ?? 0), c: 'text-ink' },
                      { l: 'Verified on time', v: `${formatNumber(matched)}/${formatNumber(total)}`, c: res?.pass ? 'text-teal' : 'text-amber-text' },
                      { l: 'Duplicates', v: formatNumber(res?.duplicateCount ?? 0), c: (res?.duplicateCount ?? 0) > 0 ? 'text-red-text' : 'text-ink' },
                      { l: 'Other issues', v: formatNumber(res?.unmatchedCount ?? 0), c: 'text-ink' },
                      { l: 'Shortfall', v: res?.pass ? '0' : formatNumber(shortfall), c: res?.pass ? 'text-teal' : 'text-red-text' }
                    ].map((s) => (
                      <div key={s.l} className="rounded-lg border border-rule bg-paper/50 p-3">
                        <p className="kicker">{s.l}</p>
                        <p className={`text-xl font-semibold tnum mt-1 ${s.c}`}>{s.v}</p>
                      </div>
                    ))}
                  </div>
                )}

                {(selected.diff || prev) && (
                  <div className="rounded-lg border border-green-border bg-green-bg/40 p-4 text-sm">
                    <p className="kicker text-teal mb-1">Diff vs previous version{prev ? ` (claim v${prev.claimVersion ?? '—'})` : ''}</p>
                    {selected.diff ? (
                      <div className="flex flex-wrap gap-6 mt-1">
                        <p><span className="font-semibold text-teal">Added ({selected.diff.added?.length ?? 0}):</span> <span className="font-mono text-[12.5px]">{(selected.diff.added ?? []).join(', ') || 'none'}</span></p>
                        <p><span className="font-semibold text-red-text">Removed ({selected.diff.removed?.length ?? 0}):</span> <span className="font-mono text-[12.5px]">{(selected.diff.removed ?? []).join(', ') || 'none'}</span></p>
                      </div>
                    ) : <p className="text-muted text-[13px]">Select a later version to view ID changes.</p>}
                  </div>
                )}

                {!isReviewed && (
                  <div>
                    <p className="kicker mb-2">Exception flags ({res?.flags?.length ?? 0})</p>
                    <EvidenceFlags flags={res?.flags ?? []} />
                  </div>
                )}

                {!isReviewed && selected.anomalyReport && (
                  <AnomalySignalCard report={selected.anomalyReport} />
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Reference versions + Validations + Rules — balanced bottom grid */}
      <Card>
        <h2 className="font-semibold text-[16px] mb-3">Custodian reference versions</h2>
        {(d.references ?? []).length === 0 ? (
          <p className="text-sm text-muted">No reference files uploaded yet.</p>
        ) : (
          <div className="border border-rule rounded-lg overflow-x-auto">
            <table className="table-base min-w-[640px]">
              <thead><tr><th>Type</th><th>Version</th><th>Rows</th><th>Uploaded</th><th>SHA-256 Digest</th><th>Lock state</th></tr></thead>
              <tbody>{(d.references ?? []).map((r: any) => (
                <tr key={r.id}>
                  <td className="font-medium">{humanise(r.kind)}</td>
                  <td className="font-mono text-teal font-semibold">v{r.version}</td>
                  <td className="tnum">{formatNumber(r.rowCount)}</td>
                  <td className="whitespace-nowrap">{fmtIST(r.uploadedAt)}</td>
                  <td><CopyHash value={r.digest} /></td>
                  <td><span className={r.locked ? 'status-good' : 'status-neutral'}>{r.locked ? 'Locked' : 'Versioned'}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid md:grid-cols-2 gap-5">
        <Card>
          <h2 className="font-semibold text-[15.5px]">Independent validation record</h2>
          {(d.validations ?? []).length === 0 ? (
            <p className="text-sm text-muted mt-2">No independent validation decision recorded yet.</p>
          ) : (
            <ul className="mt-3 space-y-3 text-sm">{(d.validations ?? []).map((v: any) => (
              <li key={v.id} className="border-l-2 border-teal pl-3">
                <div className="flex flex-wrap items-center gap-2"><StatusBadge value={v.decision} /><span className="text-[12px] text-muted">{fmtIST(v.signedAt)} · evidence v{v.evidenceVersion}</span></div>
                <p className="text-[13.5px] mt-1">{v.reason}</p>
                {v.fieldCheckNotes && <p className="text-[12px] text-muted mt-0.5">Field-check notes: {v.fieldCheckNotes}</p>}
              </li>
            ))}</ul>
          )}
        </Card>
        <Card>
          <h2 className="font-semibold text-[15.5px]">Rules of evidence</h2>
          <ul className="text-[13px] text-muted mt-2.5 space-y-1.5 list-disc pl-4 leading-relaxed">
            <li>Only pickup IDs count from {isStartup ? 'your' : 'the startup’s'} claim; schedules and city logs remain custodian-controlled.</li>
            <li>Repeat IDs are flagged, counted at most once, and never inflate totals.</li>
            <li>Late, missing-log and unknown IDs are reported separately in row order.</li>
            <li>Independent sign-off is mandatory; neither the startup nor the officer can sign off outcomes.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
export { TECH_SHORT };

// ----------------------------- Obligations -----------------------------
const OBL_CATS = ['AUTHORISATION', 'CREDENTIALS', 'MISSING_LOG', 'CERTIFICATE', 'WARD_PERMISSION', 'OTHER'];
const OBL_IMPACTS = ['DELIVERY', 'PAYMENT', 'EXPANSION'];

export function PilotObligationsTab() {
  const { pilotId, ws, refetchWs, roles } = usePilot();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['pilot', pilotId, 'obligations'], queryFn: () => api(`/api/v1/pilots/${pilotId}/obligations`) });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const [nf, setNf] = useState({ title: '', detail: '', category: 'OTHER', impact: 'DELIVERY', owner: 'department', responsiblePerson: '', startDay: '', endDay: '', dueAt: '' });
  const [drafts, setDrafts] = useState<Record<string, { status: string; resolution: string; evidenceRef: string; dispute: string }>>({});
  const refresh = async () => { await q.refetch(); await refetchWs(); qc.invalidateQueries({ queryKey: ['pilot'] }); };
  const d = q.data;
  const isOfficer = roles.includes('OFFICER');
  const draftOf = (o: any) => drafts[o.id] ?? { status: o.status, resolution: o.resolution ?? '', evidenceRef: o.evidenceRef ?? '', dispute: o.dispute ?? '' };
  if (q.isLoading) return <LoadingBlock rows={4} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  if (!d) return null;
  return (
    <div>
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid sm:grid-cols-3 gap-3 mb-5">
        <Card><p className="kicker">Trial days</p><p className="font-serif text-2xl tnum mt-1">{d.blocked.trialDays}</p></Card>
        <Card><p className="kicker">Blocked days</p><p className="font-serif text-2xl tnum mt-1">{d.blocked.blockedDays}</p><p className="text-[12px] text-muted">Distinct days blocked by open obligations</p></Card>
        <Card><p className="kicker">Available days</p><p className="font-serif text-2xl tnum mt-1">{d.blocked.availableDays}</p><p className="text-[12px] text-muted">Human decides any extension or responsibility dispute</p></Card>
      </div>
      <Notice kind="info">{d.blocked.explanation} These counts are a ledger, not a score; Day 0 is the trial start date.</Notice>
      <BlockedDaysTimeline trialDays={d.blocked.trialDays} ledger={d.ledger ?? []} merged={d.blocked.merged ?? []} />
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start mt-5">
        <div className="space-y-4 min-w-0">
          <Card>
            <h2 className="font-semibold">Obligation ledger</h2>
            <p className="text-sm text-muted mt-1">Parties: department {d.parties.department} and startup {d.parties.startup}. Each task names one responsible organisation. A blocked interval counts distinct days; overlaps count once.</p>
            {(d.ledger ?? []).length === 0 ? <p className="text-sm text-muted mt-2">No obligations recorded for this pilot.</p> : (
              <ul className="mt-3 space-y-3">{d.ledger.map((o: any) => { const dr = draftOf(o); return (
                <li key={o.id} className="border border-rule rounded p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><p className="font-medium text-sm">{o.title}</p><p className="text-[13px] text-muted mt-0.5">{humanise(o.category)} · affects {humanise(o.impact)} · owner {o.ownerOrganisation}{o.responsiblePerson ? ` · ${o.responsiblePerson}` : ''}</p>{o.detail && <p className="text-[13px] mt-1">{o.detail}</p>}{o.startDay !== null && o.startDay !== undefined && <p className="text-[12px] text-muted mt-1">Blocked interval: day {o.startDay} to day {o.endDay}</p>}{o.dueAt && <p className="text-[12px] text-muted mt-1">Due {fmtIST(o.dueAt)}</p>}{o.resolution && <p className="text-[13px] text-teal mt-1">Resolution: {o.resolution}</p>}{o.dispute && <p className="text-[13px] text-red-text mt-1">Dispute: {o.dispute}</p>}{o.evidenceRef && <p className="text-[12px] text-muted mt-1">Evidence: {o.evidenceRef}</p>}</div>
                    <StatusBadge value={o.status} />
                  </div>
                  {o.canEdit && (
                    <div className="mt-3 grid sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">
                      <Field label="Status" htmlFor={`ob-st-${o.id}`}><Select id={`ob-st-${o.id}`} value={dr.status} onChange={(e) => setDrafts((p) => ({ ...p, [o.id]: { ...dr, status: e.target.value } }))}>{['OPEN', 'IN_PROGRESS', 'RESOLVED', 'DISPUTED'].map((x) => <option key={x} value={x}>{humanise(x)}</option>)}</Select></Field>
                      <Field label="Resolution / update" htmlFor={`ob-res-${o.id}`}><Input id={`ob-res-${o.id}`} value={dr.resolution} onChange={(e) => setDrafts((p) => ({ ...p, [o.id]: { ...dr, resolution: e.target.value } }))} /></Field>
                      <Field label="Evidence reference" htmlFor={`ob-ev-${o.id}`}><Input id={`ob-ev-${o.id}`} value={dr.evidenceRef} onChange={(e) => setDrafts((p) => ({ ...p, [o.id]: { ...dr, evidenceRef: e.target.value } }))} /></Field>
                      {dr.status === 'DISPUTED' && <Field label="Dispute reason" htmlFor={`ob-disp-${o.id}`}><Input id={`ob-disp-${o.id}`} value={dr.dispute} onChange={(e) => setDrafts((p) => ({ ...p, [o.id]: { ...dr, dispute: e.target.value } }))} /></Field>}
                      <ActionButton variant="secondary" className="btn-sm" busy={busy} onClick={async () => { setBusy(true); setErr(null); setMsg(null); try { await api(`/api/v1/obligations/${o.id}`, { method: 'PATCH', body: { status: dr.status, resolution: dr.resolution, evidenceRef: dr.evidenceRef, dispute: dr.dispute || undefined } }); setMsg(`Task updated: ${o.title}.`); await refresh(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Save task</ActionButton>
                    </div>
                  )}
                  {!o.canEdit && <p className="text-[12px] text-muted mt-2">{o.category === 'WARD_PERMISSION' && roles.includes('STARTUP_MEMBER') ? 'Department permission tasks can be updated only by the department.' : 'Only the responsible party or the department officer can update this task.'}</p>}
                </li>
              ); })}</ul>
            )}
          </Card>
        </div>
        <aside className="space-y-4">
          {isOfficer && (
            <Card>
              <h2 className="font-semibold">Add an obligation</h2>
              <Field label="Title" htmlFor="ob-title"><Input id="ob-title" value={nf.title} onChange={(e) => setNf((p) => ({ ...p, title: e.target.value }))} /></Field>
              <Field label="Detail" htmlFor="ob-detail"><Textarea id="ob-detail" value={nf.detail} onChange={(e) => setNf((p) => ({ ...p, detail: e.target.value }))} /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Category" htmlFor="ob-cat"><Select id="ob-cat" value={nf.category} onChange={(e) => setNf((p) => ({ ...p, category: e.target.value }))}>{OBL_CATS.map((x) => <option key={x} value={x}>{humanise(x)}</option>)}</Select></Field>
                <Field label="Impact" htmlFor="ob-imp"><Select id="ob-imp" value={nf.impact} onChange={(e) => setNf((p) => ({ ...p, impact: e.target.value }))}>{OBL_IMPACTS.map((x) => <option key={x} value={x}>{humanise(x)}</option>)}</Select></Field>
              </div>
              <Field label="Responsible party" htmlFor="ob-owner"><Select id="ob-owner" value={nf.owner} onChange={(e) => setNf((p) => ({ ...p, owner: e.target.value }))}><option value="department">{ws.pilot.departmentName} (department)</option><option value="startup">{ws.pilot.startupName} (startup)</option></Select></Field>
              <Field label="Responsible person" htmlFor="ob-person"><Input id="ob-person" value={nf.responsiblePerson} onChange={(e) => setNf((p) => ({ ...p, responsiblePerson: e.target.value }))} /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Blocked from day" htmlFor="ob-sd"><Input id="ob-sd" type="number" min={0} value={nf.startDay} onChange={(e) => setNf((p) => ({ ...p, startDay: e.target.value }))} /></Field>
                <Field label="To day" htmlFor="ob-ed"><Input id="ob-ed" type="number" min={0} value={nf.endDay} onChange={(e) => setNf((p) => ({ ...p, endDay: e.target.value }))} /></Field>
              </div>
              <Field label="Due date (optional)" htmlFor="ob-due"><Input id="ob-due" type="datetime-local" value={nf.dueAt} onChange={(e) => setNf((p) => ({ ...p, dueAt: e.target.value }))} /></Field>
              <ActionButton className="mt-2 w-full" busy={busy} disabled={nf.title.trim().length < 3} onClick={async () => {
                setBusy(true); setErr(null); setMsg(null);
                try {
                  await api(`/api/v1/pilots/${pilotId}/obligations`, { body: {
                    title: nf.title.trim(), detail: nf.detail.trim(), category: nf.category, impact: nf.impact,
                    ownerOrgId: nf.owner === 'startup' ? ws.pilot.startupOrgId : ws.pilot.departmentOrgId,
                    responsiblePerson: nf.responsiblePerson.trim(), dueAt: nf.dueAt ? new Date(nf.dueAt).toISOString() : undefined,
                    startDay: nf.startDay === '' ? null : Number(nf.startDay), endDay: nf.endDay === '' ? null : Number(nf.endDay)
                  } });
                  setMsg('Obligation added to the ledger.'); setNf({ title: '', detail: '', category: 'OTHER', impact: 'DELIVERY', owner: 'department', responsiblePerson: '', startDay: '', endDay: '', dueAt: '' }); await refresh();
                } catch (e) { setErr(e); } finally { setBusy(false); }
              }}>Add to ledger</ActionButton>
              <p className="hint">Provide both blocked day numbers or neither. Day 1 is the trial start. Blocked days count distinct days; overlapping intervals count once.</p>
            </Card>
          )}
          <Card><h2 className="font-semibold text-sm">What blocked days mean</h2><p className="text-[13px] text-muted mt-1">A blocked obligation owned by either party pauses delivery on that interval. The ledger never changes a milestone result by itself. If a party disputes responsibility, the status becomes Disputed and a person decides.</p></Card>
        </aside>
      </div>
    </div>
  );
}

// ----------------------------- Validation -----------------------------
export function PilotValidationTab() {
  const { ws, pilotId, refetchWs, roles } = usePilot();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const isOfficer = roles.includes('OFFICER');
  const reviewersQ = useQuery<any>({ queryKey: ['gov', 'reviewers'], queryFn: () => api('/api/v1/gov/reviewers'), enabled: isOfficer });
  const [validatorId, setValidatorId] = useState('');
  const validatorsAvailable = (reviewersQ.data?.reviewers ?? []).filter((r: any) => r.role === 'VALIDATOR' && !(ws.validators ?? []).some((v: any) => v.reviewerUserId === r.userId && v.status !== 'RECUSED'));
  const names = new Map((reviewersQ.data?.reviewers ?? []).map((r: any) => [r.userId, r.name]));
  return (
    <div>
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="font-semibold">Independent validation</h2>
            <p className="text-sm text-muted mt-1">Validation confirms that evidence is complete, consistent and genuinely able to support the milestone result. The assigned validator must be independent of the startup, the department officers and other pilot roles. The server enforces this on every decision.</p>
            {(ws.validators ?? []).length === 0 ? <Notice kind="warn">No independent validator is assigned yet. The department officer must assign one before sign-off is possible.</Notice> : (
              <ul className="mt-3 space-y-2">{(ws.validators ?? []).map((v: any) => (
                <li key={v.id} className="border border-rule rounded p-3 flex flex-wrap items-center justify-between gap-2 text-sm"><div><p className="font-medium">{String(names.get(v.reviewerUserId) ?? 'Assigned validator')} <span className="text-[12px] text-muted font-normal">({v.reviewerUserId})</span></p><p className="text-[13px] text-muted mt-0.5">{humanise(v.status)} · {v.hasConflict ? 'Conflict declared — recused' : v.conflictDeclared ? 'No-conflict declaration recorded' : 'Conflict declaration not yet made'}</p></div><StatusBadge value={v.status} /></li>
              ))}</ul>
            )}
            {roles.includes('VALIDATOR') && <Link to="/validator" className="btn-primary btn-sm mt-3">Open your validation queue</Link>}
          </Card>
          <Card>
            <h2 className="font-semibold">Milestone sign-off status</h2>
            <div className="mt-2 overflow-x-auto"><table className="table-base min-w-[560px]"><thead><tr><th>Milestone</th><th>Current assessment</th><th>Outcome</th><th>Independent sign-off</th></tr></thead><tbody>{(ws.milestones ?? []).map((m: any) => (
              <tr key={m.id}><td><p className="font-medium">{m.key} · {m.title}</p><p className="text-[12px] text-muted">Claim v{m.latestClaimVersion ?? '—'}</p></td><td>{m.assessment ? <StatusBadge value={m.assessment.status} /> : <span className="status-neutral">No assessment</span>}</td><td>{m.assessment ? <span className={m.assessment.pass ? 'status-good' : 'status-bad'}>{m.assessment.pass ? 'Pass' : 'Below target'}</span> : '—'}</td><td>{m.signedOff ? <><span className="status-good">Signed</span><p className="text-[12px] text-muted mt-0.5">{fmtIST(m.signoff.signedAt)} · evidence v{m.signoff.evidenceVersion}</p></> : <span className="status-neutral">Not signed</span>}</td></tr>
            ))}</tbody></table></div>
            <p className="text-[12px] text-muted mt-2">Only a current assessment in Ready for review status with a passing result can be signed. Signed results lock and cannot be overwritten; later corrections supersede them with a new version on record.</p>
          </Card>
        </div>
        <aside className="space-y-4">
          {isOfficer && (
            <Card>
              <h2 className="font-semibold">Assign an independent validator</h2>
              {reviewersQ.isLoading ? <LoadingBlock rows={2} /> : validatorsAvailable.length === 0 ? <p className="text-sm text-muted mt-1">No other active validator is available in this department. Recused validators cannot be reassigned to the same pilot.</p> : (
                <>
                  <Field label="Validator" htmlFor="pv-val"><Select id="pv-val" value={validatorId} onChange={(e) => setValidatorId(e.target.value)}><option value="">Select a validator…</option>{validatorsAvailable.map((r: any) => <option key={r.userId} value={r.userId}>{r.name} · {r.email}</option>)}</Select></Field>
                  <ActionButton className="mt-2 w-full" busy={busy} disabled={!validatorId} onClick={async () => {
                    setBusy(true); setErr(null); setMsg(null);
                    try { await api(`/api/v1/pilots/${pilotId}/validators`, { body: { validatorUserId: validatorId } }); setMsg('Validator assigned. They must declare any conflict before opening materials.'); setValidatorId(''); await refetchWs(); qc.invalidateQueries({ queryKey: ['pilot'] }); qc.invalidateQueries({ queryKey: ['gov'] }); }
                    catch (e) { setErr(e); } finally { setBusy(false); }
                  }}>Assign validator</ActionButton>
                </>
              )}
              <p className="hint">A validator who declares a conflict is recused automatically. Assign a different validator to replace them.</p>
            </Card>
          )}
          <Card><h2 className="font-semibold text-sm">Separation of roles</h2><ul className="text-[13px] text-muted mt-2 space-y-1.5 list-disc pl-4"><li>The validator cannot belong to the startup or be an officer, expert or finance member of the department.</li><li>Sign-off needs a recorded no-conflict declaration and confirmation of identity and evidence version.</li><li>Return or dispute pauses finance and asks for correction or a human field check.</li></ul></Card>
        </aside>
      </div>
    </div>
  );
}

// ----------------------------- Finance tab -----------------------------
export function PilotFinanceTab() {
  const { ws, pilotId, roles, refetchWs } = usePilot();
  const qc = useQueryClient();
  const [milestoneId, setMilestoneId] = useState(ws.focusMilestoneId ?? ws.milestones?.[0]?.id ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [docReason, setDocReason] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (!milestoneId && ws.milestones?.[0]?.id) setMilestoneId(ws.milestones[0].id); }, [ws.milestones]);
  const isStartup = roles.includes('STARTUP_MEMBER'); const isOfficer = roles.includes('OFFICER'); const isFinance = roles.includes('FINANCE');
  const ms = (ws.milestones ?? []).find((m: any) => m.id === milestoneId) ?? ws.milestones?.[0];
  const refresh = async () => { await refetchWs(); qc.invalidateQueries({ queryKey: ['pilot'] }); };
  return (
    <div>
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <Notice kind="info">Certificates and payment records here are prototype records. An accepted certificate is not a government-issued document, approval for processing is not a payment, and settlement records are simulated.</Notice>
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start mt-4">
        <div className="space-y-5 min-w-0">
          {(ws.milestones ?? []).length > 1 && <Field label="Milestone" htmlFor="pf-ms"><Select id="pf-ms" value={milestoneId} onChange={(e) => { setMilestoneId(e.target.value); setFile(null); }}>{(ws.milestones ?? []).map((m: any) => <option key={m.id} value={m.id}>{m.key} · {m.title}</option>)}</Select></Field>}
          {ws.milestones?.length === 0 && <Card><p className="text-sm text-muted">No milestones are defined for this pilot yet.</p></Card>}
          {(ws.milestones ?? []).map((m: any) => (
            <Card key={m.id} className={m.id === milestoneId ? 'ring-1 ring-teal/30' : ''}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><h2 className="font-semibold">{m.key} · {m.title}</h2><p className="text-[13px] text-muted mt-1">{formatINR(m.amountPaise)} · milestone status <StatusBadge value={m.status} /></p></div>
                <div className="flex flex-wrap gap-2">{m.financeReview && <Link to={`/finance/reviews/${m.financeReview.id}`} className="btn-secondary btn-sm">Open finance review</Link>}</div>
              </div>
              <div className="mt-3 grid sm:grid-cols-3 gap-3 text-sm">
                <div className="border border-rule rounded p-3"><p className="kicker">Independent sign-off</p>{m.signedOff ? <><p className="mt-1 status-good inline-block">Signed</p><p className="text-[12px] text-muted mt-1">{fmtIST(m.signoff.signedAt)} · evidence v{m.signoff.evidenceVersion}</p></> : <p className="text-muted mt-1">Not signed yet</p>}</div>
                <div className="border border-rule rounded p-3"><p className="kicker">Milestone certificate</p>{m.certificate ? <><p className="mt-1">v{m.certificate.version} <StatusBadge value={m.certificate.status} /></p><p className="text-[12px] text-muted mt-1">Uploaded {fmtIST(m.certificate.uploadedAt)}</p></> : <p className="text-muted mt-1">Not uploaded</p>}</div>
                <div className="border border-rule rounded p-3"><p className="kicker">Finance review</p>{m.financeReview ? <><StatusBadge value={m.financeReview.status} />{m.financeReview.settlement && <p className="text-[12px] text-teal mt-1">Simulated settlement: <span className="font-mono">{m.financeReview.settlement.reference}</span></p>}</> : <p className="text-muted mt-1">Not queued</p>}</div>
              </div>
              {isOfficer && m.certificate && m.certificate.status !== 'ACCEPTED' && (
                <div className="mt-3 border-t border-rule pt-3">
                  <p className="text-sm font-medium">Decide the milestone certificate (v{m.certificate.version}, status {humanise(m.certificate.status)})</p>
                  <Field label="Return reason (required only to return)" htmlFor={`doc-reason-${m.id}`}><Input id={`doc-reason-${m.id}`} value={docReason} onChange={(e) => setDocReason(e.target.value)} /></Field>
                  <div className="flex flex-wrap gap-2 mt-2">
                    <ActionButton busy={busy} onClick={async () => { setBusy(true); setErr(null); setMsg(null); try { await api(`/api/v1/pilots/${pilotId}/documents/${m.certificate.id}/decision`, { body: { accept: true, reason: docReason.trim() || 'Certificate accepted for prototype workflow' }, idempotency: true }); setMsg('Certificate accepted. A signed passing result now queues a finance review.'); setDocReason(''); await refresh(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Accept certificate</ActionButton>
                    <ActionButton variant="secondary" busy={busy} disabled={docReason.trim().length < 5} onClick={async () => { setBusy(true); setErr(null); setMsg(null); try { await api(`/api/v1/pilots/${pilotId}/documents/${m.certificate.id}/decision`, { body: { accept: false, reason: docReason.trim() }, idempotency: true }); setMsg('Certificate returned. The startup must upload a corrected version.'); setDocReason(''); await refresh(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Return certificate</ActionButton>
                  </div>
                  <p className="hint">Accepting the certificate does not approve payment. Finance reviews separately and approval is still not a payment.</p>
                </div>
              )}
            </Card>
          ))}
        </div>
        <aside className="space-y-4">
          {isStartup && ms && (
            <Card>
              <h2 className="font-semibold">Upload milestone certificate</h2>
              <p className="text-sm text-muted mt-1">Upload the milestone completion certificate for {ms.key} · {ms.title}. A PDF, PNG or JPEG signed by the responsible department person. The prototype stores a versioned record; it does not verify a government-issued certificate.</p>
              <Field label="Certificate file" htmlFor="pf-file"><Input id="pf-file" type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
              <ActionButton className="mt-2 w-full" busy={busy} disabled={!file} onClick={async () => {
                if (!file || !ms) return;
                setBusy(true); setErr(null); setMsg(null);
                try { const fd = new FormData(); fd.append('file', file); const r = await api(`/api/v1/milestones/${ms.id}/documents`, { form: fd, idempotency: true }); setMsg(`Certificate uploaded as version ${r.document?.version ?? r.version ?? ''}. An authorised officer must accept or return it.`); setFile(null); await refresh(); }
                catch (e) { setErr(e); } finally { setBusy(false); }
              }}>Upload certificate</ActionButton>
              <p className="hint">A corrected certificate creates a new version. Earlier versions stay on record. A finance review queues only when the current certificate is accepted and the current assessment is signed.</p>
            </Card>
          )}
          {isFinance && <Card><h2 className="font-semibold text-sm">Finance workspace</h2><p className="text-[13px] text-muted mt-1">Open the finance queue to review amounts, validation and certificates, then approve for processing, hold, return or record a simulated settlement.</p><Link to="/finance" className="btn-primary btn-sm mt-2">Open finance queue</Link></Card>}
          {isOfficer && <Card><h2 className="font-semibold text-sm">Officer notes</h2><ul className="text-[13px] text-muted mt-2 space-y-1.5 list-disc pl-4"><li>Accepting a certificate is a human decision recorded in the audit trail.</li><li>Finance review queues only after sign-off and acceptance.</li><li>You can open the finance review to see status but only finance members decide payment actions.</li></ul></Card>}
          <Card><h2 className="font-semibold text-sm">Payment is not automatic</h2><p className="text-[13px] text-muted mt-1">This flow from milestone result to signed evidence to accepted certificate to finance review is shown step by step. No bank integration exists and no money moves.</p></Card>
        </aside>
      </div>
    </div>
  );
}

// ----------------------------- Expansion -----------------------------
export function PilotExpansionTab() {
  const { pilotId, roles, refetchWs } = usePilot();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['pilot', pilotId, 'expansion'], queryFn: () => api(`/api/v1/pilots/${pilotId}/expansion`) });
  const [decision, setDecision] = useState<'STOP' | 'EXTEND_TRIAL' | 'RECOMMEND_WIDER_PROCUREMENT'>('STOP');
  const [form, setForm] = useState({ reason: '', cost: '', risk: '', capacity: '', remainingApprovals: '', extendDays: '30' });
  const [siteRefs, setSiteRefs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const isOfficer = roles.includes('OFFICER');
  const refresh = async () => { await q.refetch(); await refetchWs(); qc.invalidateQueries({ queryKey: ['pilot'] }); };
  if (q.isLoading) return <LoadingBlock rows={4} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  if (!d) return null;
  const sites = (d.clearances?.sites ?? []).map((s: any) => ({ ...s, key: s.siteKey }));
  const summary = sites.map((s: any) => ({ key: s.siteKey, cleared: Boolean(s.cleared) }));
  return (
    <div>
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <Notice kind="info">{d.note} Readiness label: <span className="font-medium">{d.label}</span>. Stopping or extending a trial is allowed even after a failed trial.</Notice>
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start mt-4">
        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="font-semibold">Trial outcomes and site permissions</h2>
            <div className="grid md:grid-cols-2 gap-4 mt-3">
              <div>
                <p className="kicker mb-1">Milestone outcomes</p>
                {(d.outcomeRows ?? []).length === 0 ? <p className="text-sm text-muted">No milestones.</p> : <ul className="space-y-1.5 text-sm">{d.outcomeRows.map((o: any) => <li key={o.milestoneId} className="flex flex-wrap items-center gap-2">{o.key} · {o.title} {o.signed ? <span className="status-good">Signed</span> : <span className="status-neutral">Not signed</span>} {o.pass === false && <span className="status-bad">Below target</span>}</li>)}</ul>}
              </div>
              <div>
                <p className="kicker mb-1">Five-ward permission grid</p>
                <WardGrid sites={summary} />
              </div>
            </div>
            <p className="text-[13px] text-muted mt-3">Site permissions affect expansion only. They never block review of an already earned milestone or release of an approved payment.</p>
            <ul className="mt-3 space-y-2">{sites.map((s: any) => (
              <li key={s.siteKey} className="border border-rule rounded p-3 text-sm flex flex-wrap items-end justify-between gap-2">
                <div><p className="font-medium">Ward {s.siteKey} · {s.label}</p><p className="text-[12px] text-muted mt-0.5">{s.cleared ? `Permission recorded${s.evidenceRef ? `: ${s.evidenceRef}` : ''}` : 'Permission not recorded yet'}</p></div>
                {isOfficer && (
                  s.cleared ? <ActionButton variant="ghost" className="btn-sm" busy={busy} onClick={async () => { setBusy(true); setErr(null); setMsg(null); try { await api(`/api/v1/pilots/${pilotId}/clearances`, { body: { siteKey: s.siteKey, cleared: false } }); setMsg(`Ward ${s.siteKey} marked not cleared.`); await refresh(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Remove clearance</ActionButton>
                    : <div className="flex items-end gap-2"><Input aria-label={`Permission evidence reference for Ward ${s.siteKey}`} placeholder="Evidence reference, e.g. WARD-A/2027" value={siteRefs[s.siteKey] ?? ''} onChange={(e) => setSiteRefs((p) => ({ ...p, [s.siteKey]: e.target.value }))} className="w-52" /><ActionButton variant="secondary" className="btn-sm" busy={busy} disabled={(siteRefs[s.siteKey] ?? '').trim().length < 2} onClick={async () => { setBusy(true); setErr(null); setMsg(null); try { await api(`/api/v1/pilots/${pilotId}/clearances`, { body: { siteKey: s.siteKey, cleared: true, evidenceRef: siteRefs[s.siteKey]!.trim() } }); setMsg(`Ward ${s.siteKey} clearance recorded.`); await refresh(); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Record clearance</ActionButton></div>
                )}
              </li>
            ))}</ul>
            {sites.length === 0 && <p className="text-sm text-muted mt-2">No sites are recorded for this pilot.</p>}
            {d.remainingApprovals?.length > 0 && <Notice kind="warn">Remaining approvals: {d.remainingApprovals.join('; ')}.</Notice>}
          </Card>
          <Card>
            <h2 className="font-semibold">Expansion decision record</h2>
            {(d.decisions ?? []).length === 0 ? <p className="text-sm text-muted mt-2">No decision has been recorded yet. Not all milestones are signed or not all site permissions are cleared.</p> : (
              <ul className="mt-2 space-y-3">{(d.decisions ?? []).map((x: any) => (
                <li key={x.id} className="border-l-2 border-rule pl-3 text-sm"><StatusBadge value={x.decision} /> <span className="text-[12px] text-muted">{fmtIST(x.decidedAt)}</span><p className="mt-1">{x.reason}</p>{(x.cost || x.risk || x.capacity || x.remainingApprovals) && <p className="text-[12px] text-muted mt-1">{[x.cost && `Cost: ${x.cost}`, x.risk && `Risk: ${x.risk}`, x.capacity && `Capacity: ${x.capacity}`, x.remainingApprovals && `Remaining approvals: ${x.remainingApprovals}`].filter(Boolean).join(' · ')}</p>}{x.agreementVersionId && <p className="text-[12px] text-muted mt-1">Created a new agreement version that needs acknowledgements and reviews.</p>}</li>
              ))}</ul>
            )}
          </Card>
        </div>
        <aside className="space-y-4">
          {isOfficer && (
            <Card>
              <h2 className="font-semibold">Record a reasoned decision</h2>
              <Field label="Decision" htmlFor="ex-dec"><Select id="ex-dec" value={decision} onChange={(e) => setDecision(e.target.value as any)}><option value="STOP">Stop the trial</option><option value="EXTEND_TRIAL">Extend the trial</option><option value="RECOMMEND_WIDER_PROCUREMENT">Recommend wider procurement (not an award)</option></Select></Field>
              {decision === 'EXTEND_TRIAL' && <Field label="Extension days (1–180)" htmlFor="ex-days"><Input id="ex-days" type="number" min={1} max={180} value={form.extendDays} onChange={(e) => setForm((p) => ({ ...p, extendDays: e.target.value }))} /></Field>}
              <Field label="Written reason (at least 10 characters)" htmlFor="ex-reason"><Textarea id="ex-reason" value={form.reason} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} /></Field>
              <Field label="Cost consideration" htmlFor="ex-cost"><Textarea id="ex-cost" value={form.cost} onChange={(e) => setForm((p) => ({ ...p, cost: e.target.value }))} /></Field>
              <Field label="Risk consideration" htmlFor="ex-risk"><Textarea id="ex-risk" value={form.risk} onChange={(e) => setForm((p) => ({ ...p, risk: e.target.value }))} /></Field>
              <Field label="Capacity consideration" htmlFor="ex-cap"><Textarea id="ex-cap" value={form.capacity} onChange={(e) => setForm((p) => ({ ...p, capacity: e.target.value }))} /></Field>
              <Field label="Remaining approvals (optional)" htmlFor="ex-rem"><Textarea id="ex-rem" value={form.remainingApprovals} onChange={(e) => setForm((p) => ({ ...p, remainingApprovals: e.target.value }))} /></Field>
              {decision === 'RECOMMEND_WIDER_PROCUREMENT' && !d.expansionReadyForReview && <Notice kind="warn">Wider procurement cannot be recommended yet: {d.label}. All milestones must be signed and all site permissions recorded.</Notice>}
              <ActionButton className="mt-2 w-full" busy={busy} disabled={form.reason.trim().length < 10} onClick={async () => {
                setBusy(true); setErr(null); setMsg(null);
                try {
                  const body: any = { decision, reason: form.reason.trim(), cost: form.cost.trim() || undefined, risk: form.risk.trim() || undefined, capacity: form.capacity.trim() || undefined, remainingApprovals: form.remainingApprovals.trim() || undefined };
                  if (decision === 'EXTEND_TRIAL') body.extendDays = Number(form.extendDays);
                  const r = await api(`/api/v1/pilots/${pilotId}/expansion`, { body, idempotency: true });
                  setMsg(decision === 'EXTEND_TRIAL' ? 'Extension recorded. A new agreement version needs acknowledgements, reviews and activation. This is not a payment.' : decision === 'STOP' ? 'Decision to stop recorded. This is not a payment or refund record.' : 'Recommendation for wider procurement recorded. It is not an award, contract or payment; a separate lawful procurement process applies.');
                  setForm({ reason: '', cost: '', risk: '', capacity: '', remainingApprovals: '', extendDays: form.extendDays }); await refresh();
                  void r;
                } catch (e) { setErr(e); } finally { setBusy(false); }
              }}>Record decision</ActionButton>
              <p className="hint">A decision is a human record. It never expands automatically and never releases a payment. Extension creates a new draft agreement version and needs fresh acknowledgements, reviews and activation.</p>
            </Card>
          )}
          {!isOfficer && <Card><h2 className="font-semibold text-sm">Who decides</h2><p className="text-[13px] text-muted mt-1">Only an authorised department officer records clearance and expansion decisions. The startup can see the same readiness label and decision record here.</p></Card>}
          <Card><h2 className="font-semibold text-sm">What a recommendation is not</h2><p className="text-[13px] text-muted mt-1">Recommend wider procurement is an internal, reasoned recommendation from a limited trial. It is not a contract award, a government certification or a commitment to pay.</p></Card>
        </aside>
      </div>
    </div>
  );
}

// ----------------------------- Timeline -----------------------------
export function PilotTimelineTab() {
  const { pilotId } = usePilot();
  const q = useQuery<any>({ queryKey: ['pilot', pilotId, 'timeline'], queryFn: () => api(`/api/v1/pilots/${pilotId}/events`) });
  const [err, setErr] = useState<unknown>(null);
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  if (!d) return null;
  return (
    <div>
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-muted max-w-2xl">{d.note} Entries appear in recorded order. Corrections and disputes add new entries and never overwrite an earlier entry.</p>
        <div className="flex flex-wrap gap-2">
          <ActionButton variant="secondary" onClick={() => downloadFile(`/api/v1/pilots/${pilotId}/export?format=json`, `${d.pilot.code}-handover.json`).catch((e) => setErr(e))}><Download size={14} aria-hidden="true" />Export handover JSON</ActionButton>
          <ActionButton variant="secondary" onClick={() => downloadFile(`/api/v1/pilots/${pilotId}/export?format=pdf`, `${d.pilot.code}-handover.pdf`).catch((e) => setErr(e))}><FileText size={14} aria-hidden="true" />Export handover PDF</ActionButton>
        </div>
      </div>
      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="font-semibold">Event replay ({d.events?.length ?? 0})</h2>
            {(d.events ?? []).length === 0 ? <p className="text-sm text-muted mt-2">No events recorded yet.</p> : (
              <ol className="mt-3 space-y-3">{(d.events ?? []).map((e: any) => (
                <li key={e.id} className="border-l-2 border-rule pl-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{humanise(e.action)}</span><span className="text-[12px] text-muted">{fmtIST(e.at)} · {e.actorName || 'System'}{e.actorRole ? ` (${humanise(e.actorRole)})` : ''}</span></div>
                  {(e.beforeStatus || e.afterStatus) && <p className="text-[12px] text-muted mt-0.5">{e.beforeStatus ? `${humanise(e.beforeStatus)} → ` : ''}{e.afterStatus ? humanise(e.afterStatus) : ''}</p>}
                  {e.reason && <p className="mt-0.5">{e.reason}</p>}
                  {e.versions && Object.keys(e.versions).length > 0 && <p className="text-[12px] text-muted mt-0.5 font-mono break-all">{Object.entries(e.versions).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ')}</p>}
                  {e.link && <Link to={e.link} className="link text-[13px]">Open related section →</Link>}
                </li>
              ))}</ol>
            )}
          </Card>
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold text-sm">Version trail</h2>
            <p className="kicker mt-2">Agreements</p>
            <ul className="text-[13px] mt-1 space-y-1">{(d.versions?.agreements ?? []).map((a: any) => <li key={a.id}>v{a.version} · {humanise(a.status)} · {a.acks} acknowledgement(s)</li>)}</ul>
            <p className="kicker mt-3">Reference files</p>
            <ul className="text-[13px] mt-1 space-y-1">{(d.versions?.references ?? []).map((r: any) => <li key={r.id}>{humanise(r.kind)} v{r.version} · {r.rowCount} rows</li>)}</ul>
            <p className="kicker mt-3">Claim versions</p>
            <ul className="text-[13px] mt-1 space-y-1">{(d.versions?.claims ?? []).map((c: any) => <li key={c.id}>v{c.version} · {fmtIST(c.uploadedAt)}{c.reason ? ` · ${c.reason}` : ''}</li>)}</ul>
            <p className="kicker mt-3">Assessments</p>
            <ul className="text-[13px] mt-1 space-y-1">{(d.versions?.assessments ?? []).map((a: any) => <li key={a.id}>{humanise(a.status)}{a.isCurrent ? ' (current)' : ''} · {fmtIST(a.createdAt)}</li>)}</ul>
          </Card>
          <Card><h2 className="font-semibold text-sm">Handover record</h2><p className="text-[13px] text-muted mt-1">The export contains the agreement versions, milestones, assessments, validations, obligations and decisions needed to audit the pilot. It is a prototype record, not a legal or government document.</p></Card>
        </aside>
      </div>
    </div>
  );
}

export { ShieldAlert, ApiError, Checkbox, PageHeader, useMemo };
