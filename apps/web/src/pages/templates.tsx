import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText, ShieldAlert } from 'lucide-react';
import { api, downloadFile } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtIST, humanise } from '../lib/format';
import { ActionButton, Card, EmptyState, ErrorPanel, Field, Input, LoadingBlock, Notice, PageHeader, Select, StatusBadge, Textarea } from '../components/ui';

export function TemplatesPage() {
  const q = useQuery<{ templates: any[] }>({ queryKey: ['templates'], queryFn: () => api('/api/v1/templates') });
  return (
    <div>
      <PageHeader kicker="Versioned library" title="Pilot templates" description="Working plain-language templates with owners and required fields. Edit, fill from a round, save a new version and print a PDF. Clauses are sample text, not legal certification." />
      {q.isLoading ? <LoadingBlock rows={4} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="grid md:grid-cols-2 gap-4">
          {q.data!.templates.map((t) => (
            <Link key={t.templateKey} to={`/templates/${t.templateKey}`} className="sheet p-4 md:p-5 block hover:border-teal">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="status-neutral">{humanise(t.category || 'template')}</span>
                <span className="font-mono text-[12px] text-muted">{t.templateKey} · v{t.version}</span>
                {t.requiresProfessionalApproval && <span className="status-pending">Professional approval required</span>}
              </div>
              <h2 className="font-serif text-xl mt-1">{t.title}</h2>
              <p className="text-sm text-muted mt-1.5 line-clamp-3">{t.body.replace(/[#*_`]/g, '').slice(0, 190)}…</p>
              <p className="text-[12px] text-muted mt-3">{(t.fields ?? []).length} defined field{(t.fields ?? []).length === 1 ? '' : 's'} · versions: {(t.versions ?? []).map((v: number) => `v${v}`).join(', ')} · updated {fmtIST(t.updatedAt, 'd MMM yyyy')}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function TemplateDetailPage() {
  const { id: key } = useParams();
  const { me } = useAuth();
  const q = useQuery<{ template: any }>({ queryKey: ['template', key], queryFn: () => api(`/api/v1/templates/${key}`), enabled: Boolean(key) });
  const isOfficer = me?.activeWorkspace?.role === 'OFFICER';
  const rounds = useQuery<{ challenges: any[] }>({ queryKey: ['gov', 'challenges'], queryFn: () => api('/api/v1/gov/challenges'), enabled: isOfficer });
  const [title, setTitle] = useState(''); const [body, setBody] = useState(''); const [note, setNote] = useState('');
  const [roundId, setRoundId] = useState(''); const [values, setValues] = useState('');
  const [filled, setFilled] = useState<any>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => { if (q.data?.template) { setTitle(q.data.template.title); setBody(q.data.template.body); } }, [q.data?.template?.templateKey, q.data?.template?.version]);
  if (q.isLoading) return <LoadingBlock rows={5} />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => q.refetch()} />;
  const t = q.data!.template;
  const roundOptions = (rounds.data?.challenges ?? []).flatMap((c) => [c.draftRound, c.publishedRound].filter(Boolean).map((r: any) => ({ id: String(r.id ?? r._id), label: `${r.code} v${r.version} · ${r.title} (${humanise(r.status)})` })));
  const saveVersion = async () => {
    setBusy(true); setErr(null); setFlash(null);
    try {
      const r = await api(`/api/v1/templates/${key}/versions`, { body: { title, body, category: t.category, requiresProfessionalApproval: t.requiresProfessionalApproval } });
      setFlash(`Saved version ${r.template.version}. Earlier versions are kept.`); await q.refetch();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const fill = async () => {
    setBusy(true); setErr(null); setFlash(null);
    try {
      let parsed: Record<string, string> = {};
      if (values.trim()) { try { parsed = JSON.parse(values); } catch { throw new Error('Extra values must be a JSON object of strings.'); } }
      const r = await api(`/api/v1/templates/${key}/fill`, { body: { roundId: roundId || undefined, values: parsed } });
      setFilled(r); setNote('Filled preview only. Edit the body and save a new version if needed.');
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div>
      <nav aria-label="Breadcrumb" className="text-sm text-muted mb-3"><Link to="/templates" className="link">Templates</Link> / {t.templateKey}</nav>
      <PageHeader kicker={`${humanise(t.category || 'template')} · v${t.version}`} title={t.title} description="Working template with placeholder fields in double braces. Fields marked TO CONFIRM need a person to complete them. Professional approval is required where shown." actions={<ActionButton variant="secondary" onClick={() => downloadFile(`/api/v1/templates/${key}/pdf`, `${key}-v${t.version}.pdf`)}><Download size={15} aria-hidden="true" /> Download PDF</ActionButton>} />
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}
      {t.requiresProfessionalApproval && <Notice kind="warn"><span className="inline-flex gap-1.5"><ShieldAlert size={16} aria-hidden="true" />This template requires professional approval before real-world use. The text is a sample, not legal advice or certification.</span></Notice>}
      <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start mt-4">
        <div className="space-y-4 min-w-0">
          <Card>
            <h2 className="font-semibold">Editable template body</h2>
            <p className="text-sm text-muted mt-1">Saving creates a new version. Earlier versions remain available for history.</p>
            <div className="mt-3 space-y-3">
              <Field label="Title" htmlFor="tpl-title"><Input id="tpl-title" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
              <Field label="Body (markdown-style headings and bullet lines are kept in the PDF)" htmlFor="tpl-body"><Textarea id="tpl-body" value={body} onChange={(e) => setBody(e.target.value)} className="min-h-[420px] font-mono text-[13px]" /></Field>
              <div className="flex flex-wrap gap-2">
                <ActionButton busy={busy} disabled={!isOfficer || title.trim().length < 3 || body.trim().length < 20} onClick={saveVersion}>Save as new version</ActionButton>
                <ActionButton variant="secondary" onClick={() => downloadFile(`/api/v1/templates/${key}/pdf`, `${key}-v${t.version}.pdf`)}><FileText size={15} aria-hidden="true" /> Current PDF</ActionButton>
              </div>
              {!isOfficer && <p className="hint">Only an approved department officer can save template versions. Reading and downloading the PDF are open to signed-in users.</p>}
            </div>
          </Card>
          {filled && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Filled preview · {filled.template.title} v{filled.template.version}</h2><StatusBadge value="Preview" /></div>
              {filled.missingFields?.length > 0 && <Notice kind="warn">Still to confirm: {filled.missingFields.join(', ')}</Notice>}
              <pre className="mt-3 whitespace-pre-wrap font-sans text-sm bg-paper border border-rule rounded p-4 max-h-[500px] overflow-y-auto">{filled.renderedBody}</pre>
              <p className="text-[12px] text-muted mt-2">{filled.note}</p>
            </Card>
          )}
        </div>
        <aside className="space-y-4">
          <Card>
            <h2 className="font-semibold">Fill from a round</h2>
            <p className="text-sm text-muted mt-1">Values come from the selected round. Missing values stay visible as TO CONFIRM; nothing is invented.</p>
            <div className="mt-3 space-y-3">
              <Field label="Round" htmlFor="tpl-round"><Select id="tpl-round" value={roundId} onChange={(e) => setRoundId(e.target.value)}><option value="">No round — use extra values only</option>{roundOptions.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select></Field>
              <Field label="Extra values (JSON, optional)" htmlFor="tpl-values" hint='Example: {"round.owner":"A. Officer"}'><Textarea id="tpl-values" value={values} onChange={(e) => setValues(e.target.value)} className="font-mono text-[13px]" /></Field>
              <ActionButton variant="secondary" busy={busy} onClick={fill}>Render filled preview</ActionButton>
              {!isOfficer && <p className="hint">Round selection uses the officer challenge list. Other roles can still preview the raw PDF or ask an officer for a filled copy.</p>}
            </div>
          </Card>
          <Card>
            <h2 className="font-semibold text-sm">Defined fields ({(t.fields ?? []).length})</h2>
            {(t.fields ?? []).length ? (
              <ul className="mt-2 space-y-1.5 text-[13px]">
                {t.fields.map((f: any, i: number) => <li key={i}><span className="font-mono text-[12px] text-teal">{f.key ?? f.name ?? `field.${i + 1}`}</span>{f.label ? ` — ${f.label}` : ''}{f.required ? ' *' : ''}</li>)}
              </ul>
            ) : <p className="text-sm text-muted mt-1">No structured fields are recorded for this version.</p>}
            <p className="text-[12px] text-muted mt-2">Last updated {fmtIST(t.updatedAt)}.</p>
          </Card>
        </aside>
      </div>
    </div>
  );
}
