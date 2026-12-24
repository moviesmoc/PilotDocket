import { models } from './models.js';
import { config } from './config.js';
import { getBusinessNow } from './clock.js';
import { sendMail } from './mail.js';
import { logger } from './logger.js';
import { ensureRoundClosed } from './services/challenges.js';
import { notify, notifyOrganisationRole } from './audit.js';

const { Outbox, Round, Obligation, Milestone, Pilot, Notification, User, Membership } = models;

export async function processOutbox(limit = 25): Promise<{ processed: number; failed: number }> {
  const now = new Date();
  const jobs = await Outbox.find({ status: 'PENDING', nextAttemptAt: { $lte: now } }).sort({ nextAttemptAt: 1 }).limit(limit);
  let processed = 0;
  let failed = 0;
  for (const job of jobs) {
    try {
      if (job.type === 'EMAIL_NOTIFICATION') {
        const user = await User.findById(job.payload.recipientUserId).lean();
        if (user?.status === 'ACTIVE' && user.emailVerifiedAt) {
          const link = job.payload.link && String(job.payload.link).startsWith('/') ? `${config.appOrigin}${job.payload.link}` : undefined;
          await sendMail({ to: user.email, subject: String(job.payload.subject ?? 'PilotDocket update'), text: String(job.payload.text ?? 'You have an update in your workspace.'), link });
        }
      } else if (job.type === 'EMAIL_INVITATION') {
        const members = await Membership.find({ organisationId: job.payload.organisationId, role: 'STARTUP_MEMBER', status: 'ACTIVE' }).lean();
        for (const m of members) {
          const user = await User.findById(m.userId).lean();
          if (user?.status === 'ACTIVE') {
            await sendMail({ to: user.email, subject: 'New public challenge invitation', text: 'Your startup was invited to a public challenge. Sign in to open your workspace. The public call and its closing time are the same for every applicant.', link: `${config.appOrigin}/startup/invitations` });
          }
        }
      }
      job.status = 'DONE';
      job.processedAt = new Date();
      job.attempts += 1;
      await job.save();
      processed++;
    } catch (e: any) {
      job.attempts += 1;
      job.lastError = String(e?.message ?? 'Outbox job failed').slice(0, 500);
      if (job.attempts >= job.maxAttempts) job.status = 'FAILED';
      else job.nextAttemptAt = new Date(Date.now() + Math.min(60, 2 ** job.attempts) * 60000);
      await job.save();
      failed++;
      logger.error({ event: 'outbox_failed', jobId: String(job._id), attempts: job.attempts }, 'Outbox job failed');
    }
  }
  return { processed, failed };
}

export async function runScheduledJobs(): Promise<{ roundsClosed: number; alertsSent: number; reminders: number; outbox: { processed: number; failed: number } }> {
  const now = await getBusinessNow();
  let roundsClosed = 0;
  const openRounds = await Round.find({ status: 'OPEN', closeAt: { $lte: now } }).lean();
  for (const r of openRounds as any[]) {
    const updated = await ensureRoundClosed(r);
    if (updated.status === 'CLOSED') roundsClosed++;
  }
  let alertsSent = 0;
  const dueObligations = await Obligation.find({ status: { $in: ['OPEN', 'IN_PROGRESS', 'DISPUTED'] }, dueAt: { $ne: null, $lte: now }, alertSentAt: null }).lean();
  for (const o of dueObligations as any[]) {
    const pilot: any = await Pilot.findById(o.pilotId).lean();
    if (!pilot) continue;
    const eventKey = `obligation-due:${String(o._id)}`;
    const existing = await Notification.findOne({ eventKey: { $regex: `^${eventKey}` } }).lean();
    if (!existing) {
      const role = String(o.ownerOrgId) === String(pilot.startupOrgId) ? 'STARTUP_MEMBER' : 'OFFICER';
      await notifyOrganisationRole({ organisationId: String(o.ownerOrgId), role, eventKey, type: 'MILESTONE_DUE', title: `Action due: ${o.title}`, body: `Impact: ${o.impact}. Responsible person: ${o.responsiblePerson || 'unassigned'}.`, link: `/pilots/${String(pilot._id)}/obligations`, excludeUserId: undefined });
    }
    await Obligation.updateOne({ _id: o._id }, { $set: { alertSentAt: now } });
    alertsSent++;
  }
  let reminders = 0;
  const dueMilestones = await Milestone.find({ dueAt: { $ne: null, $lte: now }, status: { $in: ['PENDING', 'AWAITING_VALIDATION', 'BELOW_TARGET', 'AWAITING_CUSTODIAN', 'NEEDS_CORRECTION'] } }).lean();
  for (const m of dueMilestones as any[]) {
    const pilot: any = await Pilot.findById(m.pilotId).lean();
    if (!pilot) continue;
    const count = await Notification.countDocuments({ eventKey: `milestone-due:${String(m._id)}:startup` });
    if (count === 0) {
      await notifyOrganisationRole({ organisationId: String(pilot.startupOrgId), role: 'STARTUP_MEMBER', eventKey: `milestone-due:${String(m._id)}`, type: 'MILESTONE_DUE', title: `Milestone ${m.key} due for ${pilot.code}`, body: `${m.title}: submit evidence or check the ledger for outstanding actions.`, link: `/pilots/${String(pilot._id)}/milestones` });
      reminders++;
    }
  }
  const outbox = await processOutbox();
  return { roundsClosed, alertsSent, reminders, outbox };
}

let timer: NodeJS.Timeout | null = null;
export function startWorker(intervalMs = 20000): void {
  if (timer) return;
  const tick = async () => {
    try {
      await runScheduledJobs();
    } catch (e) {
      logger.error({ err: e }, 'Scheduled job run failed');
    }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  void tick();
}
export function stopWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
