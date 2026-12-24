import type { ClientSession } from 'mongoose';
import { AuditEvent, Notification, Outbox, User } from './models.js';
import { logger } from './logger.js';

export interface AuditInput {
  organisationId?: string | null;
  actor?: { userId?: string | null; name?: string | null; role?: string | null } | null;
  action: string;
  entityType: string;
  entityId?: string;
  beforeStatus?: string | null;
  afterStatus?: string | null;
  reason?: string;
  versions?: Record<string, any> | null;
  metadata?: Record<string, any> | null;
  requestId?: string;
}

export async function recordAudit(input: AuditInput, session?: ClientSession): Promise<void> {
  const doc = {
    organisationId: input.organisationId ?? null,
    actorId: input.actor?.userId ?? null,
    actorRole: input.actor?.role ?? 'system',
    actorName: input.actor?.name ?? 'System',
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? '',
    beforeStatus: input.beforeStatus ?? null,
    afterStatus: input.afterStatus ?? null,
    reason: input.reason ?? '',
    versions: input.versions ?? null,
    metadata: input.metadata ?? null,
    requestId: input.requestId ?? '',
    at: new Date()
  };
  if (session) await AuditEvent.create([doc], { session });
  else await AuditEvent.create(doc);
}

export async function enqueueOutbox(input: { type: string; dedupeKey: string; payload: Record<string, any>; runAt?: Date }, session?: ClientSession): Promise<void> {
  const doc = { type: input.type, dedupeKey: input.dedupeKey, payload: input.payload, nextAttemptAt: input.runAt ?? new Date() };
  try {
    if (session) await Outbox.updateOne({ dedupeKey: input.dedupeKey }, { $setOnInsert: doc }, { upsert: true, session });
    else await Outbox.updateOne({ dedupeKey: input.dedupeKey }, { $setOnInsert: doc }, { upsert: true });
  } catch (e: any) {
    if (e?.code !== 11000) throw e;
  }
}

export async function notify(input: {
  recipientUserId: string;
  organisationId?: string | null;
  eventKey: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  scopeRole?: string;
  email?: boolean;
}, session?: ClientSession): Promise<void> {
  const doc = {
    recipientUserId: input.recipientUserId,
    organisationId: input.organisationId ?? null,
    eventKey: input.eventKey,
    type: input.type,
    title: input.title,
    body: input.body ?? '',
    link: input.link ?? '',
    scopeRole: input.scopeRole ?? ''
  };
  try {
    if (session) await Notification.updateOne({ recipientUserId: input.recipientUserId, eventKey: input.eventKey }, { $setOnInsert: doc }, { upsert: true, session });
    else await Notification.updateOne({ recipientUserId: input.recipientUserId, eventKey: input.eventKey }, { $setOnInsert: doc }, { upsert: true });
  } catch (e: any) {
    if (e?.code !== 11000) throw e;
  }
  if (input.email) {
    await enqueueOutbox({ type: 'EMAIL_NOTIFICATION', dedupeKey: `mail:${input.recipientUserId}:${input.eventKey}`, payload: { recipientUserId: input.recipientUserId, subject: input.title, text: input.body ?? '', link: input.link ?? '' } }, session);
  }
}

export async function notifyOrganisationRole(input: {
  organisationId: string;
  role: string;
  eventKey: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  excludeUserId?: string;
}, session?: ClientSession): Promise<void> {
  const { Membership } = await import('./models.js');
  const members = await Membership.find({ organisationId: input.organisationId, role: input.role, status: 'ACTIVE' }).lean();
  for (const m of members) {
    const uid = String(m.userId);
    if (input.excludeUserId && uid === input.excludeUserId) continue;
    await notify({
      recipientUserId: uid,
      organisationId: input.organisationId,
      eventKey: `${input.eventKey}:${uid}`,
      type: input.type,
      title: input.title,
      body: input.body,
      link: input.link,
      scopeRole: input.role
    }, session);
  }
}

export async function notifyUserByEmail(input: { email: string; eventKey: string; type: string; title: string; body?: string; link?: string }, session?: ClientSession): Promise<void> {
  const user = await User.findOne({ email: input.email.toLowerCase() }).lean();
  if (!user) return;
  await notify({ recipientUserId: String(user._id), eventKey: input.eventKey, type: input.type, title: input.title, body: input.body, link: input.link }, session);
  logger.debug({ event: 'notify_user_by_email', eventKey: input.eventKey }, 'Notification queued');
}
