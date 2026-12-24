import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, err, parseBody, AppError } from '../errors.js';
import { models } from '../models.js';
import { authOf, optionalAuth, requireAuth, requireWorkspace, workspaceOf } from '../security.js';
import { entityAccessForFile } from '../services/pilots.js';
import { readPrivateFileBuffer, sendPrivateFile } from '../storage.js';
import { buildPdf } from '../services/pdf.js';
import { recordAudit } from '../audit.js';
import { formatINRFromPaise } from '@pilotdocket/domain';
import { getBusinessNow } from '../clock.js';

const { PrivateFile, Notification, TemplateVersion, Round, Organisation, Membership } = models;

// ----------------------------- Files -----------------------------
export const filesRouter = Router();

filesRouter.get('/:id', optionalAuth, asyncHandler(async (req, res) => {
  const file: any = await PrivateFile.findById(req.params.id).lean();
  if (!file) throw err.notFound('File not found');
  const auth = (req as any).auth;
  if (file.purpose === 'CHALLENGE_PUBLIC') {
    const round = await Round.findOne({ publicFileIds: file._id, status: { $in: ['OPEN', 'CLOSED', 'EVALUATING', 'DECIDED'] } }).lean();
    if (round) {
      const buffer = await readPrivateFileBuffer(file);
      sendPrivateFile(res, file, buffer);
      return;
    }
  }
  if (!auth?.user) throw err.unauthenticated();
  const access = await entityAccessForFile(file, String(auth.user._id));
  if (!access.allowed) throw err.forbidden('You do not have permission to read this file', 'FILE_ACCESS');
  const buffer = await readPrivateFileBuffer(file);
  sendPrivateFile(res, file, buffer);
}));

// ----------------------------- Notifications -----------------------------
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const rows = await Notification.find({ recipientUserId: auth.user._id }).sort({ createdAt: -1 }).limit(60).lean();
  const unreadCount = await Notification.countDocuments({ recipientUserId: auth.user._id, readAt: null });
  res.json({
    unreadCount,
    items: rows.map((n: any) => ({
      id: String(n._id), type: n.type, title: n.title, body: n.body, link: n.link, scopeRole: n.scopeRole,
      readAt: n.readAt, createdAt: n.createdAt, organisationId: n.organisationId ? String(n.organisationId) : null
    }))
  });
}));

notificationsRouter.post('/:id/read', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const n = await Notification.findOneAndUpdate({ _id: req.params.id, recipientUserId: auth.user._id }, { $set: { readAt: new Date() } }, { new: true }).lean();
  if (!n) throw err.notFound('Notification not found');
  res.json({ read: true });
}));

notificationsRouter.post('/read-all', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  await Notification.updateMany({ recipientUserId: auth.user._id, readAt: null }, { $set: { readAt: new Date() } });
  res.json({ read: true });
}));

// ----------------------------- Templates -----------------------------
export const templatesRouter = Router();
templatesRouter.use(requireAuth);

function renderTemplateBody(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, key) => values[key] ?? `[TO CONFIRM: ${key}]`);
}

function renderTemplatePdf(template: any, renderedBody: string): Promise<Buffer> {
  const lines = renderedBody.split(/\r?\n/);
  const sections: { heading: string; paragraphs: string[] }[] = [];
  let current: { heading: string; paragraphs: string[] } | null = null;
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    const h = /^#{1,3}\s+(.*)$/.exec(t);
    if (h) {
      current = { heading: h[1]!, paragraphs: [] };
      sections.push(current);
    } else {
      if (!current) { current = { heading: 'Text', paragraphs: [] }; sections.push(current); }
      current.paragraphs.push(t.replace(/^- /, '• '));
    }
  }
  return buildPdf({
    title: template.title,
    subtitle: `Template ${template.templateKey} · Version ${template.version}`,
    meta: [template.requiresProfessionalApproval ? 'Requires professional approval before use.' : 'Working template. Human review required.', 'Independent prototype · Sample clauses. Not legal certification.'],
    sections: sections.length ? sections : [{ heading: 'Body', paragraphs: [renderedBody] }]
  });
}

templatesRouter.get('/', asyncHandler(async (_req, res) => {
  const all = await TemplateVersion.find({}).sort({ templateKey: 1, version: -1 }).lean();
  const latest = new Map<string, any>();
  for (const t of all as any[]) if (!latest.has(t.templateKey)) latest.set(t.templateKey, t);
  res.json({
    templates: [...latest.values()].map((t: any) => ({
      templateKey: t.templateKey, version: t.version, title: t.title, category: t.category, body: t.body, fields: t.fields,
      requiresProfessionalApproval: Boolean(t.requiresProfessionalApproval), updatedAt: t.updatedAt,
      versions: all.filter((x: any) => x.templateKey === t.templateKey).map((x: any) => x.version)
    }))
  });
}));

templatesRouter.get('/:key', asyncHandler(async (req, res) => {
  const version = req.query.version ? Number(req.query.version) : null;
  const query: any = { templateKey: req.params.key };
  if (version) query.version = version;
  const t: any = await TemplateVersion.findOne(query).sort({ version: -1 }).lean();
  if (!t) throw err.notFound('Template not found');
  res.json({ template: { templateKey: t.templateKey, version: t.version, title: t.title, category: t.category, body: t.body, fields: t.fields, requiresProfessionalApproval: Boolean(t.requiresProfessionalApproval), updatedAt: t.updatedAt } });
}));

templatesRouter.post('/:key/versions', asyncHandler(async (req, res) => {
  const auth = authOf(req);
  const memberships = await Membership.find({ userId: auth.user._id, role: 'OFFICER', status: 'ACTIVE' }).lean();
  if (!memberships.length) throw err.forbidden('Only an approved department officer can save template versions');
  const body = parseBody(z.object({
    title: z.string().trim().min(3).max(200), category: z.string().trim().max(80).optional(),
    body: z.string().trim().min(20).max(30000), fields: z.array(z.record(z.any())).max(40).optional(),
    requiresProfessionalApproval: z.boolean().optional()
  }), req.body);
  const latest: any = await TemplateVersion.findOne({ templateKey: req.params.key }).sort({ version: -1 }).lean();
  const version = (latest?.version ?? 0) + 1;
  const created = await TemplateVersion.create({
    templateKey: req.params.key, version, title: body.title, category: body.category ?? latest?.category ?? '',
    body: body.body, fields: body.fields ?? latest?.fields ?? [], requiresProfessionalApproval: body.requiresProfessionalApproval ?? latest?.requiresProfessionalApproval ?? false,
    updatedBy: auth.user._id
  });
  await recordAudit({ organisationId: String(memberships[0]!.organisationId), actor: { userId: String(auth.user._id), name: auth.user.name, role: 'OFFICER' }, action: 'TEMPLATE_VERSION_SAVED', entityType: 'TemplateVersion', entityId: String(created._id), reason: `Saved ${req.params.key} version ${version}`, requestId: (req as any).requestId });
  res.status(201).json({ template: { templateKey: created.templateKey, version: created.version, title: created.title, body: created.body, fields: created.fields, requiresProfessionalApproval: created.requiresProfessionalApproval } });
}));

templatesRouter.post('/:key/fill', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ roundId: z.string().optional(), values: z.record(z.string()).optional() }), req.body ?? {});
  const t: any = await TemplateVersion.findOne({ templateKey: req.params.key }).sort({ version: -1 }).lean();
  if (!t) throw err.notFound('Template not found');
  const values: Record<string, string> = { ...(body.values ?? {}) };
  if (body.roundId) {
    const round: any = await Round.findById(body.roundId).lean();
    if (!round) throw err.notFound('Round not found');
    const org = await Organisation.findById(round.organisationId).lean();
    const now = await getBusinessNow();
    Object.assign(values, {
      'round.code': round.code, 'round.version': String(round.version), 'round.title': round.title, 'round.outcome': round.outcome,
      'round.scope': round.scope, 'round.targetPercent': String(round.targetPercent), 'round.budget': formatINRFromPaise(round.budgetPaise ?? 0),
      'round.closeAt': round.closeAt ? new Date(round.closeAt).toISOString() : '', 'round.trialDays': String(round.trialDays),
      'round.tags': (round.tags ?? []).join(', '), 'round.organisation': org?.name ?? '',
      'round.eligibility': `Verified startup and field readiness required. Minimum turnover ₹${round.eligibility?.minTurnoverLakh ?? 0} lakh; minimum years ${round.eligibility?.minYears ?? 0}.`,
      'round.weights': `${round.weights?.quality ?? 50}/${round.weights?.rollout ?? 30}/${round.weights?.costValue ?? 20}`,
      'round.milestones': (round.milestones ?? []).map((m: any) => `${m.key} ${m.title} ${formatINRFromPaise(m.amountPaise ?? 0)}`).join('; '),
      'round.date': now.toISOString().slice(0, 10), 'round.owner': round.responsibleOfficer ?? ''
    });
  }
  const rendered = renderTemplateBody(t.body, values);
  const missing = [...new Set([...rendered.matchAll(/\[TO CONFIRM:\s*([^\]]+)\]/g)].map((m) => m[1]!))];
  res.json({ template: { templateKey: t.templateKey, version: t.version, title: t.title }, renderedBody: rendered, missingFields: missing, note: 'Filled fields come from the selected round. Fields marked TO CONFIRM need a person to complete them.' });
}));

templatesRouter.get('/:key/pdf', asyncHandler(async (req, res) => {
  const t: any = await TemplateVersion.findOne({ templateKey: req.params.key }).sort({ version: -1 }).lean();
  if (!t) throw err.notFound('Template not found');
  const pdf = await renderTemplatePdf(t, t.body);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${t.templateKey}-v${t.version}.pdf"`);
  res.send(pdf);
}));

templatesRouter.post('/:key/preview-pdf', asyncHandler(async (req, res) => {
  const body = parseBody(z.object({ body: z.string().min(10).max(30000), title: z.string().max(200).optional() }), req.body);
  const t: any = await TemplateVersion.findOne({ templateKey: req.params.key }).sort({ version: -1 }).lean();
  if (!t) throw err.notFound('Template not found');
  const pdf = await renderTemplatePdf({ ...t, title: body.title ?? t.title }, body.body);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${t.templateKey}-preview.pdf"`);
  res.send(pdf);
}));

export { AppError };
