import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ShieldAlert } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { fmtIST, formatINR, formatNumber, humanise } from '../lib/format';
import { ActionButton, Card, Checkbox, EmptyState, ErrorPanel, Field, KeyValue, LoadingBlock, Notice, PageHeader, StatusBadge, Textarea } from '../components/ui';

export function ValidatorQueuePage() {
  const q = useQuery<{ assignments: any[] }>({ queryKey: ['validator', 'queue'], queryFn: () => api('/api/v1/validator') });
  return (
    <div>
      <PageHeader kicker="Independent validator" title="Validation queue" description="You check that evidence is complete, consistent and genuinely able to support the milestone result. You do not run the assessment; you sign off, return or dispute it after declaring any conflict." />
      <Notice kind="info">Materials stay locked until you declare any conflict. Sign-off is only possible on a current passing assessment that is ready for review. Signatures are simulated prototype records, not legally binding signatures.</Notice>
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.assignments ?? []).length === 0 ? <EmptyState title="No validation assignments yet">The department officer assigns an independent validator to a pilot. Independence is enforced on every action.</EmptyState> : (
        <div className="grid md:grid-cols-2 gap-4 mt-4">
          {q.data!.assignments.map((a) => (
            <Card key={a.id}>
              <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{a.pilotCode} · {a.milestoneKey}</span><StatusBadge value={a.status} />{a.hasConflict && <span className="status-bad">Recused</span>}{a.needsValidation && <span className="status-pending">Needs validation</span>}{a.assessmentStatus && <StatusBadge value={a.assessmentStatus} />}</div>
              <h2 className="font-serif text-xl mt-1">{a.pilotTitle}</h2>
              <p className="text-sm text-muted mt-1">{a.milestoneTitle} · pilot {humanise(a.pilotStatus)}</p>
              <p className="text-[13px] text-muted mt-1">{a.materialsLocked ? (a.hasConflict ? 'You are recused from this case.' : 'Declare any conflict before opening materials.') : a.pass === true ? 'Current assessment passes and is ready for sign-off.' : a.pass === false ? 'Current assessment does not pass. You can return it or dispute the evidence.' : 'No assessment exists yet. You can open the case to view frozen terms.'}</p>
              <Link to={`/validator/reviews/${a.id}`} className="btn-secondary btn-sm mt-3">{a.materialsLocked && !a.hasConflict ? 'Declare conflict' : 'Open case'} <ArrowRight size={14} aria-hidden="true" /></Link>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function FlagsTable({ flags }: { flags: any[] }) {
  if (!flags?.length) return <p className="text-sm text-muted">No discrepancy flags in the current assessment.</p>;
  return (
    <div className="overflow-x-auto"><table className="table-base min-w-[560px]"><thead><tr><th>Pickup ID</th><th>Reason</th><th>Detail</th></tr></thead><tbody>{flags.map((f, i) => <tr key={i}><td className="font-mono text-[12px]">{f.pickupId ?? f.id ?? '—'}</td><td>{humanise(f.reason)}</td><td className="text-[13px] text-muted">{typeof f === 'object' ? (f.detail ?? f.note ?? Object.entries(f).filter(([k]) => !['pickupId', 'reason'].includes(k)).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')) : String(f)}</td></tr>)}</tbody></table></div>
  );
}

export function ValidatorCasePage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['validator', 'case', id], queryFn: () => api(`/api/v1/validator/reviews/${id}`), retry: false });
  const [showConflict, setShowConflict] = useState(false); const [conflictReason, setConflictReason] = useState('');
  const [decision, setDecision] = useState<'SIGN_OFF' | 'RETURN' | 'DISPUTE'>('SIGN_OFF');
  const [reason, setReason] = useState(''); const [fieldCheckNotes, setFieldCheckNotes] = useState(''); const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setMsg(null); setErr(null); setShowConflict(false); setConfirm(false); setReason(''); setFieldCheckNotes(''); setIdentityConfirmed(false); }, [id]);
  const d = q.data;
  const latestClaimVersion = d?.materials?.claims?.[d.materials.claims.length - 1]?.version;
  const current = d?.materials?.latestSubmission;

  const declare = async (hasConflict: boolean) => {
    setErr(null); setMsg(null);
    if (hasConflict && conflictReason.trim().length < 5) { setErr(new ApiError({ status: 422, code: 'REASON', message: 'Give a reason for the conflict (at least 5 characters).' })); return; }
    setBusy(true);
    try {
      await api(`/api/v1/validator/assignments/${id}/conflict`, { body: { hasConflict, reason: conflictReason.trim() || undefined } });
      setMsg(hasConflict ? 'Conflict declared. You are recused and materials stay hidden. The officer is notified.' : 'No-conflict declaration recorded. Review materials are now open.');
      setShowConflict(false); await q.refetch(); await qc.invalidateQueries({ queryKey: ['validator', 'queue'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const submit = async () => {
    if (!current) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await api(`/api/v1/assessments/${current.id}/validate`, {
        method: 'POST', idempotency: true,
        body: { decision, reason: reason.trim(), fieldCheckNotes: fieldCheckNotes.trim() || undefined, identityConfirmed: decision === 'SIGN_OFF' ? identityConfirmed : undefined, evidenceVersion: latestClaimVersion }
      });
      setMsg(decision === 'SIGN_OFF' ? `Signed off on evidence v${r.validation.evidenceVersion}. The milestone is marked met. Finance queues only when the accepted certificate is also present.` : decision === 'RETURN' ? 'Returned for correction. The startup can upload a corrected snapshot with a reason; finance is paused.' : 'Evidence disputed. A field-check obligation is created for a person to check underlying records; finance is paused.');
      setConfirm(false); await q.refetch(); await qc.invalidateQueries({ queryKey: ['validator', 'queue'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) {
    const e = q.error instanceof ApiError ? q.error : null;
    if (e?.status === 404) return <EmptyState title="Validation case not found" action={<Link to="/validator" className="btn-secondary">Back to queue</Link>}>Only your own assigned cases are available.</EmptyState>;
    return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  }
  if (!d) return null;
  const locked = d.locked; const m = d.materials;
  const conflictReasonError = err instanceof ApiError ? err.message : null;

  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/validator" className="link">Validation queue</Link> / {d.pilot.code}</nav>
      <PageHeader kicker={`${d.pilot.code} · ${d.milestone.key} · ${d.pilot.startupName}`} title={d.pilot.title} description="Frozen agreement terms, submitted evidence versions and the engine's unexplained-exception flags. A file match proves record consistency only; if the underlying records are disputed, record a field check." actions={<StatusBadge value={d.assignment.status} />} />
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="font-semibold">Frozen terms (agreement v{d.frozenTerms.agreementVersion} · {humanise(d.frozenTerms.agreementStatus)})</h2>
            <div className="mt-2"><KeyValue rows={[
              { label: 'Scope', value: d.frozenTerms.scope || '—' }, { label: 'Outcome', value: d.frozenTerms.outcome || '—' },
              { label: 'Targets', value: d.frozenTerms.targets || '—' }, { label: 'Allowed data', value: d.frozenTerms.allowedData || '—' },
              { label: 'Correction rights', value: d.frozenTerms.correctionRights || '—' }, { label: 'Dispute handling', value: d.frozenTerms.disputeHandling || '—' }
            ]} /></div>
            <p className="text-[13px] text-muted mt-2">Milestone: {d.milestone.title} · {formatINR(d.milestone.amountPaise)} · target {d.milestone.comparator} {d.milestone.target} {d.milestone.unit}{d.milestone.baseline !== null && d.milestone.baseline !== undefined ? ` from baseline ${d.milestone.baseline}` : ''}.</p>
            <p className="text-[13px] text-muted mt-1">Payment conditions: {d.milestone.paymentConditions || '—'} · Evidence requirements: {d.milestone.evidenceRequirements || '—'}</p>
          </Card>

          {locked ? (
            <Card>
              <h2 className="font-semibold flex items-center gap-2"><ShieldAlert size={17} className="text-amber-text" aria-hidden="true" /> {d.assignment.hasConflict ? 'You are recused from this case' : 'Declare any conflict before opening materials'}</h2>
              <p className="text-sm text-muted mt-1">{d.lockReason} Materials do not load and no decision is possible until this is resolved.</p>
              {d.assignment.hasConflict ? <Notice kind="warn">You declared a conflict{d.assignment.conflictReason ? `: ${d.assignment.conflictReason}` : ''}. The officer must assign another independent validator.</Notice> : (
                <>
                  {!showConflict ? (
                    <div className="flex flex-wrap gap-2 mt-3"><ActionButton busy={busy} onClick={() => declare(false)}>No conflict — open materials</ActionButton><ActionButton variant="secondary" onClick={() => setShowConflict(true)}>I have a conflict</ActionButton></div>
                  ) : (
                    <div className="mt-3 space-y-2">
                      <Field label="Describe the conflict" htmlFor="vc-reason" hint="At least 5 characters. Recorded in the audit trail and sent to the officer."><Textarea id="vc-reason" value={conflictReason} onChange={(e) => setConflictReason(e.target.value)} /></Field>
                      {conflictReasonError && <p className="err">{conflictReasonError}</p>}
                      <div className="flex flex-wrap gap-2"><ActionButton variant="danger" busy={busy} onClick={() => declare(true)}>Declare conflict and recuse</ActionButton><ActionButton variant="ghost" onClick={() => setShowConflict(false)}>Cancel</ActionButton></div>
                    </div>
                  )}
                </>
              )}
            </Card>
          ) : m && (
            <>
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><h2 className="font-semibold">Current assessment</h2><p className="text-sm text-muted mt-1">Current evidence version: {latestClaimVersion ?? '—'} · claims submitted: {m.claims?.length ?? 0}</p></div>
                  {current ? <div className="text-right"><StatusBadge value={current.status} /><p className="text-[12px] text-muted mt-1">{current.result?.pass ? 'Reported outcome: pass' : 'Reported outcome: does not pass'}</p></div> : <span className="status-neutral">No assessment yet</span>}
                </div>
                {current ? (
                  <>
                    <div className="mt-3"><KeyValue rows={[
                      { label: 'Mode', value: humanise(current.result?.mode ?? d.pilot.measureMode) },
                      { label: 'Matched', value: formatNumber(current.result?.matchedCount ?? 0) },
                      { label: 'Unmatched', value: formatNumber(current.result?.unmatchedCount ?? 0) },
                      { label: 'Duplicates', value: formatNumber(current.result?.duplicateCount ?? 0) },
                      { label: 'Target', value: d.pilot.measureMode === 'REVIEWED_METRIC' && d.pilot.metric ? `${d.pilot.metric.operator} ${d.pilot.metric.target} ${d.pilot.metric.unit}` : `≥ ${d.pilot.targetPercent}%` },
                      { label: 'Assessment created', value: fmtIST(current.createdAt) }
                    ]} /></div>
                    {current.result?.arithmetic && <p className="text-[13px] text-muted mt-2">Arithmetic: {humanise(current.result.arithmetic.pass ? 'consistent' : 'does not pass')}{typeof current.result.arithmetic.percent === 'number' ? ` · ${current.result.arithmetic.percent}% achieved` : ''}{current.result.arithmetic.expectedPercent !== undefined ? ` · expected ${current.result.arithmetic.expectedPercent}%` : ''}</p>}
                    {!current.result?.pass && <Notice kind="warn">The current assessment does not pass. Sign-off is disabled. You can return it for correction or dispute the evidence.</Notice>}
                  </>
                ) : <p className="text-sm text-muted mt-2">No assessment exists yet. The startup must upload a claim first. You can still inspect frozen terms and claim versions.</p>}
              </Card>

              <Card>
                <h2 className="font-semibold">Discrepancy flags in the current assessment</h2>
                <p className="text-sm text-muted mt-1">{m.sourceStatus?.notes}</p>
                {m.discrepancies ? (
                  <>
                    <p className="text-[13px] mt-2">Missing log: {m.discrepancies.missingLog} · Late: {m.discrepancies.late} · Unknown: {m.discrepancies.unknown} · Unmatched: {m.discrepancies.unmatched}</p>
                    <div className="mt-2"><FlagsTable flags={m.discrepancies.flags} /></div>
                  </>
                ) : <p className="text-sm text-muted mt-2">No current assessment.</p>}
              </Card>

              <Card>
                <h2 className="font-semibold">Source and evidence versions</h2>
                <div className="mt-2 grid sm:grid-cols-2 gap-3 text-sm">
                  <div className="border border-rule rounded p-3"><p className="kicker">Schedule (fixed)</p>{m.sourceStatus?.schedule ? <><p className="mt-1">v{m.sourceStatus.schedule.version} · {formatNumber(m.sourceStatus.schedule.rowCount)} rows · {m.sourceStatus.schedule.locked ? 'locked' : 'not locked'}</p><p className="text-[12px] text-muted mt-1 break-all">SHA-256 {m.sourceStatus.schedule.digest}</p><p className="text-[12px] text-muted">Uploaded {fmtIST(m.sourceStatus.schedule.uploadedAt)}</p></> : <p className="text-muted mt-1">Not uploaded</p>}</div>
                  <div className="border border-rule rounded p-3"><p className="kicker">Municipal log (versioned)</p>{m.sourceStatus?.municipalLogs ? <><p className="mt-1">v{m.sourceStatus.municipalLogs.version} · {formatNumber(m.sourceStatus.municipalLogs.rowCount)} rows</p><p className="text-[12px] text-muted mt-1 break-all">SHA-256 {m.sourceStatus.municipalLogs.digest}</p><p className="text-[12px] text-muted">Uploaded {fmtIST(m.sourceStatus.municipalLogs.uploadedAt)}</p></> : <p className="text-muted mt-1">Not uploaded</p>}</div>
                </div>
                {m.claims?.length > 0 && <div className="overflow-x-auto mt-3"><table className="table-base min-w-[520px]"><thead><tr><th>Claim</th><th>Uploaded</th><th>Rows</th><th>Digest</th><th>Reason</th></tr></thead><tbody>{m.claims.map((c: any) => <tr key={c.id}><td>v{c.version}</td><td>{fmtIST(c.uploadedAt)}</td><td className="tnum">{formatNumber(c.rowCount)}</td><td className="font-mono text-[11px] break-all">{c.digest}</td><td className="text-[13px]">{c.reason || '—'}</td></tr>)}</tbody></table></div>}
                {m.versions?.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-teal font-medium">Assessment version history ({m.versions.length})</summary><ul className="mt-2 space-y-1 text-[13px]">{m.versions.map((v: any) => <li key={v.assessmentId}>{fmtIST(v.createdAt)} · {humanise(v.status)}{v.isCurrent ? ' (current)' : ''} · outcome {v.result?.pass ? 'pass' : 'not pass'}</li>)}</ul></details>}
                <p className="text-[12px] text-muted mt-2">Milestone certificate status: {humanise(m.certificateStatus)}. Finance is queued only after independent sign-off on a passing current result and an accepted certificate.</p>
              </Card>

              {(m.validations?.length ?? 0) > 0 && (
                <Card>
                  <h2 className="font-semibold">Earlier decisions on this milestone</h2>
                  <ul className="mt-2 space-y-2">{m.validations.map((v: any) => <li key={v.id} className="border-l-2 border-rule pl-3 text-sm"><StatusBadge value={v.decision} /> <span className="text-[12px] text-muted">{fmtIST(v.signedAt)} · evidence v{v.evidenceVersion}</span><p className="mt-0.5">{v.reason}</p></li>)}</ul>
                </Card>
              )}

              <Card>
                <h2 className="font-semibold">Your decision</h2>
                {!current ? <Notice kind="warn">No assessment exists to validate yet. Return to this case after the startup uploads a claim and the engine produces an assessment.</Notice> : (
                  <>
                    <div className="mt-2 grid sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Decision">
                      {([['SIGN_OFF', 'Sign off', 'Confirm the passing result as met', d.canSign], ['RETURN', 'Return for correction', 'Send back to the startup with a reason', d.canReturn], ['DISPUTE', 'Dispute evidence', 'Requires a human field check', d.canDispute]] as [any, string, string, boolean][]).map(([k, label, desc, allowed]) => (
                        <label key={k} className={`border rounded p-3 cursor-pointer ${decision === k ? 'border-teal bg-teal/5' : 'border-rule'} ${!allowed ? 'opacity-50 cursor-not-allowed' : ''}`}>
                          <input type="radio" name="vd-decision" className="sr-only" value={k} checked={decision === k} disabled={!allowed} onChange={() => setDecision(k)} />
                          <span className="block text-sm font-medium">{label}</span><span className="block text-[12px] text-muted mt-0.5">{desc}</span>
                        </label>
                      ))}
                    </div>
                    <div className="mt-3 space-y-3">
                      <Field label="Reason for this decision" htmlFor="vd-reason" hint="At least 5 characters. Shown to the startup and kept in the audit trail."><Textarea id="vd-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                      <Field label="Field-check notes (optional)" htmlFor="vd-notes" hint="Only officers and validators see these notes."><Textarea id="vd-notes" value={fieldCheckNotes} onChange={(e) => setFieldCheckNotes(e.target.value)} /></Field>
                      {decision === 'SIGN_OFF' && <Checkbox label={`I confirm I am the assigned independent validator and I reviewed evidence version ${latestClaimVersion ?? '—'} with current schedule and municipal log sources.`} checked={identityConfirmed} onChange={setIdentityConfirmed} />}
                      <ActionButton disabled={(decision === 'SIGN_OFF' && (!d.canSign || !identityConfirmed)) || reason.trim().length < 5} onClick={() => setConfirm(true)}>{decision === 'SIGN_OFF' ? 'Sign off…' : decision === 'RETURN' ? 'Return for correction…' : 'Dispute evidence…'}</ActionButton>
                      {decision === 'SIGN_OFF' && !d.canSign && <p className="err">Sign-off is possible only on a current passing assessment with status ready for review. Current status: {humanise(current.status)}.</p>}
                    </div>
                  </>
                )}
              </Card>
            </>
          )}
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Pilot at a glance</h2>
            <div className="mt-2"><KeyValue rows={[
              { label: 'Pilot', value: `${d.pilot.code} · ${humanise(d.pilot.status)}` },
              { label: 'Startup', value: d.pilot.startupName },
              { label: 'Trial', value: `${d.pilot.trialDays} days` },
              { label: 'Starts', value: fmtIST(d.pilot.startAt, 'd MMM yyyy') },
              { label: 'Ends', value: fmtIST(d.pilot.endAt, 'd MMM yyyy') },
              { label: 'Correction window closes', value: d.pilot.correctionClosesAt ? fmtIST(d.pilot.correctionClosesAt) : 'Open' }
            ]} /></div>
          </Card>
          <Card><h2 className="font-semibold text-sm">Independence rule</h2><p className="text-[13px] text-muted mt-1">A validator cannot be a member of the startup, an officer, expert or finance member of the department, or hold another pilot role. The server checks this on every decision.</p></Card>
        </aside>
      </div>
      {confirm && current && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Confirm validation decision">
          <div className="bg-sheet w-full max-w-lg rounded-lg p-5 shadow-xl">
            <h2 className="text-lg font-semibold">{decision === 'SIGN_OFF' ? 'Sign off this milestone?' : decision === 'RETURN' ? 'Return evidence for correction?' : 'Dispute the evidence?'}</h2>
            <p className="text-sm text-muted mt-1">{decision === 'SIGN_OFF' ? `You are signing evidence version ${latestClaimVersion}. Final signatures lock and cannot be edited. Finance queues only when the accepted certificate is also present.` : decision === 'RETURN' ? 'The milestone is marked needs correction and finance is paused. The startup can upload a corrected snapshot with a reason.' : 'A field-check obligation is created for the department and finance is paused until revalidation.'}</p>
            <p className="text-sm mt-2"><span className="font-medium">Reason:</span> {reason.trim()}</p>
            {err ? <div className="mt-2"><ErrorPanel error={err} /></div> : null}
            <div className="flex flex-wrap gap-2 mt-4"><ActionButton busy={busy} onClick={submit}>Confirm {decision === 'SIGN_OFF' ? 'sign-off' : decision === 'RETURN' ? 'return' : 'dispute'}</ActionButton><ActionButton variant="secondary" onClick={() => setConfirm(false)}>Cancel</ActionButton></div>
          </div>
        </div>
      )}
    </div>
  );
}
