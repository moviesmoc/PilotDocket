import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FileText } from 'lucide-react';
import { api, downloadFile } from '../lib/api';
import { fmtIST, formatINR, humanise } from '../lib/format';
import { ActionButton, Card, EmptyState, ErrorPanel, Field, Input, KeyValue, LoadingBlock, Notice, PageHeader, StatusBadge, Textarea } from '../components/ui';

export function FinanceQueuePage() {
  const q = useQuery<{ reviews: any[] }>({ queryKey: ['finance', 'queue'], queryFn: () => api('/api/v1/finance') });
  return (
    <div>
      <PageHeader kicker="Finance workspace" title="Payment review queue" description="Finance reviews the independent validation, the accepted certificate and the milestone terms. Approval for processing is not a payment. Settlement is a simulated record only." />
      <Notice kind="info">No money moves in this prototype and no bank or treasury integration exists. A review queues only after an independent validator signs a passing current result and the milestone certificate is accepted.</Notice>
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.reviews ?? []).length === 0 ? <EmptyState title="No finance reviews queued">Reviews appear here automatically after a signed validation and an accepted certificate, or when a validator returns or disputes the evidence.</EmptyState> : (
        <div className="sheet overflow-x-auto mt-4">
          <table className="table-base min-w-[900px]">
            <thead><tr><th>Pilot</th><th>Startup</th><th>Milestone</th><th>Amount</th><th>Status</th><th>Ageing</th><th>Queue reason</th><th></th></tr></thead>
            <tbody>{q.data!.reviews.map((r) => (
              <tr key={r.id}>
                <td><p className="font-medium">{r.title}</p><p className="font-mono text-[12px] text-muted">{r.pilotCode}</p></td><td>{r.startupName}</td><td>{r.milestoneKey} · {r.milestoneTitle}</td><td className="tnum">{formatINR(r.amountPaise)}</td><td><StatusBadge value={r.status} />{r.settlement && <p className="text-[12px] text-teal mt-1">Simulated settlement recorded</p>}</td><td className="tnum">{r.ageingDays} days</td><td className="text-[13px] text-muted max-w-[240px]">{r.queueReason}</td><td><Link to={`/finance/reviews/${r.id}`} className="link whitespace-nowrap">Review <ArrowRight size={13} className="inline" aria-hidden="true" /></Link></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function FinanceReviewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: ['finance', 'review', id], queryFn: () => api(`/api/v1/finance/reviews/${id}`) });
  const [action, setAction] = useState<'START_REVIEW' | 'APPROVE_FOR_PROCESSING' | 'HOLD' | 'RETURN_FOR_CLARIFICATION'>('START_REVIEW');
  const [reason, setReason] = useState(''); const [ref, setRef] = useState(''); const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const [actionTouched, setActionTouched] = useState(false);
  useEffect(() => { setMsg(null); setErr(null); setReason(''); setRef(''); setNote(''); setActionTouched(false); }, [id]);
  const d = q.data;
  useEffect(() => {
    if (!d || actionTouched) return;
    const s = d.review.status;
    setAction(s === 'QUEUED' || s === 'RETURNED' ? 'START_REVIEW' : s === 'IN_REVIEW' || s === 'HELD' ? 'APPROVE_FOR_PROCESSING' : 'HOLD');
  }, [d?.review?.status, actionTouched]);
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) {
    const status = (q.error as any)?.status;
    if (status === 404) return <EmptyState title="Finance review not found" action={<Link to="/finance" className="btn-secondary">Back to queue</Link>}>Your finance workspace only sees reviews for your department.</EmptyState>;
    return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  }
  if (!d) return null;
  const r = d.review; const s = r.status;
  const options = s === 'QUEUED' || s === 'RETURNED'
    ? [['START_REVIEW', 'Start review']] as [any, string][]
    : s === 'IN_REVIEW' || s === 'HELD'
      ? [['APPROVE_FOR_PROCESSING', 'Approve for processing (not a payment)'], ['HOLD', 'Hold for review'], ['RETURN_FOR_CLARIFICATION', 'Return for clarification']] as [any, string][]
      : [];
  const submitDecision = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const res = await api(`/api/v1/finance/reviews/${id}/decision`, { method: 'POST', idempotency: true, body: { action, reason: reason.trim(), expectedVersion: r.lockVersion } });
      setMsg(action === 'APPROVE_FOR_PROCESSING' ? `Review approved for processing (${humanise(res.review.status)}). This is not a payment. Record a simulated settlement next, or leave it for later.` : action === 'START_REVIEW' ? 'Review started (in review).' : action === 'HOLD' ? 'Review held. The reason is recorded.' : 'Returned for clarification. The startup and officers are notified.');
      setReason(''); setActionTouched(false); await q.refetch(); await qc.invalidateQueries({ queryKey: ['finance', 'queue'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const submitSettlement = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const res = await api(`/api/v1/finance/reviews/${id}/settlement`, { method: 'POST', idempotency: true, body: { reference: ref.trim(), note: note.trim(), expectedVersion: r.lockVersion } });
      setMsg(`Simulated settlement recorded: ${res.review.settlement.reference}. No money moved.`);
      setRef(''); setNote(''); await q.refetch(); await qc.invalidateQueries({ queryKey: ['finance', 'queue'] });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/finance" className="link">Finance queue</Link> / {d.pilot.code}</nav>
      <PageHeader kicker={`${d.pilot.code} · ${d.milestone?.key ?? ''} · ${d.pilot.startupName}`} title={d.pilot.title} description={<span className="break-all">Review <span className="font-mono">{r.id}</span> · amount {formatINR(r.amountPaise)} · ageing {r.ageingDays} day(s)</span>} actions={<StatusBadge value={s} />} />
      <Notice kind="info">All records here are simulated payment records. Approval for processing is not a payment and settlement is a prototype label only.</Notice>
      {msg && <div className="mt-3"><Notice kind="good" live>{msg}</Notice></div>}
      {err ? <div className="mt-3"><ErrorPanel error={err} /></div> : null}
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start mt-4">
        <div className="space-y-5 min-w-0">
          {d.outstanding?.length > 0 && <Notice kind="warn"><p className="font-medium">Outstanding before approval</p><ul className="list-disc pl-5 mt-1">{d.outstanding.map((o: string, i: number) => <li key={i}>{o}</li>)}</ul></Notice>}
          <Card>
            <h2 className="font-semibold">Milestone and terms</h2>
            <div className="mt-2"><KeyValue rows={[
              { label: 'Milestone', value: d.milestone ? `${d.milestone.key} · ${d.milestone.title}` : '—' },
              { label: 'Amount', value: formatINR(r.amountPaise) },
              { label: 'Payment conditions', value: d.milestone?.paymentConditions || '—' },
              { label: 'Evidence requirements', value: d.milestone?.evidenceRequirements || '—' },
              { label: 'Due date', value: r.dueAt ? fmtIST(r.dueAt) : 'Not set' },
              { label: 'Queue reason', value: r.queueReason || '—' }
            ]} /></div>
            {r.terms && <pre className="text-[12px] bg-paper rounded p-3 mt-3 overflow-x-auto">{JSON.stringify(r.terms, null, 2)}</pre>}
          </Card>
          <Card>
            <h2 className="font-semibold">Independent validation and assessment</h2>
            {d.validation ? (
              <div className="mt-2 space-y-2 text-sm">
                <p><StatusBadge value={d.validation.decision} /> <span className="text-[12px] text-muted">evidence v{d.validation.evidenceVersion} · signed {fmtIST(d.validation.signedAt)}</span></p>
                <p>{d.validation.reason}</p>
                {d.assessment && <p className="text-[13px] text-muted">Assessment {d.assessment.id}: {humanise(d.assessment.status)} · outcome {d.assessment.result?.pass ? 'pass' : 'does not pass'} · matched {d.assessment.result?.matchedCount ?? 0}, unmatched {d.assessment.result?.unmatchedCount ?? 0}, duplicates {d.assessment.result?.duplicateCount ?? 0}.</p>}
                {d.assessment && <Link to={`/pilots/${d.pilot.id}/validation`} className="link text-sm">Open pilot validation tab →</Link>}
              </div>
            ) : <p className="text-sm text-muted mt-2">No current independent sign-off on record.</p>}
          </Card>
          <Card>
            <h2 className="font-semibold">Milestone certificates</h2>
            {d.documents?.length === 0 ? <p className="text-sm text-muted mt-2">No milestone document was uploaded.</p> : (
              <ul className="mt-2 space-y-2">{d.documents.map((doc: any) => (
                <li key={doc.id} className="border border-rule rounded p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div><p className="font-medium">Certificate v{doc.version} · <StatusBadge value={doc.status} /></p><p className="text-[12px] text-muted mt-0.5">Uploaded {fmtIST(doc.uploadedAt)}{doc.decidedAt ? ` · decided ${fmtIST(doc.decidedAt)}` : ''}</p>{doc.returnReason && <p className="text-[13px] text-red-text mt-1">{doc.returnReason}</p>}</div>
                  <ActionButton variant="secondary" className="btn-sm" onClick={() => downloadFile(`/api/v1/files/${doc.fileId}`, `certificate-v${doc.version}`).catch((e) => setErr(e))}><FileText size={13} aria-hidden="true" />Download</ActionButton>
                </li>
              ))}</ul>
            )}
            <p className="text-[12px] text-muted mt-2">Only an accepted certificate lets a signed result proceed to approval. The certificate is a prototype document, not a government-issued certificate.</p>
          </Card>
          <Card>
            <h2 className="font-semibold">Decision record</h2>
            <ol className="mt-2 space-y-2 text-sm">{(r.reviewerHistory ?? []).map((h: any, i: number) => <li key={i} className="border-l-2 border-rule pl-3"><p className="font-medium">{humanise(h.action ?? h.toStatus)} <span className="text-[12px] text-muted font-normal">· {humanise(h.fromStatus)} → {humanise(h.toStatus)} · {h.reviewerName} · {fmtIST(h.at)}</span></p>{h.reason && <p className="text-[13px] text-muted">{h.reason}</p>}</li>)}</ol>
          </Card>
        </div>
        <aside className="space-y-4">
          {options.length > 0 && (
            <Card>
              <h2 className="font-semibold">Finance action</h2>
              <div className="mt-2 space-y-2">
                {options.map(([k, label]) => <label key={k} className={`flex items-start gap-2 border rounded p-2.5 cursor-pointer text-sm ${action === k ? 'border-teal bg-teal/5' : 'border-rule'}`}><input type="radio" name="fin-action" className="mt-1" checked={action === k} onChange={() => { setAction(k); setActionTouched(true); }} /><span>{label}{k === 'APPROVE_FOR_PROCESSING' && <span className="block text-[12px] text-muted">Records approval only. No funds move and no bank instruction is sent.</span>}</span></label>)}
              </div>
              <Field label="Reason (required for every finance action)" htmlFor="fin-reason"><Textarea id="fin-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <p className="hint">Recorded in the audit trail and shown to the startup. At least 5 characters.</p>
              <ActionButton className="mt-2 w-full" busy={busy} disabled={reason.trim().length < 5} onClick={submitDecision}>{options.find((o) => o[0] === action)?.[1] ?? 'Apply action'}</ActionButton>
            </Card>
          )}
          {s === 'APPROVED_FOR_PROCESSING' && (
            <Card>
              <h2 className="font-semibold">Record simulated settlement</h2>
              <p className="text-sm text-muted mt-1">This only records a prototype label and reference. No money moves. Reference example: SIM-UTT-0001.</p>
              <Field label="Simulated reference" htmlFor="fin-ref"><Input id="fin-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="SIM-…" /></Field>
              <Field label="Note (optional)" htmlFor="fin-note"><Textarea id="fin-note" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <ActionButton variant="secondary" className="mt-2 w-full" busy={busy} disabled={ref.trim().length < 3} onClick={submitSettlement}>Record simulated settlement</ActionButton>
            </Card>
          )}
          {s === 'SETTLED_SIMULATED' && r.settlement && (
            <Card>
              <h2 className="font-semibold">Simulated settlement recorded</h2>
              <div className="mt-2"><KeyValue rows={[
                { label: 'Reference', value: <span className="font-mono">{r.settlement.reference}</span> },
                { label: 'Recorded', value: fmtIST(r.settlement.recordedAt ?? r.settlement.at) },
                { label: 'Label', value: r.settlement.label ?? 'Simulated settlement recorded' },
                { label: 'Note', value: r.settlement.note || '—' },
                { label: 'Money moved', value: 'No. Simulated record only.' }
              ]} /></div>
            </Card>
          )}
          {s === 'HELD' && <Card><h2 className="font-semibold text-sm">On hold</h2><p className="text-[13px] text-muted mt-1">The review is held. You can approve for processing, keep it on hold with a new reason, or return it for clarification.</p></Card>}
          {s === 'RETURNED' && <Card><h2 className="font-semibold text-sm">Returned for clarification</h2><p className="text-[13px] text-muted mt-1">The review was returned. Start a new review once the clarification is resolved.</p></Card>}
          {s === 'QUEUED' && <Card><h2 className="font-semibold text-sm">Queued</h2><p className="text-[13px] text-muted mt-1">Start the review to record that you have checked the validation and the accepted certificate.</p></Card>}
          <Card><h2 className="font-semibold text-sm">Your constraints</h2><ul className="text-[13px] text-muted mt-2 space-y-1.5 list-disc pl-4"><li>You cannot approve while a validation or accepted certificate is missing.</li><li>Approval for processing is not a payment.</li><li>Settlement is a simulated record and never claims real disbursement.</li><li>Another finance member's action bumps the lock version; reload before retrying.</li></ul></Card>
        </aside>
      </div>
    </div>
  );
}
