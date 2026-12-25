import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ExternalLink, FileText, Upload } from 'lucide-react';
import { api, downloadFile } from '../lib/api';
import { fmtIST, formatINR, humanise } from '../lib/format';
import { StartupMark } from '../components/brand';
import { ActionButton, Card, Checkbox, EmptyState, ErrorPanel, Field, Input, KeyValue, LoadingBlock, Notice, PageHeader, Section, Select, StatusBadge, Textarea } from '../components/ui';

export function StartupDashboardPage() {
  const q = useQuery<any>({ queryKey: ['startup', 'overview'], queryFn: () => api('/api/v1/startup') });
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div>
      <PageHeader kicker={d.profile?.name ? `${d.profile.name} · startup workspace` : 'Startup workspace'} title="Invitations, calls and actions owed" description="Public search, saved links and invitations all open the same challenge, form, deadline and rubric." actions={<><Link to="/challenges" className="btn-primary">Browse public calls</Link><Link to="/startup/profile" className="btn-secondary">Organisation profile</Link></>} />
      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="space-y-6 min-w-0">
          <Section title="Actions owed" subtitle="Deadlines, corrections and evidence that need your team.">
            {(d.actions ?? []).length === 0 ? <EmptyState title="Nothing needs your action now">Invitations, draft applications, milestones and obligations owed by your organisation appear here.</EmptyState> : (
              <ul className="space-y-2">{(d.actions ?? []).map((a: any, i: number) => (
                <li key={i} className="sheet p-4 flex flex-wrap items-center justify-between gap-3">
                  <div><p className="font-medium text-sm">{a.title}</p>{a.detail && <p className="text-[13px] text-muted mt-0.5">{a.detail}</p>}<p className="text-[12px] text-muted mt-1">{a.dueAt ? `Due ${fmtIST(a.dueAt)}` : 'No fixed date'}{a.impact ? ` · affects ${humanise(a.impact)}` : ''}</p></div>
                  <Link to={a.link} className="btn-secondary btn-sm">Open <ArrowRight size={14} aria-hidden="true" /></Link>
                </li>
              ))}</ul>
            )}
          </Section>
          <Section title="Invitations" actions={<Link to="/startup/invitations" className="btn-ghost btn-sm">All invitations</Link>}>
            {(d.invitations ?? []).length === 0 ? <p className="text-sm text-muted">No invitations yet. Open public calls appear under relevant calls.</p> : (
              <ul className="space-y-2">{(d.invitations ?? []).slice(0, 4).map((i: any) => (
                <li key={i.id} className="sheet p-4 flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium text-sm">{i.title}</p><p className="text-[13px] text-muted mt-0.5"><span className="font-mono">{i.roundCode}</span> · closes {fmtIST(i.closeAt)}{i.expired ? ' · expired' : ''}</p></div><Link to={`/startup/challenges/${i.roundId}/apply`} className="btn-secondary btn-sm">{i.expired ? 'View challenge' : 'Open invitation'}</Link></li>
              ))}</ul>
            )}
          </Section>
          <Section title="Relevant open calls" subtitle="Open calls matching your capability tags or invitations. Tags never affect eligibility or score.">
            {(d.relevantCalls ?? []).length === 0 ? <p className="text-sm text-muted">No open calls match your tags or invitations right now. <Link to="/challenges" className="link">Browse all public calls</Link>.</p> : (
              <ul className="space-y-2">{(d.relevantCalls ?? []).map((c: any) => (
                <li key={c.roundId} className="sheet p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{c.code}{c.version ? ` · v${c.version}` : ''}</span>{c.invited && <span className="status-pending">Invited</span>}{c.alreadyApplied && <span className="status-good">Applied</span>}</div><p className="font-medium mt-1">{c.title}</p><p className="text-[13px] text-muted mt-1">{c.organisationName} · closes {fmtIST(c.closeAt)} · {formatINR(c.budgetPaise)} · target {c.targetPercent}%</p><p className="text-[12px] text-muted mt-1">Matched tags: {(c.matchedTags ?? []).join(', ') || 'none'} · {c.eligible ? 'You meet the published conditions' : `Not yet eligible: ${(c.eligibilityReasons ?? []).join('; ')}`}</p></div>
                    <Link to={`/startup/challenges/${c.roundId}/apply`} className="btn-secondary btn-sm">{c.alreadyApplied ? 'View application' : 'Open challenge'}</Link>
                  </div>
                </li>
              ))}</ul>
            )}
          </Section>
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Qualification facts</h2>
            {d.profile ? <div className="mt-2"><KeyValue rows={[
              { label: 'Identity review', value: d.profile.identityReviewed ? 'Reviewed' : 'Pending' },
              { label: 'Field readiness', value: d.profile.fieldReady ? 'Ready' : 'Not yet ready' },
              { label: 'Directory discovery', value: d.profile.consentedDirectory ? 'Opted in' : 'Opted out' },
              { label: 'Capability tags', value: (d.profile.tags ?? []).join(', ') }
            ]} /></div> : <div className="text-sm text-muted mt-2">No startup profile is linked yet. <Link to="/onboarding/startup" className="link">Complete onboarding</Link>.</div>}
            <Link to="/startup/profile" className="btn-secondary btn-sm mt-3">Edit profile</Link>
          </Card>
          <Card>
            <h2 className="font-semibold">Applications and pilots</h2>
            <ul className="mt-2 space-y-1.5 text-sm">{(d.applications ?? []).slice(0, 4).map((a: any) => <li key={a.id}><Link to={`/startup/applications/${a.id}`} className="link">{a.title}</Link> <StatusBadge value={a.status} /></li>)}</ul>
            {(d.applications ?? []).length === 0 && <p className="text-sm text-muted mt-1">No applications yet.</p>}
            <div className="flex flex-wrap gap-2 mt-3"><Link to="/startup/applications" className="btn-ghost btn-sm">All applications</Link><Link to="/startup/pilots" className="btn-ghost btn-sm">Pilots</Link><Link to="/startup/payments" className="btn-ghost btn-sm">Payments</Link></div>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export function StartupProfilePage() {
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['startup', 'profile'], queryFn: () => api('/api/v1/startup/profile') });
  const [f, setF] = useState<any>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data?.profile) return;
    const p = q.data.profile;
    setF({
      name: p.name ?? '', sector: p.sector ?? '', operatingLocation: p.operatingLocation ?? '', state: p.state ?? '', district: p.district ?? '',
      foundedDate: p.foundedDate ? String(p.foundedDate).slice(0, 10) : '', summary: p.summary ?? '', serviceAreas: (p.serviceAreas ?? []).join(', '),
      tags: (p.tags ?? []).join(', '), turnoverLakh: p.turnoverLakh ?? 0, turnoverUnit: p.turnoverUnit ?? 'INR_LAKH', turnoverPeriod: p.turnoverPeriod ?? '',
      yearsOperating: p.yearsOperating ?? 0, readinessEvidence: p.readinessEvidence ?? '', recognitionReference: p.recognitionRef ?? '',
      contactPermission: Boolean(p.contactPermissions?.allowContact), directoryOptIn: Boolean(p.consentedDirectory)
    });
  }, [q.data?.profile?.id]);
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data; const p = d.profile;
  if (!f) return <LoadingBlock rows={3} />;
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true); setErr(null); setFlash(null);
    try {
      const body = {
        name: f.name, tags: String(f.tags).split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean), sector: f.sector, operatingLocation: f.operatingLocation,
        state: f.state, district: f.district, foundedDate: f.foundedDate || null, summary: f.summary,
        serviceAreas: String(f.serviceAreas).split(',').map((s: string) => s.trim()).filter(Boolean),
        turnoverLakh: Number(f.turnoverLakh) || 0, turnoverUnit: f.turnoverUnit, turnoverPeriod: f.turnoverPeriod || 'Last financial year',
        yearsOperating: Number(f.yearsOperating) || 0, readinessEvidence: f.readinessEvidence, recognitionReference: f.recognitionReference || '',
        contactPermission: f.contactPermission, directoryOptIn: f.directoryOptIn
      };
      const r = await api('/api/v1/startup/profile', { method: 'PATCH', body });
      setFlash(r.message); await q.refetch(); qc.invalidateQueries({ queryKey: ['startup', 'overview'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHeader kicker="Organisation profile" title={p.name} description="Your profile is visible to department directory search only when approved, reviewed, field-ready and opted in. Financial files, letters and contacts stay private." actions={<Link to="/startup" className="btn-secondary">Back to overview</Link>} />
      {flash && <div className="mb-3"><Notice kind="good" live>{flash}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="space-y-4 min-w-0">
          <Card>
            <h2 className="font-semibold">Review facts</h2>
            <div className="mt-2"><KeyValue rows={[
              { label: 'Identity review', value: p.identityReviewed ? 'Reviewed' : p.status === 'SUBMITTED' ? 'Awaiting renewed review' : 'Pending review' },
              { label: 'Field readiness', value: p.fieldReady ? 'Ready for a field trial' : 'Not yet field ready' },
              { label: 'Directory discovery', value: p.consentedDirectory ? 'Opted in' : 'Opted out' },
              { label: 'Unverified is not ineligible', value: 'You can draft a bid while unreviewed, but a final eligible submission needs review and field readiness.' }
            ]} /></div>
            {d.latestRequest && <p className="text-[13px] text-muted mt-3">Latest request: {humanise(d.latestRequest.status)} · v{d.latestRequest.version}{d.latestRequest.publicReason ? ` · ${d.latestRequest.publicReason}` : ''}</p>}
            {d.latestRequest?.requestedCorrections?.length > 0 && <Notice kind="warn">Corrections requested: {d.latestRequest.requestedCorrections.join('; ')}. <Link to="/verification-status" className="link">Respond</Link></Notice>}
            {p.reviewHistory?.length > 0 && <details className="mt-2 text-sm"><summary className="cursor-pointer text-teal font-medium">Review history</summary><ul className="mt-1 space-y-1 text-[13px] text-muted">{p.reviewHistory.map((h: any, i: number) => <li key={i}>{humanise(h.result ?? h.action ?? 'review')} · {h.at ? fmtIST(h.at) : ''}</li>)}</ul></details>}
            <p className="text-[12px] text-muted mt-2">Material identity changes (name, turnover, years, founding date, recognition reference) clear identity review and create a fresh request version that keeps earlier decisions.</p>
          </Card>
          <Card>
            <h2 className="font-semibold">Editable profile</h2>
            <div className="mt-3 grid sm:grid-cols-2 gap-4">
              <Field label="Organisation name" htmlFor="sp-name"><Input id="sp-name" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
              <Field label="Sector" htmlFor="sp-sector"><Input id="sp-sector" value={f.sector} onChange={(e) => set('sector', e.target.value)} /></Field>
              <Field label="Operating location" htmlFor="sp-loc"><Input id="sp-loc" value={f.operatingLocation} onChange={(e) => set('operatingLocation', e.target.value)} /></Field>
              <Field label="State" htmlFor="sp-state"><Input id="sp-state" value={f.state} onChange={(e) => set('state', e.target.value)} /></Field>
              <Field label="District" htmlFor="sp-dist"><Input id="sp-dist" value={f.district} onChange={(e) => set('district', e.target.value)} /></Field>
              <Field label="Founded date" htmlFor="sp-founded"><Input id="sp-founded" type="date" value={f.foundedDate} onChange={(e) => set('foundedDate', e.target.value)} /></Field>
              <Field label="Capability tags (lowercase, comma-separated)" htmlFor="sp-tags"><Input id="sp-tags" value={f.tags} onChange={(e) => set('tags', e.target.value)} /></Field>
              <Field label="Service areas (comma-separated)" htmlFor="sp-areas"><Input id="sp-areas" value={f.serviceAreas} onChange={(e) => set('serviceAreas', e.target.value)} /></Field>
              <Field label="Turnover" htmlFor="sp-turn"><Input id="sp-turn" type="number" min={0} value={f.turnoverLakh} onChange={(e) => set('turnoverLakh', e.target.value)} /></Field>
              <Field label="Turnover unit" htmlFor="sp-unit"><Select id="sp-unit" value={f.turnoverUnit} onChange={(e) => set('turnoverUnit', e.target.value)}><option value="INR_LAKH">₹ lakh</option><option value="INR">₹ rupees</option></Select></Field>
              <Field label="Turnover period" htmlFor="sp-period"><Input id="sp-period" value={f.turnoverPeriod} onChange={(e) => set('turnoverPeriod', e.target.value)} /></Field>
              <Field label="Years operating" htmlFor="sp-years"><Input id="sp-years" type="number" min={0} value={f.yearsOperating} onChange={(e) => set('yearsOperating', e.target.value)} /></Field>
              <Field label="Recognition reference (optional, never verified as government)" htmlFor="sp-recog"><Input id="sp-recog" value={f.recognitionReference} onChange={(e) => set('recognitionReference', e.target.value)} /></Field>
            </div>
            <div className="mt-4 space-y-4">
              <Field label="Product summary" htmlFor="sp-summary"><Textarea id="sp-summary" value={f.summary} onChange={(e) => set('summary', e.target.value)} /></Field>
              <Field label="Readiness evidence" htmlFor="sp-ready"><Textarea id="sp-ready" value={f.readinessEvidence} onChange={(e) => set('readinessEvidence', e.target.value)} /></Field>
              <div className="space-y-2">
                <Checkbox label="Allow reviewers to contact the representative about this request (contact stays private)." checked={f.contactPermission} onChange={(v) => set('contactPermission', v)} />
                <Checkbox label="Opt in to directory discovery for approved department officers. Opting out removes future discovery without erasing existing applications or agreements." checked={f.directoryOptIn} onChange={(v) => set('directoryOptIn', v)} />
              </div>
              <ActionButton busy={busy} onClick={save}>Save profile</ActionButton>
            </div>
          </Card>
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Private evidence files</h2>
            {(d.files ?? []).length === 0 ? <p className="text-sm text-muted mt-1">No supporting documents on record.</p> : (
              <ul className="mt-2 space-y-2 text-sm">{d.files.map((file: any) => (
                <li key={file.id} className="border border-rule rounded p-2"><p className="font-medium break-all">{file.name}</p><p className="text-[12px] text-muted">{file.mime} · {(file.size / 1024).toFixed(0)} KB · {humanise(file.purpose)}</p><ActionButton variant="secondary" className="btn-sm mt-1" onClick={() => downloadFile(`/api/v1/files/${file.id}`, file.name)}><FileText size={13} aria-hidden="true" />Download private copy</ActionButton></li>
              ))}</ul>
            )}
            <p className="text-[12px] text-muted mt-2">To add or replace evidence documents, use <Link to="/verification-status" className="link">Verification status</Link> or onboarding. Never upload real personal identity documents.</p>
          </Card>
          <Card><h2 className="font-semibold text-sm">Directory rule</h2><p className="text-[13px] text-muted mt-1">{d.directoryNote}</p></Card>
        </aside>
      </div>
    </div>
  );
}

export function StartupSavedPage() {
  const qc = useQueryClient();
  const q = useQuery<{ saved: any[] }>({ queryKey: ['startup', 'saved'], queryFn: () => api('/api/v1/startup/saved') });
  return (
    <div>
      <PageHeader kicker="Saved calls" title="Calls you bookmarked" description="Saved links open the same public challenge and form. Saving a call does not create an application or reserve anything." actions={<Link to="/challenges" className="btn-secondary">Browse challenges</Link>} />
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.saved ?? []).length === 0 ? <EmptyState title="No saved calls yet" action={<Link to="/challenges" className="btn-primary btn-sm">Browse public calls</Link>}>Bookmark a call from its public page to find it here.</EmptyState> : (
        <ul className="space-y-2">{q.data!.saved.map((s) => (
          <li key={s.roundId} className="sheet p-4 flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium">{s.title}</p><p className="text-[13px] text-muted mt-1">{s.organisationName} · closes {fmtIST(s.closeAt)} · <StatusBadge value={s.status} /></p></div><div className="flex gap-2"><Link to={`/challenges/${s.slug}`} className="btn-secondary btn-sm">Open public brief</Link><ActionButton variant="ghost" className="btn-sm" onClick={async () => { await api(`/api/v1/startup/saved/${s.roundId}`, { method: 'DELETE' }); q.refetch(); qc.invalidateQueries({ queryKey: ['public'] }); }}>Remove</ActionButton></div></li>
        ))}</ul>
      )}
    </div>
  );
}

export function StartupInvitationsPage() {
  const q = useQuery<{ invitations: any[] }>({ queryKey: ['startup', 'invitations'], queryFn: () => api('/api/v1/startup/invitations') });
  const [err, setErr] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const respond = async (id: string, accept: boolean) => {
    setErr(null); setMsg(null);
    try { const r = await api(`/api/v1/startup/invitations/${id}/respond`, { body: { accept } }); setMsg(accept ? 'Invitation accepted. Apply through the same public form; an invitation never guarantees eligibility or a score.' : `Invitation declined (${humanise(r.status)}). Existing applications are not withdrawn.`); await q.refetch(); }
    catch (e) { setErr(e); }
  };
  return (
    <div>
      <PageHeader kicker="Invitations" title="Invited to a public call" description="An invitation opens the same public URL, application form, deadline and rubric as open applicants. Declining does not withdraw an existing application." />
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.invitations ?? []).length === 0 ? <EmptyState title="No invitations yet" action={<Link to="/challenges" className="btn-secondary btn-sm">Browse public calls</Link>}>Department officers can invite an approved profile to an open call. Public calls are always open to eligible applicants without an invitation.</EmptyState> : (
        <div className="space-y-3">{q.data!.invitations.map((i) => (
          <Card key={i.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{i.roundCode}</span><StatusBadge value={i.status} />{i.expired && <span className="status-neutral">Expired / closed</span>}{i.applicationStatus && <span className="status-neutral">Application: {humanise(i.applicationStatus)}</span>}</div>
                <h2 className="font-serif text-xl mt-1">{i.title}</h2>
                <p className="text-sm text-muted mt-1">{i.outcome}</p>
                <p className="text-[13px] text-muted mt-1">Closes {fmtIST(i.closeAt)} · target {i.targetPercent}% · ceiling {formatINR(i.budgetPaise)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to={`/challenges/${i.slug}`} className="btn-ghost btn-sm">Public brief <ExternalLink size={13} aria-hidden="true" /></Link>
                {i.bidId ? <Link to={`/startup/applications/${i.bidId}`} className="btn-secondary btn-sm">View application</Link> : <Link to={`/startup/challenges/${i.roundId}/apply`} className="btn-primary btn-sm">{i.expired ? 'View challenge' : 'Apply or draft'}</Link>}
                {!i.expired && i.status === 'INVITED' && <><ActionButton variant="secondary" className="btn-sm" onClick={() => respond(i.id, true)}>Accept</ActionButton><ActionButton variant="ghost" className="btn-sm" onClick={() => respond(i.id, false)}>Decline</ActionButton></>}
              </div>
            </div>
            <p className="text-[12px] text-muted mt-3">{i.note}</p>
          </Card>
        ))}</div>
      )}
    </div>
  );
}

export function StartupApplicationsPage() {
  const q = useQuery<{ applications: any[] }>({ queryKey: ['startup', 'applications'], queryFn: () => api('/api/v1/startup/applications') });
  return (
    <div>
      <PageHeader kicker="Applications" title="Your bids and receipts" description="Only your own receipts, versions and outcomes appear here. Competitor details are never shared." actions={<Link to="/challenges" className="btn-primary">Browse public calls</Link>} />
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.applications ?? []).length === 0 ? <EmptyState title="No applications yet" action={<Link to="/challenges" className="btn-primary btn-sm">Find a challenge</Link>}>A draft is not counted until you submit it and receive an immutable receipt.</EmptyState> : (
        <div className="sheet overflow-x-auto">
          <table className="table-base min-w-[760px]">
            <thead><tr><th>Challenge</th><th>Round</th><th>Alias</th><th>Status</th><th>Version</th><th>Receipt</th><th>Submitted</th><th></th></tr></thead>
            <tbody>{q.data!.applications.map((a) => (
              <tr key={a.id}>
                <td><p className="font-medium">{a.title}</p><p className="text-[12px] text-muted">Closes {fmtIST(a.closeAt)}</p></td><td className="font-mono text-[12px]">{a.roundCode}</td><td className="font-mono text-[12px]">{a.alias}</td><td><StatusBadge value={a.status} /></td><td className="tnum">v{a.version}</td><td className="font-mono text-[12px]">{a.receiptNumber ?? '—'}</td><td>{a.submittedAt ? fmtIST(a.submittedAt) : '—'}</td>
                <td className="whitespace-nowrap"><Link to={`/startup/applications/${a.id}`} className="link">Open</Link>{['DRAFT', 'WITHDRAWN'].includes(a.status) && new Date(a.closeAt).getTime() > Date.now() && a.roundStatus === 'OPEN' && <> · <Link to={`/startup/challenges/${a.roundId}/apply`} className="link">Continue</Link></>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function StartupApplicationDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['startup', 'application', id], queryFn: () => api(`/api/v1/startup/applications/${id}`) });
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  if (q.isLoading) return <LoadingBlock rows={4} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const a = q.data.application;
  const canWithdraw = a.status === 'SUBMITTED' && !a.roundClosed;
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/startup/applications" className="link">Applications</Link> / {a.roundCode}</nav>
      <PageHeader kicker={`${a.roundCode} · v${a.version} · ${a.source === 'INVITED' ? 'Invited route' : 'Open public route'}`} title={a.title} description={<span className="break-all">Alias <span className="font-mono">{a.alias}</span> · {a.receiptNumber ? <>receipt <span className="font-mono">{a.receiptNumber}</span></> : 'no receipt yet'}</span>} actions={<StatusBadge value={a.status} />} />
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="font-semibold">Outcome for your organisation</h2>
            <p className="text-sm mt-2 font-medium">{a.outcome?.message}</p>
            {a.outcome?.reason && <p className="text-sm text-muted mt-1">{a.outcome.reason}</p>}
            {a.status === 'SELECTED' && <Link to="/startup/pilots" className="btn-primary btn-sm mt-3">Open your pilot workspace</Link>}
            <p className="text-[12px] text-muted mt-3">{a.note}</p>
          </Card>
          <Card>
            <h2 className="font-semibold">Your technical response (anonymous copy)</h2>
            {a.technical && Object.keys(a.technical).length ? (
              <div className="mt-3 grid sm:grid-cols-2 gap-4 text-sm">{[['solution', 'Proposed solution'], ['implementationSteps', 'Implementation steps'], ['timeline', 'Timeline'], ['risks', 'Risks and mitigations'], ['deliverables', 'Deliverables'], ['costBreakdown', 'Cost breakdown'], ['expectedOutcomes', 'Expected outcomes']].map(([k, label]) => a.technical[k] ? <div key={k}><p className="kicker">{label}</p><p className="mt-0.5 whitespace-pre-wrap">{a.technical[k]}</p></div> : null)}</div>
            ) : <p className="text-sm text-muted mt-2">No technical content saved.</p>}
            <div className="mt-4 text-sm"><p className="kicker">Declarations</p>{a.declarations && Object.keys(a.declarations).length ? <p className="mt-1">{Object.entries(a.declarations).map(([k, v]) => `${humanise(k)}: ${String(v)}`).join(' · ')}</p> : <p className="text-muted mt-1">No declarations recorded.</p>}</div>
          </Card>
          {(a.versions ?? []).length > 0 && (
            <Card><h2 className="font-semibold">Version history</h2>
              <table className="table-base mt-2"><thead><tr><th>Version</th><th>Submitted</th><th>Source</th><th>Receipt</th></tr></thead><tbody>{a.versions.map((v: any, i: number) => <tr key={i}><td>v{v.version}</td><td>{fmtIST(v.submittedAt)}</td><td>{humanise(v.source ?? a.source)}</td><td className="font-mono text-[12px]">{v.receiptNumber ?? '—'}</td></tr>)}</tbody></table>
              <p className="text-[12px] text-muted mt-2">Withdrawing and resubmitting before the deadline keeps earlier versions and receipts on record.</p>
            </Card>
          )}
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Deadline and trail</h2>
            <p className="text-sm mt-1">Closes {fmtIST(a.closeAt)}</p>
            <p className="text-[13px] text-muted mt-1">{a.roundClosed ? 'The round is closed. No changes or withdrawals are possible.' : 'You can update and resubmit your bid on the same record before the deadline.'}</p>
            {!a.roundClosed && a.status !== 'DRAFT' && ['DRAFT', 'SUBMITTED', 'WITHDRAWN'].includes(a.status) && <Link to={`/startup/challenges/${a.roundId}/apply`} className="btn-secondary btn-sm mt-2">Update and resubmit</Link>}
            <ol className="mt-3 space-y-2 text-[13px]">{(a.statusHistory ?? []).map((h: any, i: number) => <li key={i} className="border-l-2 border-rule pl-2"><StatusBadge value={h.status} /> <span className="text-muted">{fmtIST(h.at)}</span></li>)}</ol>
          </Card>
          {canWithdraw && (
            <Card>
              <h2 className="font-semibold">Withdraw this bid</h2>
              <p className="text-sm text-muted mt-1">Withdrawal keeps the record and receipt. You can submit a new version before the closing time.</p>
              <Field label="Reason (required)" htmlFor="wd-reason"><Textarea id="wd-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <ActionButton variant="danger" className="mt-2" busy={busy} disabled={reason.trim().length < 5} onClick={async () => { setBusy(true); setErr(null); setMsg(null); try { await api(`/api/v1/bids/${a.id}/withdraw`, { body: { reason }, idempotency: true }); setMsg('Bid withdrawn. Earlier versions and receipts remain.'); setReason(''); await q.refetch(); qc.invalidateQueries({ queryKey: ['startup'] }); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Withdraw bid</ActionButton>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

const TECH_FIELDS: { key: string; label: string; hint: string; min: number }[] = [
  { key: 'solution', label: 'Proposed solution', hint: 'Describe the solution in at least 20 characters. Avoid names, emails, phone numbers or links: free text is not guaranteed anonymous.', min: 20 },
  { key: 'implementationSteps', label: 'Implementation steps', hint: 'How the team will deliver the trial (min 10 characters).', min: 10 },
  { key: 'timeline', label: 'Timeline', hint: 'Phases and dates (min 5 characters).', min: 5 },
  { key: 'risks', label: 'Risks and mitigations', hint: 'Known risks and how you will handle them (min 5 characters).', min: 5 },
  { key: 'deliverables', label: 'Deliverables', hint: 'What the department receives (min 5 characters).', min: 5 },
  { key: 'costBreakdown', label: 'Cost breakdown', hint: 'Justify the total against the ceiling (min 5 characters).', min: 5 },
  { key: 'expectedOutcomes', label: 'Expected outcomes', hint: 'Measurable outcomes against the published target (min 5 characters).', min: 5 }
];

export function StartupApplyPage() {
  const { roundId } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['startup', 'apply', roundId], queryFn: () => api(`/api/v1/startup/challenges/${roundId}/apply`) });
  const [tech, setTech] = useState<Record<string, string>>({});
  const [decl, setDecl] = useState({ authorised: false, truthful: false, conflictFree: false });
  const [bidId, setBidId] = useState<string | null>(null);
  const [lockVersion, setLockVersion] = useState<number>(0);
  const lockVersionRef = useRef<number>(0);
  const syncLockVersion = (v: number) => { lockVersionRef.current = v; setLockVersion(v); };
  const [status, setStatus] = useState<string>('DRAFT');
  const [evidence, setEvidence] = useState<string[]>([]);
  const [identity, setIdentity] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<any>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (!q.data || hydrated) return;
    const app = q.data.application;
    if (app) {
      setBidId(app.id); syncLockVersion(app.lockVersion ?? 0); setStatus(app.status); setTech(app.technical ?? {});
      setDecl({ authorised: Boolean(app.declarations?.authorised), truthful: Boolean(app.declarations?.truthful), conflictFree: Boolean(app.declarations?.conflictFree) });
      setEvidence(app.evidenceFileIds ?? []); setIdentity(app.identityFileIds ?? []);
    }
    setHydrated(true);
  }, [q.data, hydrated]);
  useEffect(() => { setHydrated(false); setReceipt(null); setMsg(null); setErr(null); }, [roundId]);
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) {
    const status = (q.error as any)?.status;
    return <EmptyState title={status === 404 ? 'Challenge not found' : 'Could not load this challenge'} action={<Link to="/challenges" className="btn-secondary">Browse challenges</Link>}>{status === 404 ? 'The call may not exist or is not published.' : 'Try again from the challenges list.'}</EmptyState>;
  }
  const d = q.data; const r = d.round;
  const open = r.effectiveOpen;
  const app = d.application;
  const readOnly = !open || (app && ['SELECTED', 'UNSUCCESSFUL'].includes(app.status));
  const allDecl = decl.authorised && decl.truthful && decl.conflictFree;
  const missingTech = TECH_FIELDS.filter((tf) => (tech[tf.key] ?? '').trim().length < tf.min);
  const roundIdVal = r.id;
  const ensureDraft = async (): Promise<any> => {
    if (bidId) return { id: bidId, lockVersion: lockVersionRef.current, status };
    const r1 = await api(`/api/v1/startup/challenges/${roundIdVal}/apply`, { method: 'PUT', body: { technical: cleanTech() } });
    setBidId(r1.application.id); syncLockVersion(r1.application.lockVersion ?? 0); setStatus(r1.application.status);
    return r1.application;
  };
  const cleanTech = () => Object.fromEntries(Object.entries(tech).filter(([, v]) => String(v ?? '').trim() !== '').map(([k, v]) => [k, String(v).trim()]));
  const saveDraft = async (announce = true): Promise<any> => {
    setErr(null); setMsg(null);
    const body: any = { technical: cleanTech(), evidenceFileIds: evidence, identityFileIds: identity };
    if (allDecl) body.declarations = decl;
    if (bidId) body.expectedVersion = lockVersionRef.current;
    const res = await api(`/api/v1/startup/challenges/${roundIdVal}/apply`, { method: 'PUT', body });
    setBidId(res.application.id); syncLockVersion(res.application.lockVersion ?? 0); setStatus(res.application.status);
    if (announce) setMsg('Draft saved on the server. A draft is not counted until you submit it.');
    return res.application;
  };
  const submit = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const draft = await saveDraft(false);
      const res = await api(`/api/v1/bids/${draft.id}/submit`, { body: { expectedVersion: draft.lockVersion }, idempotency: true });
      setReceipt({ receiptNumber: res.receipt?.receiptNumber ?? res.bid?.receiptNumber, submittedAt: res.receipt?.submittedAt ?? res.bid?.submittedAt, version: res.bid?.version });
      setStatus('SUBMITTED'); setReviewing(false); syncLockVersion(res.bid?.lockVersion ?? draft.lockVersion + 1);
      await q.refetch(); qc.invalidateQueries({ queryKey: ['startup'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const respondInvite = async (accept: boolean) => {
    if (!d.invitation) return;
    setErr(null); setMsg(null);
    try { await api(`/api/v1/startup/invitations/${d.invitationId ?? ''}/respond`, { body: { accept } }); await q.refetch(); setMsg(accept ? 'Invitation accepted.' : 'Invitation declined; existing applications are not withdrawn.'); }
    catch (e) { setErr(e); }
  };
  const upload = async (file: File, kind: 'technical' | 'identity') => {
    setErr(null); setMsg(null);
    try {
      const draft = await ensureDraft();
      const fd = new FormData(); fd.append('file', file); fd.append('kind', kind);
      const res = await api(`/api/v1/bids/${draft.id}/files`, { form: fd });
      if (kind === 'identity') setIdentity((p) => [...p, res.file.id]); else setEvidence((p) => [...p, res.file.id]);
      setMsg(`Attached ${res.file.name} as ${kind === 'identity' ? 'a separate identity document' : 'anonymous technical evidence'}.`);
    } catch (e) { setErr(e); }
  };
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/challenges" className="link">Challenges</Link> / <Link to={`/challenges/${r.slug}`} className="link">{r.code} public brief</Link> / Apply</nav>
      <PageHeader kicker={`${r.code} · ${r.organisationName} · closing ${fmtIST(r.closeAt)}`} title={r.title} description={r.outcome} actions={<Link to={`/challenges/${r.slug}`} className="btn-secondary">Public brief <ExternalLink size={13} aria-hidden="true" /></Link>} />
      {receipt && (
        <div className="mb-4">
          <Notice kind="good" live><p className="font-medium">Bid submitted. Your immutable receipt: <span className="font-mono">{receipt.receiptNumber}</span></p><p className="text-[13px] mt-1">Version {receipt.version} · server time {fmtIST(receipt.submittedAt)}. This bid now counts. You can update and resubmit before the deadline on the same record.</p></Notice>
          <div className="flex flex-wrap gap-2 mt-2"><Link to={`/startup/applications/${bidId}`} className="btn-primary btn-sm">Open application and receipt</Link><Link to="/startup/applications" className="btn-secondary btn-sm">All applications</Link></div>
        </div>
      )}
      {msg && <div className="mb-3"><Notice kind="info" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      {!open && <Notice kind="warn">This call is not open: {humanise(r.status)}{r.status === 'OPEN' ? ' (closing time has passed)' : ''}. Applications, changes and invitations are refused. The public brief stays available as a record.</Notice>}
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start mt-4">
        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="font-semibold">Condition-by-condition eligibility</h2>
            <p className="text-sm text-muted mt-1">Checked on the server at submission too. Conditions come from the published round; unknown values show as needs review, not as a pass.</p>
            {!d.profilePresent ? <Notice kind="warn">No startup profile is linked to this workspace. <Link to="/startup/profile" className="link">Complete your profile</Link> before submitting.</Notice> : (
              <div className="mt-3 overflow-x-auto">
                <table className="table-base min-w-[540px]">
                  <thead><tr><th>Condition</th><th>Status</th><th>Your value</th><th>Reason</th></tr></thead>
                  <tbody>{(d.eligibility?.checks ?? []).map((c: any) => (
                    <tr key={c.key}><td className="font-medium">{c.label}{!c.required && <span className="text-[12px] text-muted"> (optional / not required)</span>}</td><td>{c.required ? <span className={c.met ? 'status-good' : 'status-pending'}>{c.met ? 'Met' : 'Not met'}</span> : <span className="status-neutral">Not required</span>}</td><td>{c.value}</td><td className="text-[13px] text-muted">{c.reason ?? '—'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {d.eligibility && !d.eligibility.eligible && <div className="mt-3"><Notice kind="warn"><p className="font-medium">You cannot submit an eligible bid yet.</p><ul className="list-disc pl-5 mt-1">{d.eligibility.reasonLabels?.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>{d.eligibility.missingEvidence && <p className="mt-1">{d.eligibility.missingEvidence}</p>}<p className="mt-1">Appeal route: {d.eligibility.appealRoute}</p></Notice></div>}
            {d.invitation && <p className="text-[13px] text-muted mt-3">Invitation status: {humanise(d.invitation.status)}. An invitation opens the same form and never guarantees eligibility or a score.</p>}
          </Card>

          <Card>
            <h2 className="font-semibold">Anonymous technical response</h2>
            <p className="text-sm text-muted mt-1">Experts see this content without your name, attachments, links, names or contact details after close and a conflict declaration. Free text is not guaranteed anonymous: remove identifying details.</p>
            <div className="mt-4 space-y-4">
              {TECH_FIELDS.map((tf) => (
                <Field key={tf.key} label={tf.label} hint={tf.hint} htmlFor={`tech-${tf.key}`}>
                  <Textarea id={`tech-${tf.key}`} value={tech[tf.key] ?? ''} disabled={readOnly} onChange={(e) => setTech((p) => ({ ...p, [tf.key]: e.target.value }))} />
                  {(tech[tf.key] ?? '').length > 0 && (tech[tf.key] ?? '').trim().length < tf.min && <span className="err">Needs at least {tf.min} characters.</span>}
                </Field>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold">Evidence attachments (kept separate from identity)</h2>
            <p className="text-sm text-muted mt-1">PDF, PNG or JPEG, each up to 5 MB. Technical evidence is stored as an anonymous copy; identity documents are stored separately and never enter the expert payload.</p>
            <div className="grid sm:grid-cols-2 gap-4 mt-3">
              <div>
                <Field label="Technical evidence file" htmlFor="apply-evi"><Input id="apply-evi" type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={readOnly} onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, 'technical'); }} /></Field>
                <p className="hint">{evidence.length} technical attachment(s) attached.</p>
              </div>
              <div>
                <Field label="Identity document (optional, separate)" htmlFor="apply-idi"><Input id="apply-idi" type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={readOnly} onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, 'identity'); }} /></Field>
                <p className="hint">{identity.length} identity attachment(s) attached. Never upload Aadhaar or personal identity scans.</p>
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold">Declarations</h2>
            <div className="mt-3 space-y-2">
              <Checkbox label="I am authorised to submit this bid for this organisation." checked={decl.authorised} disabled={readOnly} onChange={(v) => setDecl((p) => ({ ...p, authorised: v }))} />
              <Checkbox label="The information in this bid is truthful and complete to the best of my knowledge." checked={decl.truthful} disabled={readOnly} onChange={(v) => setDecl((p) => ({ ...p, truthful: v }))} />
              <Checkbox label="No conflict of interest exists, and I will report any identity leak I notice." checked={decl.conflictFree} disabled={readOnly} onChange={(v) => setDecl((p) => ({ ...p, conflictFree: v }))} />
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold">Review and submit</h2>
            {readOnly ? (
              <div className="mt-2 space-y-2">
                <Notice kind="warn">{app ? `This application is ${humanise(app.status)}.` : 'This call is closed.'} {app ? 'Open the application to see your receipt, versions and outcome.' : ''}</Notice>
                {app && <Link to={`/startup/applications/${app.id}`} className="btn-primary btn-sm">Open application</Link>}
              </div>
            ) : (
              <>
                <p className="text-sm text-muted mt-1">Saving a draft sends nothing and counts nothing. Submit is explicit: the server checks eligibility, deadline and declarations, then returns an immutable numbered receipt with a server timestamp.</p>
                {missingTech.length > 0 && <Notice kind="warn">Still incomplete: {missingTech.map((m) => m.label).join(', ')}. You can save a draft now, but submission needs every field.</Notice>}
                {!allDecl && <Notice kind="warn">All three declarations are required before submission.</Notice>}
                <div className="flex flex-wrap gap-2 mt-3">
                  <ActionButton variant="secondary" busy={busy} onClick={async () => { setBusy(true); try { await saveDraft(true); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Save draft</ActionButton>
                  <ActionButton busy={busy} disabled={!d.canSubmit} onClick={() => { setErr(null); setReviewing(true); }}>Review and submit…</ActionButton>
                </div>
                {!d.canSubmit && <p className="hint">Submission is disabled until you meet every eligibility condition. {d.eligibility?.missingEvidence ?? ''}</p>}
                {app && ['DRAFT', 'WITHDRAWN'].includes(app.status) && <p className="hint">Existing {humanise(app.status).toLowerCase()} on record (alias {app.alias}, lock version {lockVersion}). Submitting now reuses the same bid record.</p>}
                {status === 'SUBMITTED' && app && <p className="hint">Already submitted as v{app.version}. Resubmitting before the deadline creates a new version on the same bid record and supersedes the earlier working version.</p>}
              </>
            )}
          </Card>

          {reviewing && (
            <div className="fixed inset-0 z-50 bg-ink/40 flex items-end md:items-center justify-center p-0 md:p-4" role="dialog" aria-modal="true" aria-label="Review and submit bid">
              <div className="bg-sheet w-full md:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-lg md:rounded-lg p-5 shadow-xl">
                <h2 className="text-lg font-semibold">Review before submitting</h2>
                <p className="text-sm text-muted mt-1">Once submitted, the bid counts under alias <span className="font-mono">{app?.alias ?? 'generated on save'}</span>. You can withdraw or resubmit before {fmtIST(r.closeAt)}.</p>
                <div className="mt-3 space-y-2 text-sm">
                  {TECH_FIELDS.map((tf) => <div key={tf.key}><p className="kicker">{tf.label}</p><p className="whitespace-pre-wrap">{(tech[tf.key] ?? '').trim() || <span className="text-red-text">Missing</span>}</p></div>)}
                  <p className="text-[13px] text-muted">Evidence attachments: {evidence.length} technical, {identity.length} identity · Declarations: {allDecl ? 'all confirmed' : 'incomplete'}.</p>
                </div>
                {err ? <div className="mt-2"><ErrorPanel error={err} /></div> : null}
                <div className="flex flex-wrap gap-2 mt-4">
                  <ActionButton busy={busy} disabled={missingTech.length > 0 || !allDecl || !d.canSubmit} onClick={submit}>Submit final bid</ActionButton>
                  <ActionButton variant="secondary" onClick={() => setReviewing(false)}>Back to edit</ActionButton>
                </div>
                {(missingTech.length > 0 || !allDecl) && <p className="err mt-2">Complete every technical field and declaration before submitting.</p>}
              </div>
            </div>
          )}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24">
          <Card>
            <h2 className="font-semibold">Round terms</h2>
            <div className="mt-2"><KeyValue rows={[
              { label: 'Round', value: <span className="font-mono">{r.code} v{r.version}</span> },
              { label: 'Closes', value: fmtIST(r.closeAt) },
              { label: 'Ceiling', value: formatINR(r.budgetPaise) },
              { label: 'Trial', value: `${r.trialDays} days from ${fmtIST(r.trialStartAt)}` },
              { label: 'Target', value: r.measurementMode === 'REVIEWED_METRIC' && r.metric ? `${r.metric.operator} ${r.metric.target} ${r.metric.unit}` : `≥ ${r.targetPercent}%` },
              { label: 'Weights', value: `Quality ${r.weights?.quality} · Rollout ${r.weights?.rollout} · Cost value ${r.weights?.costValue}` },
              { label: 'Your route', value: d.invitation ? 'Invited (same form and rubric)' : 'Open public call' }
            ]} /></div>
            {d.invitation && d.invitation.status === 'INVITED' && open && <div className="flex flex-wrap gap-2 mt-3"><ActionButton variant="secondary" className="btn-sm" onClick={() => respondInvite(true)}>Accept invitation</ActionButton><ActionButton variant="ghost" className="btn-sm" onClick={() => respondInvite(false)}>Decline</ActionButton></div>}
          </Card>
          {app && (
            <Card>
              <h2 className="font-semibold text-sm">Current record</h2>
              <p className="text-sm mt-1"><StatusBadge value={app.status} /></p>
              <p className="text-[13px] text-muted mt-1">Alias <span className="font-mono">{app.alias}</span> · v{app.version}{app.receiptNumber ? <> · receipt <span className="font-mono">{app.receiptNumber}</span></> : ''}</p>
              <Link to={`/startup/applications/${app.id}`} className="link text-sm inline-block mt-2">Open application detail →</Link>
            </Card>
          )}
          <Card><h2 className="font-semibold text-sm">Need help?</h2><p className="text-[13px] text-muted mt-1">A draft is never counted. If something goes wrong with an upload, your saved draft stays on the server. <Link to="/help" className="link">Read help</Link>.</p></Card>
        </aside>
      </div>
    </div>
  );
}

export function StartupPilotsPage() {
  const q = useQuery<{ pilots: any[] }>({ queryKey: ['startup', 'pilots'], queryFn: () => api('/api/v1/startup/pilots') });
  return (
    <div>
      <PageHeader kicker="Your pilots" title="Awarded trials" description="Open a pilot to see the agreement, milestones, evidence, obligations owed by your team, and the separate finance and expansion answers." />
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.pilots ?? []).length === 0 ? <EmptyState title="No pilots yet" action={<Link to="/startup/applications" className="btn-secondary btn-sm">View applications</Link>}>A pilot is created only when a department records Select for pilot after evaluation.</EmptyState> : (
        <div className="space-y-3">{q.data!.pilots.map((p) => (
          <Card key={p.id}><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{p.code}</span><StatusBadge value={p.status} /></div><h2 className="font-serif text-xl mt-1">{p.title}</h2><p className="text-sm text-muted mt-1">{p.departmentName} · {formatINR(p.amountPaise)} · {fmtIST(p.startAt, 'd MMM yyyy')} – {fmtIST(p.endAt, 'd MMM yyyy')}</p><p className="text-[13px] text-muted mt-1">Milestones: {(p.milestones ?? []).map((m: any) => `${m.key} ${humanise(m.status)}`).join(' · ')}</p></div><Link to={`/pilots/${p.id}`} className="btn-primary btn-sm">Open pilot <ArrowRight size={14} aria-hidden="true" /></Link></div></Card>
        ))}</div>
      )}
    </div>
  );
}

export function StartupPaymentsPage() {
  const q = useQuery<{ payments: any[]; note: string }>({ queryKey: ['startup', 'payments'], queryFn: () => api('/api/v1/startup/payments') });
  return (
    <div>
      <PageHeader kicker="Payments" title="Simulated payment timeline" description="All payments are simulated records. No money moves and no bank integration exists. Approval for processing is not a payment." />
      {q.data?.note && <Notice kind="info">{q.data.note}</Notice>}
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.payments ?? []).length === 0 ? <EmptyState title="No finance review exists yet" action={<Link to="/startup/pilots" className="btn-secondary btn-sm">View pilots</Link>}>Finance can review a milestone only after an independent validator signs the current passing result and the milestone certificate is accepted.</EmptyState> : (
        <div className="space-y-4 mt-3">
          {q.data!.payments.map((p) => (
            <Card key={p.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{p.pilotCode} · {p.milestoneKey}</span><StatusBadge value={p.status} /></div><h2 className="font-semibold mt-1">{p.pilotTitle} — {p.milestoneTitle}</h2><p className="text-sm text-muted mt-1">Amount {formatINR(p.amountPaise)} · due {p.dueAt ? fmtIST(p.dueAt) : 'not set'} · queued {fmtIST(p.createdAt)}</p></div>
                <Link to={`/pilots/${p.pilotId}/finance`} className="btn-secondary btn-sm">Open finance details</Link>
              </div>
              {p.settlement && <p className="text-sm mt-2 bg-green-bg text-teal rounded px-3 py-2">Simulated settlement recorded: <span className="font-mono">{p.settlement.reference}</span> at {fmtIST(p.settlement.at)}. No funds moved.</p>}
              <ol className="mt-3 space-y-2">{(p.timeline ?? []).map((t: any, i: number) => <li key={i} className="text-sm border-l-2 border-rule pl-3"><p className="font-medium">{t.label}</p><p className="text-[12px] text-muted">{fmtIST(t.at)} · {t.reason}</p></li>)}</ol>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export { StartupMark, Upload, downloadFile };
