import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Lock, ShieldAlert } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { fmtIST, humanise } from '../lib/format';
import { ActionButton, Card, EmptyState, ErrorPanel, Field, KeyValue, LoadingBlock, Notice, PageHeader, StatusBadge, Textarea } from '../components/ui';

const TECH_LABELS: [string, string][] = [
  ['solution', 'Proposed solution'], ['implementationSteps', 'Implementation steps'], ['timeline', 'Timeline'], ['risks', 'Risks and mitigations'],
  ['deliverables', 'Deliverables'], ['costBreakdown', 'Cost breakdown'], ['expectedOutcomes', 'Expected outcomes']
];

export function ExpertQueuePage() {
  const q = useQuery<{ assignments: any[] }>({ queryKey: ['expert', 'queue'], queryFn: () => api('/api/v1/expert') });
  return (
    <div>
      <PageHeader kicker="Expert workspace" title="Your evaluation queue" description="Assignments open only after the round closes and only after you declare any conflict. Bids appear under a random alias. Never search for an applicant's identity." />
      <Notice kind="info">Marks are drafts until you finalise them. Only finalised scores count. Draft reviews stay editable; final reviews lock and cannot be changed.</Notice>
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.assignments ?? []).length === 0 ? <EmptyState title="No assignments yet">A department officer assigns approved experts to bids after a round closes. Check back after the closing time.</EmptyState> : (
        <div className="grid md:grid-cols-2 gap-4 mt-4">
          {q.data!.assignments.map((a) => (
            <Card key={a.id}>
              <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[12px] text-muted">{a.roundCode} · {a.bidAlias}</span><StatusBadge value={a.status} />{a.hasConflict && <span className="status-bad">Recused</span>}{!a.conflictDeclared && <span className="status-pending">Conflict not declared</span>}{a.reviewStatus === 'FINAL' && <span className="status-good">Final · locked</span>}</div>
              <h2 className="font-serif text-xl mt-1">{a.roundTitle}</h2>
              <p className="text-sm text-muted mt-1">Round {humanise(a.roundStatus)} · weights Q{a.weights?.quality} / R{a.weights?.rollout} / C{a.weights?.costValue}</p>
              <p className="text-[13px] text-muted mt-1">{a.hasConflict ? 'You declared a conflict and are recused. The officer will reassign this bid.' : !a.conflictDeclared ? 'Open the assignment to declare any conflict before you see the material.' : a.reviewStatus === 'FINAL' ? `Final score recorded (${a.total}). Review is locked.` : a.hasDraft ? 'Draft marks saved. Finalise when all three criteria are complete.' : 'Ready for scoring.'}</p>
              <Link to={`/expert/assignments/${a.id}`} className="btn-secondary btn-sm mt-3">{a.hasConflict ? 'View assignment' : !a.conflictDeclared ? 'Declare conflict' : a.reviewStatus === 'FINAL' ? 'View final review' : 'Open review material'} <ArrowRight size={14} aria-hidden="true" /></Link>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function ExpertAssignmentPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['expert', 'assignment', id], queryFn: () => api(`/api/v1/expert/assignments/${id}`), retry: false });
  const listQ = useQuery<{ assignments: any[] }>({ queryKey: ['expert', 'queue'], queryFn: () => api('/api/v1/expert') });
  const row = (listQ.data?.assignments ?? []).find((a) => a.id === id);
  const [conflictForm, setConflictForm] = useState(false); const [conflictReason, setConflictReason] = useState('');
  const [leak, setLeak] = useState(''); const [leakBusy, setLeakBusy] = useState(false); const [leakMsg, setLeakMsg] = useState<string | null>(null);
  const [marks, setMarks] = useState<Record<string, { mark: string; reason: string }>>({ quality: { mark: '', reason: '' }, rollout: { mark: '', reason: '' }, costValue: { mark: '', reason: '' } });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null); const [confirmFinal, setConfirmFinal] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (q.data && !hydrated) {
      const m = q.data.review?.marks ?? {};
      setMarks({
        quality: { mark: m.quality?.mark !== undefined && m.quality?.mark !== null ? String(m.quality.mark) : '', reason: m.quality?.reason ?? '' },
        rollout: { mark: m.rollout?.mark !== undefined && m.rollout?.mark !== null ? String(m.rollout.mark) : '', reason: m.rollout?.reason ?? '' },
        costValue: { mark: m.costValue?.mark !== undefined && m.costValue?.mark !== null ? String(m.costValue.mark) : '', reason: m.costValue?.reason ?? '' }
      });
      setHydrated(true);
    }
  }, [q.data, hydrated]);
  useEffect(() => { setHydrated(false); setMsg(null); setErr(null); setLeakMsg(null); setMarks({ quality: { mark: '', reason: '' }, rollout: { mark: '', reason: '' }, costValue: { mark: '', reason: '' } }); }, [id]);

  const declareConflict = async (hasConflict: boolean) => {
    setErr(null); setMsg(null);
    if (hasConflict && conflictReason.trim().length < 5) { setErr(new ApiError({ status: 422, code: 'REASON', message: 'Give a reason for the conflict (at least 5 characters).' })); return; }
    setBusy(true);
    try {
      await api(`/api/v1/expert/assignments/${id}/conflict`, { body: { hasConflict, reason: conflictReason.trim() || undefined } });
      setMsg(hasConflict ? 'Conflict declared. You are recused and the material stays hidden. The officer is notified to reassign.' : 'No-conflict declaration recorded. Review material is now open.');
      setConflictForm(false); await q.refetch(); await qc.invalidateQueries({ queryKey: ['expert', 'queue'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const sendLeak = async () => {
    setLeakBusy(true); setErr(null); setLeakMsg(null);
    try { const r = await api(`/api/v1/expert/assignments/${id}/leak-report`, { body: { reason: leak.trim() } }); setLeakMsg(r.message ?? 'Identity-leak report recorded. The bid is withheld for manual clearance.'); setLeak(''); await q.refetch(); await qc.invalidateQueries({ queryKey: ['expert', 'queue'] }); }
    catch (e) { setErr(e); } finally { setLeakBusy(false); }
  };
  const saveDraft = async (announce = true) => {
    const payload: any = {};
    for (const c of ['quality', 'rollout', 'costValue']) {
      const m = marks[c]!; const mark = m.mark === '' ? null : Number(m.mark);
      payload[c] = { mark: mark === null ? undefined : mark, reason: m.reason.trim() };
    }
    const r = await api(`/api/v1/expert/assignments/${id}/reviews`, { method: 'PUT', body: { marks: payload } });
    if (announce) setMsg(`Draft saved. ${r.review.total ? `Current weighted total ${r.review.total}. ` : ''}Only a finalised review counts.`);
    await q.refetch(); await qc.invalidateQueries({ queryKey: ['expert', 'queue'] });
    return r.review;
  };
  const finalise = async () => {
    setErr(null); setMsg(null); setBusy(true);
    try {
      const draft = await saveDraft(false);
      const r = await api(`/api/v1/expert/reviews/${draft.id}/finalise`, { method: 'POST', body: {}, idempotency: true });
      setMsg(`Review finalised and locked. Weighted total ${r.review.total}. The officer can see the final score; you can still view it but not edit it.`);
      setConfirmFinal(false); await q.refetch(); await qc.invalidateQueries({ queryKey: ['expert', 'queue'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  if (q.isLoading) return <LoadingBlock rows={5} />;
  const apiErr = q.error instanceof ApiError ? q.error : null;
  const gated = apiErr && ['CONFLICT_DECLARATION_REQUIRED', 'RECUSED', 'ROUND_OPEN', 'NOT_FOUND', 'HTTP_404'].includes(apiErr.code);
  if (q.isError && !gated) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;

  const recused = row?.hasConflict || apiErr?.code === 'RECUSED';
  const notDeclared = apiErr?.code === 'CONFLICT_DECLARATION_REQUIRED' || (row && !row.conflictDeclared && apiErr?.code !== 'RECUSED');
  const roundOpen = apiErr?.code === 'ROUND_OPEN';
  const d = q.data;

  if (!d) {
    return (
      <div>
        <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/expert" className="link">Evaluation queue</Link> / Assignment</nav>
        <PageHeader kicker={row ? `${row.roundCode} · ${row.bidAlias}` : 'Expert assignment'} title={row?.roundTitle ?? 'Assignment not open'} description="Conflict declaration happens before any review material is released." />
        {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
        {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
        <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
          <div className="space-y-4 min-w-0">
            {roundOpen && <Notice kind="warn"><Lock size={15} className="inline" aria-hidden="true" /> The round is still open or not yet closed. Review material becomes available only after the closing time. No review can be saved or finalised before then.</Notice>}
            {recused && <Notice kind="warn"><ShieldAlert size={15} className="inline" aria-hidden="true" /> You declared a conflict of interest for this assignment and are recused. You cannot open the material or submit scores. The officer has been notified to reassign this bid.</Notice>}
            {notDeclared && !recused && (
              <Card>
                <h2 className="font-semibold">Declare any conflict of interest</h2>
                <p className="text-sm text-muted mt-1">Declare this before seeing the bid. A conflict recuses you from this assignment immediately and hides the material. A false declaration is a conduct breach. Choosing “no conflict” records a timestamped declaration and opens the material.</p>
                {!conflictForm ? (
                  <div className="flex flex-wrap gap-2 mt-3">
                    <ActionButton busy={busy} onClick={() => declareConflict(false)}>No conflict — open material</ActionButton>
                    <ActionButton variant="secondary" onClick={() => setConflictForm(true)}>I have a conflict</ActionButton>
                  </div>
                ) : (
                  <div className="mt-3 space-y-2">
                    <Field label="Describe the conflict" htmlFor="cf-reason" hint="At least 5 characters. This is recorded in the audit trail and shown to the officer."><Textarea id="cf-reason" value={conflictReason} onChange={(e) => setConflictReason(e.target.value)} /></Field>
                    <div className="flex flex-wrap gap-2"><ActionButton variant="danger" busy={busy} onClick={() => declareConflict(true)}>Declare conflict and recuse</ActionButton><ActionButton variant="ghost" onClick={() => setConflictForm(false)}>Cancel</ActionButton></div>
                  </div>
                )}
              </Card>
            )}
            {!roundOpen && !recused && !notDeclared && <EmptyState title="Assignment not available" action={<Link to="/expert" className="btn-secondary">Back to queue</Link>}>It may belong to another reviewer or no longer be available.</EmptyState>}
          </div>
          <aside><Card><h2 className="font-semibold text-sm">Rules that apply</h2><ul className="text-[13px] text-muted mt-2 space-y-1.5 list-disc pl-4"><li>Material opens only after close and a conflict declaration.</li><li>You see a random alias, never identity.</li><li>Report any identity leak in the free text immediately; the bid is withheld for manual clearance.</li><li>Draft marks are private and editable. Final reviews lock permanently.</li></ul></Card></aside>
        </div>
      </div>
    );
  }

  const finalised = d.review?.status === 'FINAL';
  const weights = d.round.weights;
  const previewTotal = (() => {
    let sum = 0; let ok = true;
    for (const [key, w] of [['quality', weights.quality], ['rollout', weights.rollout], ['costValue', weights.costValue]] as [string, number][]) {
      const n = Number(marks[key]?.mark); if (marks[key]?.mark === '' || !Number.isInteger(n)) { ok = false; break; } sum += (n * w) / 10;
    }
    return ok ? Math.round(sum * 100) / 100 : null;
  })();
  const complete = ['quality', 'rollout', 'costValue'].every((c) => marks[c]!.mark !== '' && Number.isInteger(Number(marks[c]!.mark)) && Number(marks[c]!.mark) >= 0 && Number(marks[c]!.mark) <= 100 && marks[c]!.reason.trim().length >= 5);

  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/expert" className="link">Evaluation queue</Link> / {d.round.code} · {d.bid.alias}</nav>
      <PageHeader kicker={`${d.round.code} v${d.round.version} · alias ${d.bid.alias} · rubric ${d.round.rubricVersion}`} title={d.round.title} description="Score each criterion from 0 to 100 with a short reason. Higher means better on every criterion, including cost value. Weighted total = Σ(mark × weight ÷ 10)." actions={<StatusBadge value={finalised ? 'FINAL' : 'DRAFT'} />} />
      {msg && <div className="mb-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mb-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="space-y-5 min-w-0">
          {d.bid.withheld ? (
            <Card>
              <h2 className="font-semibold flex items-center gap-2"><AlertTriangle size={17} className="text-amber-text" aria-hidden="true" /> Bid withheld pending manual clearance</h2>
              <p className="text-sm mt-2">{d.bid.reason}</p>
              <p className="text-[13px] text-muted mt-2">You cannot score a withheld bid. Scores already entered for it do not count. The officer can clear a redacted copy and reassign.</p>
            </Card>
          ) : (
            <>
              <Card>
                <h2 className="font-semibold">Anonymous technical response · v{d.bid.version}</h2>
                <div className="mt-3 grid sm:grid-cols-2 gap-4 text-sm">
                  {TECH_LABELS.map(([k, label]) => d.bid.technical?.[k] ? <div key={k}><p className="kicker">{label}</p><p className="whitespace-pre-wrap mt-0.5">{d.bid.technical[k]}</p></div> : null)}
                </div>
                <p className="text-[12px] text-muted mt-3">{d.bid.note}</p>
              </Card>
              <Card>
                <h2 className="font-semibold">Identity-leak report</h2>
                <p className="text-sm text-muted mt-1">If the free text reveals a name, organisation, contact detail, link or other identifying detail, report it before scoring. The bid is withheld from all reviewers and the officer is notified. Do not write the identifying detail in the report; point to where it appears.</p>
                {leakMsg && <div className="mt-2"><Notice kind="good" live>{leakMsg}</Notice></div>}
                <Field label="Where is the identity leak and what kind of detail is it?" htmlFor="leak-reason" hint="At least 5 characters. Do not repeat the identifying text."><Textarea id="leak-reason" value={leak} onChange={(e) => setLeak(e.target.value)} disabled={finalised} /></Field>
                <ActionButton variant="secondary" className="mt-2" busy={leakBusy} disabled={leak.trim().length < 5 || finalised} onClick={sendLeak}>Report identity leak</ActionButton>
              </Card>
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><h2 className="font-semibold">Your scoring sheet</h2><p className="text-sm text-muted mt-1">Marks saved as draft stay editable and do not count toward selection. Finalising requires all three marks and reasons, then locks the review permanently.</p></div>
                  {d.review?.weightedPoints !== undefined && <div className="text-right"><p className="kicker">Weighted points</p><p className="font-serif text-2xl tnum">{d.review.weightedPoints}</p><p className="text-[12px] text-muted">of 10000 (hundredths)</p></div>}
                </div>
                <div className="mt-4 space-y-5">
                  {d.criteria.map((c: any) => (
                    <fieldset key={c.key} disabled={finalised} className="border border-rule rounded p-3">
                      <legend className="px-1 text-sm font-medium">{c.label} · weight {c.weight}</legend>
                      <p className="text-[13px] text-muted mb-2">{c.description}</p>
                      <div className="grid sm:grid-cols-[130px_1fr] gap-3">
                        <Field label="Mark (0–100)" htmlFor={`mark-${c.key}`} hint="Whole number"><input id={`mark-${c.key}`} type="number" min={0} max={100} step={1} className="field-input" disabled={finalised} value={marks[c.key]?.mark ?? ''} onChange={(e) => setMarks((p) => ({ ...p, [c.key]: { ...p[c.key]!, mark: e.target.value } }))} /></Field>
                        <Field label="Reason for this mark" htmlFor={`reason-${c.key}`} hint="At least 5 characters. Refer only to the anonymous response."><Textarea id={`reason-${c.key}`} disabled={finalised} value={marks[c.key]?.reason ?? ''} onChange={(e) => setMarks((p) => ({ ...p, [c.key]: { ...p[c.key]!, reason: e.target.value } }))} /></Field>
                      </div>
                    </fieldset>
                  ))}
                </div>
                {!finalised && (
                  <>
                    <p className="text-sm mt-3">Weighted total preview (unrounded server arithmetic): <span className="font-medium tnum">{previewTotal === null ? '—' : previewTotal}</span>{previewTotal !== null && ' / 100'}</p>
                    <div className="flex flex-wrap gap-2 mt-3">
                      <ActionButton variant="secondary" busy={busy} onClick={async () => { setBusy(true); setErr(null); try { await saveDraft(true); } catch (e) { setErr(e); } finally { setBusy(false); } }}>Save draft marks</ActionButton>
                      <ActionButton disabled={!complete} onClick={() => setConfirmFinal(true)}>Finalise and lock review…</ActionButton>
                    </div>
                    {!complete && <p className="hint">Add a whole-number mark from 0 to 100 and a reason of at least 5 characters for each criterion before finalising.</p>}
                  </>
                )}
                {finalised && <Notice kind="good">This review is final and locked on {fmtIST(d.review.finalisedAt)} with total {d.review.total}. It cannot be edited.</Notice>}
              </Card>
            </>
          )}
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Round terms</h2>
            <div className="mt-2"><KeyValue rows={[
              { label: 'Round', value: <span className="font-mono">{d.round.code} v{d.round.version}</span> },
              { label: 'Status', value: humanise(d.round.status) },
              { label: 'Rubric', value: d.round.rubricVersion },
              { label: 'Weights', value: `Quality ${weights.quality}% · Rollout ${weights.rollout}% · Cost value ${weights.costValue}%` },
              { label: 'Conflict declaration', value: d.assignment.conflictDeclared ? 'Recorded (no conflict)' : 'Not declared' },
              { label: 'Bid version', value: `v${d.bid.version}` }
            ]} /></div>
          </Card>
          <Card><h2 className="font-semibold text-sm">Marking guide</h2><ul className="text-[13px] text-muted mt-2 space-y-1.5 list-disc pl-4"><li>Quality: feasible solution and measurable results.</li><li>Rollout: access plan, fallback and field support.</li><li>Cost value: justified cost and transparent assumptions. Higher mark means better value; do not invert it.</li><li>Score only the anonymous response. Never use outside knowledge of the startup.</li></ul></Card>
          {d.bid.withheld && <Card><h2 className="font-semibold text-sm">Withheld</h2><p className="text-[13px] text-muted mt-1">A withheld bid cannot be scored. If the officer clears a redacted copy, it reappears here.</p></Card>}
        </aside>
      </div>
      {confirmFinal && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Confirm final review">
          <div className="bg-sheet w-full max-w-lg rounded-lg p-5 shadow-xl">
            <h2 className="text-lg font-semibold">Finalise this review?</h2>
            <p className="text-sm text-muted mt-1">Final review for alias <span className="font-mono">{d.bid.alias}</span>: Quality {marks.quality?.mark}, Rollout {marks.rollout?.mark}, Cost value {marks.costValue?.mark}. Weighted total {previewTotal}. After finalising, the review is locked and cannot be edited or withdrawn, and the score counts in selection.</p>
            {err ? <div className="mt-2"><ErrorPanel error={err} /></div> : null}
            <div className="flex flex-wrap gap-2 mt-4"><ActionButton busy={busy} onClick={finalise}>Finalise and lock</ActionButton><ActionButton variant="secondary" onClick={() => setConfirmFinal(false)}>Cancel</ActionButton></div>
          </div>
        </div>
      )}
    </div>
  );
}

export { errorMessage };
