import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile, errorMessage } from '../lib/api';
import { fmtIST, humanise, relativeAge } from '../lib/format';
import { ActionButton, Card, Checkbox, EmptyState, ErrorPanel, Field, Input, KeyValue, LoadingBlock, Notice, PageHeader, Section, Select, StatusBadge, Textarea } from '../components/ui';

const VERIFY_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'SUSPENDED'];

export function AdminVerificationsPage() {
  const [sp, setSp] = useSearchParams();
  const filters = { type: sp.get('type') ?? '', status: sp.get('status') ?? '', age: sp.get('age') ?? 'any', page: sp.get('page') ?? '1' };
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => { if (v && v !== 'any' && !(k === 'page' && v === '1')) query.set(k, v); });
  const q = useQuery<{ items: any[]; total: number; page: number; pageSize: number }>({ queryKey: ['admin', 'verifications', query.toString()], queryFn: () => api(`/api/v1/admin/verifications?${query.toString()}`), placeholderData: (prev) => prev });
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => { if (!v || v === 'any' || (k === 'page' && v === '1')) next.delete(k); else next.set(k, v); });
    if (!('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  return (
    <div>
      <PageHeader kicker="Platform administration" title="Account verification queue" description="Independent review of department officer and startup requests. Reviewers verify identity, role, authority and official contact; they never select winners, sign milestones or move money." />
      <div className="grid sm:grid-cols-4 gap-3 mb-5">
        <Field label="Request type" htmlFor="av-type"><Select id="av-type" value={filters.type} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option><option value="DEPARTMENT_OFFICER">Department officer</option><option value="STARTUP">Startup</option></Select></Field>
        <Field label="Status" htmlFor="av-status"><Select id="av-status" value={filters.status} onChange={(e) => set({ status: e.target.value })}><option value="">Open and decided</option>{VERIFY_STATUSES.map((s) => <option key={s} value={s}>{humanise(s)}</option>)}</Select></Field>
        <Field label="Age" htmlFor="av-age"><Select id="av-age" value={filters.age} onChange={(e) => set({ age: e.target.value })}><option value="any">Any age</option><option value="over2">Over 2 days</option><option value="over7">Over 7 days</option></Select></Field>
        <div className="self-end flex gap-2"><ActionButton variant="secondary" busy={q.isFetching} onClick={() => q.refetch()}>Refresh</ActionButton><ActionButton variant="ghost" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Reset filters</ActionButton></div>
      </div>
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="sheet overflow-x-auto">
          <table className="table-base min-w-[760px]">
            <thead><tr><th>Case</th><th>Applicant</th><th>Request</th><th>Submitted</th><th>Status</th><th>Version</th><th></th></tr></thead>
            <tbody>
              {q.data!.items.map((r) => (
                <tr key={r.id}>
                  <td className="font-mono text-[12px]">{r.caseNumber ?? '—'}</td>
                  <td><p className="font-medium">{r.applicantName}</p><p className="text-[12px] text-muted break-all">{r.applicantEmail}</p></td>
                  <td><p>{r.type === 'STARTUP' ? 'Startup review' : 'Department officer'}</p><p className="text-[12px] text-muted">{r.organisationName}</p>{(r.materialChange || r.version > 1) && ['SUBMITTED', 'IN_REVIEW'].includes(r.status) && <span className="status-pending mt-1">Material change · re-review</span>}</td>
                  <td className="whitespace-nowrap">{fmtIST(r.submittedAt, 'd MMM yyyy')}<p className="text-[12px] text-muted">{relativeAge(r.submittedAt)}</p></td>
                  <td><StatusBadge value={r.status} /></td>
                  <td className="tnum">v{r.version}</td>
                  <td><Link to={`/admin/verifications/${r.id}`} className="link">{['SUBMITTED', 'IN_REVIEW'].includes(r.status) ? 'Review' : 'View'} →</Link></td>
                </tr>
              ))}
              {q.data!.items.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted">No requests match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && <div className="flex items-center justify-center gap-3 mt-5"><ActionButton variant="secondary" className="btn-sm" disabled={Number(filters.page) <= 1} onClick={() => set({ page: String(Number(filters.page) - 1) })}>Previous</ActionButton><span className="text-sm text-muted tnum">Page {filters.page} of {pages}</span><ActionButton variant="secondary" className="btn-sm" disabled={Number(filters.page) >= pages} onClick={() => set({ page: String(Number(filters.page) + 1) })}>Next</ActionButton></div>}
    </div>
  );
}

export function AdminVerificationDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['admin', 'verification', id], queryFn: () => api(`/api/v1/admin/verifications/${id}`) });
  const [decision, setDecision] = useState<'APPROVE' | 'CHANGES_REQUESTED' | 'REJECT'>('APPROVE');
  const [method, setMethod] = useState('Independent callback to official contact');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [publicReason, setPublicReason] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [corrections, setCorrections] = useState('');
  const [checklist, setChecklist] = useState({ identity: false, role: false, authority: false, officialContact: false, fieldReadiness: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => { setFlash(null); setErr(null); }, [id]);
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const r = d.request;
  const canDecide = ['SUBMITTED', 'IN_REVIEW'].includes(r.status);
  const submit = async () => {
    setBusy(true); setErr(null); setFlash(null);
    try {
      await api(`/api/v1/admin/verifications/${r.id}/decide`, {
        body: {
          decision, method, evidenceRef, publicReason, internalNote, expectedVersion: r.lockVersion,
          checklist: decision === 'APPROVE' ? { identity: checklist.identity, role: checklist.role, authority: checklist.authority, officialContact: checklist.officialContact, ...(r.type === 'STARTUP' ? { fieldReadiness: checklist.fieldReadiness } : {}) } : undefined,
          requestedCorrections: decision === 'APPROVE' ? [] : corrections.split('\n').map((s) => s.trim()).filter(Boolean)
        }
      });
      setFlash(`Decision recorded: ${humanise(decision)}.`);
      await q.refetch();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['admin', 'verifications'] }),
        qc.invalidateQueries({ queryKey: ['admin', 'organisations'] }),
        qc.invalidateQueries({ queryKey: ['notifications-unread'] })
      ]);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/admin/verifications" className="link">Verification queue</Link> / {r.caseNumber ?? 'Case'}</nav>
      <PageHeader kicker={`Account review · v${r.version}`} title={`${r.type === 'STARTUP' ? 'Startup review' : 'Department officer request'} · ${d.applicant.name}`} description={<span className="break-all">{d.applicant.email} · email {d.applicant.emailVerified ? 'confirmed' : 'not confirmed'} · submitted {r.submittedAt ? fmtIST(r.submittedAt) : 'not yet'}</span>} actions={<StatusBadge value={r.status} />} />
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
        <div className="space-y-6 min-w-0">
          {d.duplicateWarnings?.length > 0 && <Notice kind="warn"><p className="font-medium">Duplicate and policy warnings</p><ul className="list-disc pl-5 mt-1">{d.duplicateWarnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul></Notice>}
          <Section title="Application">
            <Card><KeyValue rows={r.type === 'STARTUP' ? [
              { label: 'Representative', value: r.data?.representativeName },
              { label: 'Organisation', value: r.data?.organisationName },
              { label: 'Location', value: [r.data?.operatingLocation, r.data?.district, r.data?.state].filter(Boolean).join(', ') },
              { label: 'Sector', value: r.data?.sector },
              { label: 'Capability tags', value: (r.data?.capabilityTags ?? []).join(', ') },
              { label: 'Turnover entered', value: `₹${r.data?.turnoverLakh ?? 0} lakh · ${r.data?.turnoverPeriod ?? ''}` },
              { label: 'Years operating', value: r.data?.yearsOperating },
              { label: 'Recognition reference', value: r.data?.recognitionReference || 'None entered' },
              { label: 'Directory opt-in', value: r.data?.directoryOptIn ? 'Yes' : 'No' },
              { label: 'Contact permission', value: r.data?.contactPermission ? 'Yes' : 'No' },
              { label: 'Product summary', value: r.data?.productSummary },
              { label: 'Readiness evidence', value: r.data?.readinessEvidence }
            ] : [
              { label: 'Full name', value: r.data?.fullName },
              { label: 'Work email', value: r.data?.workEmail },
              { label: 'State / district', value: `${r.data?.state ?? ''} / ${r.data?.district ?? ''}` },
              { label: 'Requested department', value: d.organisation?.name ?? r.data?.proposedDepartmentName ?? '—' },
              { label: 'Official unit', value: r.data?.officialUnit },
              { label: 'Designation', value: r.data?.designation },
              { label: 'Office reference', value: r.data?.officeReference },
              { label: 'Reason for access', value: r.data?.reasonForAccess },
              { label: 'Authorisation method', value: humanise(r.data?.authorisationMethod) },
              { label: 'Named sponsor', value: [r.data?.sponsorName, r.data?.sponsorEmail, r.data?.sponsorDesignation].filter(Boolean).join(' · ') || '—' }
            ]} /></Card>
          </Section>
          {d.domainResult && (
            <Section title="Email domain check">
              <Card><KeyValue rows={[
                { label: 'Domain', value: d.domainResult.domain },
                { label: 'Recognised configured domain', value: d.domainResult.recognisedDomain ?? 'None' },
                { label: 'Suggested department', value: d.domainResult.suggestsDepartment?.name ?? 'None' },
                { label: 'Enhanced manual checks', value: d.domainResult.enhancedManualChecks ? 'Required' : 'Not required by domain alone' },
                { label: 'Explanation', value: d.domainResult.explanation }
              ]} /><p className="text-[13px] text-muted mt-3">A matching domain only suggests a department. It never grants authority.</p></Card>
            </Section>
          )}
          {d.profile && (
            <Section title="Startup profile facts">
              <Card><KeyValue rows={[
                { label: 'Tags', value: (d.profile.tags ?? []).join(', ') },
                { label: 'Sector', value: d.profile.sector },
                { label: 'Turnover (₹ lakh)', value: d.profile.turnoverLakh },
                { label: 'Years operating', value: d.profile.yearsOperating },
                { label: 'Current field ready', value: d.profile.fieldReady ? 'Yes' : 'No' },
                { label: 'Directory opt-in', value: d.profile.consentedDirectory ? 'Yes' : 'No' }
              ]} /></Card>
            </Section>
          )}
          <Section title="Private supporting documents">
            {d.files?.length ? (
              <ul className="sheet divide-y divide-rule">{d.files.map((f: any) => (
                <li key={f.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div><p className="font-medium">{f.name}</p><p className="text-[12px] text-muted">{f.mime} · {(f.size / 1024).toFixed(1)} KB · sha256 <span className="font-mono">{String(f.sha256).slice(0, 12)}…</span> · scan: {humanise(f.scanStatus)}</p></div>
                  <ActionButton variant="secondary" className="btn-sm" onClick={() => downloadFile(`/api/v1/files/${f.id}`, f.name)}>Download private copy</ActionButton>
                </li>
              ))}</ul>
            ) : <p className="text-sm text-muted">No supporting document attached to this request.</p>}
            <p className="text-[12px] text-muted mt-2">Documents are served only after a server-side permission check. Labelled synthetic fixtures are used in the demo; real unscanned uploads would be quarantined when scanning is unavailable.</p>
          </Section>
          {(r.priorVersions?.length > 0 || r.decisionHistory?.length > 0) && (
            <Section title="Previous versions and decisions">
              <div className="space-y-2">
                {r.priorVersions?.map((v: any, i: number) => <Card key={i}><p className="text-sm font-medium">Version {v.version} · {humanise(v.status)}</p><p className="text-[13px] text-muted">Submitted {v.submittedAt ? fmtIST(v.submittedAt) : '—'} · organisation: {v.data?.organisationName ?? v.data?.proposedDepartmentName ?? '—'}</p></Card>)}
                {r.decisionHistory?.map((x: any, i: number) => <Card key={`d${i}`}><p className="text-sm font-medium">{humanise(x.decision)} · v{x.version} · {fmtIST(x.decidedAt)}</p><p className="text-[13px] mt-1">{x.publicReason}</p>{x.internalNote && <p className="text-[12px] text-muted mt-1">Internal: {x.internalNote}</p>}<p className="text-[12px] text-muted mt-1">Method: {x.method} · Evidence: {x.evidenceRef} · Reviewer: {x.reviewerName}</p></Card>)}
              </div>
            </Section>
          )}
          {r.publicReason && !canDecide && <Notice kind="info">Recorded public reason: {r.publicReason}</Notice>}
        </div>

        <aside className="lg:sticky lg:top-24 space-y-4">
          <Card>
            <h2 className="font-semibold">Independent decision</h2>
            {!canDecide ? <p className="text-sm text-muted mt-2">This request is {humanise(r.status).toLowerCase()} and cannot be decided again in this state. {r.type === 'STARTUP' ? 'A material identity change needs a fresh reviewed request.' : ''}</p> : (
              <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                <Field label="Decision" htmlFor="dec-decision">
                  <Select id="dec-decision" value={decision} onChange={(e) => setDecision(e.target.value as any)}>
                    <option value="APPROVE">Approve</option>
                    <option value="CHANGES_REQUESTED">Request changes</option>
                    <option value="REJECT">Reject</option>
                  </Select>
                </Field>
                {decision === 'APPROVE' && (
                  <fieldset className="space-y-2">
                    <legend className="label">Independent confirmations</legend>
                    {[
                      ['identity', 'Identity and contact details confirmed'],
                      ['role', 'Role and designation confirmed with the organisation'],
                      ['authority', 'Authority to request access confirmed (letter or named sponsor)'],
                      ['officialContact', 'Official contact checked through an independent channel'],
                      ...(r.type === 'STARTUP' ? [['fieldReadiness', 'Ready for a field trial (field readiness)']] : [])
                    ].map(([k, label]) => <Checkbox key={k} label={label} checked={(checklist as any)[k]} onChange={(v) => setChecklist((p) => ({ ...p, [k]: v }))} />)}
                  </fieldset>
                )}
                {decision !== 'APPROVE' && (
                  <Field label="Requested corrections (one per line)" htmlFor="dec-corrections"><Textarea id="dec-corrections" value={corrections} onChange={(e) => setCorrections(e.target.value)} placeholder="Explain exactly what the applicant must correct" /></Field>
                )}
                <Field label="Review method" htmlFor="dec-method"><Input id="dec-method" value={method} onChange={(e) => setMethod(e.target.value)} /></Field>
                <Field label="Evidence reference" htmlFor="dec-evidence" hint="e.g. synthetic letter ref or callback note reference."><Input id="dec-evidence" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} /></Field>
                <Field label="Public reason (shown to applicant)" htmlFor="dec-public"><Textarea id="dec-public" value={publicReason} onChange={(e) => setPublicReason(e.target.value)} /></Field>
                <Field label="Internal note (never shown to applicant)" htmlFor="dec-internal"><Textarea id="dec-internal" value={internalNote} onChange={(e) => setInternalNote(e.target.value)} /></Field>
                <p className="text-[12px] text-muted">Stale actions fail: this decision is checked against request version {r.lockVersion}. Approval atomically creates the scoped membership and audit event. You cannot approve your own request or your own organisation’s affiliation.</p>
                <ActionButton type="submit" busy={busy} className="w-full">{decision === 'APPROVE' ? 'Record approval' : decision === 'CHANGES_REQUESTED' ? 'Request corrections' : 'Record rejection'}</ActionButton>
              </form>
            )}
          </Card>
          <Card>
            <h2 className="font-semibold text-sm">Checklist reference</h2>
            <ul className="mt-2 space-y-1.5 text-[13px] text-muted">{(d.checklistItems ?? []).map((c: any) => <li key={c.key}>· {c.label}</li>)}</ul>
            <p className="text-[12px] text-muted mt-2">Never display “Government certified” or “DPIIT verified”. Approval records a human internal decision in this prototype.</p>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export function AdminOrganisationsPage() {
  const qc = useQueryClient();
  const q = useQuery<{ organisations: any[] }>({ queryKey: ['admin', 'organisations'], queryFn: () => api('/api/v1/admin/organisations') });
  const [err, setErr] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const act = async (id: string, status: 'ACTIVE' | 'SUSPENDED') => {
    setErr(null); setFlash(null);
    try {
      await api(`/api/v1/admin/organisations/${id}/status`, { body: { status, reason: reasons[id] || 'Recorded by platform administrator' } });
      setFlash(`Organisation set to ${humanise(status)}. Suspension revokes member sessions immediately.`);
      await q.refetch();
    } catch (e) { setErr(e); }
  };
  return (
    <div>
      <PageHeader kicker="Platform administration" title="Organisations" description="Verifiable organisation records. Only operator-approved organisations can hold active officers; suspension denies subsequent reads and writes immediately." />
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="space-y-3">
          {q.data!.organisations.map((o) => (
            <Card key={o.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{o.name}</h2><StatusBadge value={o.status} /><span className="status-neutral">{humanise(o.type)}</span></div>
                  <p className="text-[13px] text-muted mt-1">{[o.district, o.state].filter(Boolean).join(', ') || 'Location not set'}{o.domain ? ` · domain ${o.domain}` : ''} · created {fmtIST(o.createdAt, 'd MMM yyyy')}</p>
                  {o.profile && <p className="text-[13px] text-muted mt-1">Startup profile: identity reviewed {o.profile.identityReviewed ? 'yes' : 'no'} · field ready {o.profile.fieldReady ? 'yes' : 'no'} · tags {(o.profile.tags ?? []).join(', ') || '—'}</p>}
                  <p className="text-[13px] text-muted mt-1">Memberships: {o.members?.length ? o.members.map((m: any) => `${humanise(m.role)} (${humanise(m.status)})`).join(' · ') : 'none'}</p>
                </div>
                {o.status !== 'DRAFT' && (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Reason" htmlFor={`org-${o.id}`}><Input id={`org-${o.id}`} value={reasons[o.id] ?? ''} onChange={(e) => setReasons((p) => ({ ...p, [o.id]: e.target.value }))} placeholder="Reason for status change" /></Field>
                    {o.status === 'ACTIVE' ? <ActionButton variant="danger" className="btn-sm" onClick={() => act(o.id, 'SUSPENDED')}>Suspend</ActionButton> : <ActionButton variant="secondary" className="btn-sm" onClick={() => act(o.id, 'ACTIVE')}>Reinstate</ActionButton>}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminPeoplePage() {
  const q = useQuery<{ people: any[] }>({ queryKey: ['admin', 'people'], queryFn: () => api('/api/v1/admin/people') });
  const [err, setErr] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Record<string, string>>({});
  const act = async (membershipId: string, reinstate: boolean) => {
    setErr(null); setFlash(null);
    try {
      await api(`/api/v1/admin/memberships/${membershipId}/suspend`, { body: { reinstate, reason: reason[membershipId] || (reinstate ? 'Reinstatement recorded after independent review' : 'Suspended by platform administrator'), reviewNote: reinstate ? (review[membershipId] || 'Independent review completed') : '' } });
      setFlash(reinstate ? 'Membership reinstated.' : 'Membership suspended and sessions revoked.');
      await q.refetch();
    } catch (e) { setErr(e); }
  };
  return (
    <div>
      <PageHeader kicker="Platform administration" title="People and memberships" description="Every person, their scoped memberships and account facts. The platform administrator never gets blanket rights to read bids, sign milestones, select winners or move money." />
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="sheet overflow-x-auto">
          <table className="table-base min-w-[900px]">
            <thead><tr><th>Person</th><th>Account</th><th>Memberships</th><th>Actions</th></tr></thead>
            <tbody>
              {q.data!.people.map((p) => (
                <tr key={p.id}>
                  <td><p className="font-medium">{p.name}</p><p className="text-[12px] text-muted break-all">{p.email}</p>{p.platformAdmin && <span className="status-neutral mt-1">Platform admin</span>}</td>
                  <td><StatusBadge value={p.status} /><p className="text-[12px] text-muted mt-1">{p.emailVerified ? 'Email confirmed' : 'Email not confirmed'}</p></td>
                  <td>
                    <ul className="space-y-2">
                      {(p.memberships ?? []).map((m: any) => (
                        <li key={m.id} className="border border-rule rounded p-2 text-[13px]">
                          <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{m.organisationName || m.organisationId}</span><StatusBadge value={m.status} /><span className="text-muted">{humanise(m.role)}</span></div>
                          <div className="flex flex-wrap gap-2 mt-1.5">
                            <Input aria-label={`Reason for ${m.organisationName}`} placeholder="Reason" value={reason[m.id] ?? ''} onChange={(e) => setReason((x) => ({ ...x, [m.id]: e.target.value }))} className="max-w-[220px] !min-h-[36px] !py-1 text-[13px]" />
                            {m.status === 'SUSPENDED' && <Input aria-label="Reinstatement review note" placeholder="Review note" value={review[m.id] ?? ''} onChange={(e) => setReview((x) => ({ ...x, [m.id]: e.target.value }))} className="max-w-[180px] !min-h-[36px] !py-1 text-[13px]" />}
                            {m.status === 'ACTIVE' ? <ActionButton variant="danger" className="btn-sm" onClick={() => act(m.id, false)}>Suspend</ActionButton> : m.status === 'SUSPENDED' ? <ActionButton variant="secondary" className="btn-sm" onClick={() => act(m.id, true)}>Reinstate</ActionButton> : null}
                          </div>
                        </li>
                      ))}
                      {(p.memberships ?? []).length === 0 && <span className="text-muted text-[13px]">No membership yet</span>}
                    </ul>
                  </td>
                  <td className="text-[12px] text-muted">Joined {fmtIST(p.createdAt, 'd MMM yyyy')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AdminInvitationsPage() {
  const qc = useQueryClient();
  const q = useQuery<{ invitations: any[] }>({ queryKey: ['admin', 'invitations'], queryFn: () => api('/api/v1/admin/invitations') });
  const orgs = useQuery<{ organisations: any[] }>({ queryKey: ['admin', 'organisations'], queryFn: () => api('/api/v1/admin/organisations') });
  const [email, setEmail] = useState(''); const [role, setRole] = useState('EXPERT'); const [organisationId, setOrganisationId] = useState(''); const [days, setDays] = useState('7');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [flash, setFlash] = useState<string | null>(null);
  const activeDepts = (orgs.data?.organisations ?? []).filter((o) => o.type === 'DEPARTMENT' && o.status === 'ACTIVE');
  const invite = async () => {
    setBusy(true); setErr(null); setFlash(null);
    try {
      await api('/api/v1/admin/invitations', { body: { email, role, organisationId, expiresInDays: Number(days) || 7 } });
      setFlash('Invitation created. The single-use link is in the local mail catcher; no link is shown here.');
      setEmail(''); await q.refetch();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHeader kicker="Platform administration" title="Reviewer invitations" description="One-time, email-bound, expiring invitations for experts, validators, finance reviewers and additional officers. Acceptance activates only the scoped membership named on the invitation." />
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}
      <div className="grid lg:grid-cols-[380px_1fr] gap-6 items-start">
        <Card>
          <h2 className="font-semibold">Create invitation</h2>
          <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); invite(); }}>
            <Field label="Email address" htmlFor="inv-email"><Input id="inv-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Role" htmlFor="inv-role"><Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value)}><option value="EXPERT">Expert evaluator</option><option value="VALIDATOR">Independent validator</option><option value="FINANCE">Finance reviewer</option><option value="OFFICER">Department officer</option></Select></Field>
            <Field label="Department organisation" htmlFor="inv-org"><Select id="inv-org" required value={organisationId} onChange={(e) => setOrganisationId(e.target.value)}><option value="">Select an active department</option>{activeDepts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
            <Field label="Expires in (days)" htmlFor="inv-days"><Input id="inv-days" type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} /></Field>
            <ActionButton type="submit" busy={busy} className="w-full">Create invitation</ActionButton>
            {activeDepts.length === 0 && <p className="hint">No active department organisation yet. Approve a department officer request first.</p>}
          </form>
        </Card>
        <div>
          {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (
            <div className="sheet overflow-x-auto">
              <table className="table-base min-w-[640px]">
                <thead><tr><th>Email</th><th>Role</th><th>Department</th><th>Expires</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {q.data!.invitations.map((i) => (
                    <tr key={i.id}>
                      <td className="break-all">{i.email}</td><td>{humanise(i.role)}</td><td>{i.organisationName}</td><td className="whitespace-nowrap">{fmtIST(i.expiresAt, 'd MMM yyyy')}</td><td><StatusBadge value={i.status} /></td>
                      <td>{i.status === 'PENDING' && <ActionButton variant="secondary" className="btn-sm" onClick={async () => { await api(`/api/v1/admin/invitations/${i.id}/revoke`, { body: {} }); q.refetch(); }}>Revoke</ActionButton>}</td>
                    </tr>
                  ))}
                  {q.data!.invitations.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted">No invitations yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminAuditPage() {
  const [sp, setSp] = useSearchParams();
  const filters = { entityType: sp.get('entityType') ?? '', action: sp.get('action') ?? '', organisationId: sp.get('organisationId') ?? '', page: sp.get('page') ?? '1' };
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => { if (v && !(k === 'page' && v === '1')) query.set(k, v); });
  const q = useQuery<{ events: any[]; total: number; page: number; pageSize: number }>({ queryKey: ['admin', 'audit', query.toString()], queryFn: () => api(`/api/v1/admin/audit?${query.toString()}`), placeholderData: (prev) => prev });
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => { if (!v || (k === 'page' && v === '1')) next.delete(k); else next.set(k, v); });
    if (!('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  return (
    <div>
      <PageHeader kicker="Platform administration" title="Scoped audit history" description="Audit events are append-only records. Platform administrators see scoped platform history, not private bid substance, review marks or raw evidence. Secrets and private raw content are omitted." />
      <div className="grid sm:grid-cols-4 gap-3 mb-5 items-end">
        <Field label="Entity type" htmlFor="au-et"><Input id="au-et" value={filters.entityType} onChange={(e) => set({ entityType: e.target.value })} placeholder="VerificationRequest, Membership…" /></Field>
        <Field label="Action" htmlFor="au-action"><Input id="au-action" value={filters.action} onChange={(e) => set({ action: e.target.value })} placeholder="VERIFICATION_APPROVED" /></Field>
        <Field label="Organisation ID" htmlFor="au-org"><Input id="au-org" value={filters.organisationId} onChange={(e) => set({ organisationId: e.target.value })} placeholder="Mongo ObjectId" /></Field>
        <ActionButton variant="secondary" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Reset filters</ActionButton>
      </div>
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="sheet overflow-x-auto">
          <table className="table-base min-w-[860px]">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Transition</th><th>Reason / version</th></tr></thead>
            <tbody>
              {q.data!.events.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap">{fmtIST(e.at)}</td>
                  <td><p>{e.actorName || 'System'}</p><p className="text-[12px] text-muted">{e.actorRole}</p></td>
                  <td className="font-mono text-[12px]">{e.action}</td>
                  <td><p>{e.entityType}</p><p className="font-mono text-[11px] text-muted">{e.entityId}</p></td>
                  <td className="text-[13px]">{[e.beforeStatus, e.afterStatus].filter(Boolean).map(humanise).join(' → ') || '—'}</td>
                  <td className="text-[13px]"><p>{e.reason || '—'}</p>{e.versions && <p className="text-[11px] text-muted font-mono mt-1 break-all">{JSON.stringify(e.versions)}</p>}</td>
                </tr>
              ))}
              {q.data!.events.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted">No audit events match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && <div className="flex items-center justify-center gap-3 mt-5"><ActionButton variant="secondary" className="btn-sm" disabled={Number(filters.page) <= 1} onClick={() => set({ page: String(Number(filters.page) - 1) })}>Previous</ActionButton><span className="text-sm text-muted tnum">Page {filters.page} of {pages}</span><ActionButton variant="secondary" className="btn-sm" disabled={Number(filters.page) >= pages} onClick={() => set({ page: String(Number(filters.page) + 1) })}>Next</ActionButton></div>}
    </div>
  );
}
