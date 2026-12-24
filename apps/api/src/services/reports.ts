import { models } from '../models.js';
import { getBusinessNow } from '../clock.js';
import { buildCsv } from './pdf.js';

const { Round, Bid, Pilot, Milestone, Assessment, Validation, PaymentReview, Obligation, Organisation, Selection } = models;

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
const round2 = (n: number) => Math.round(n * 100) / 100;

export async function reportsForOrganisation(orgId: string) {
  const now = await getBusinessNow();
  const rounds = await Round.find({ organisationId: orgId, publishedAt: { $ne: null } }).sort({ publishedAt: 1 }).lean();
  const roundIds = rounds.map((r: any) => r._id);

  // 1. Time from publication to first eligible submitted bid.
  const pubToBid: { roundCode: string; roundTitle: string; publishedAt: Date; firstBidAt: Date; hours: number }[] = [];
  for (const r of rounds as any[]) {
    const first = await Bid.findOne({ roundId: r._id, status: { $in: ['SUBMITTED', 'SELECTED', 'UNSUCCESSFUL'] } }).sort({ submittedAt: 1 }).lean();
    if (first?.submittedAt) {
      const hours = (new Date(first.submittedAt).getTime() - new Date(r.publishedAt).getTime()) / 3600000;
      pubToBid.push({ roundCode: r.code, roundTitle: r.title, publishedAt: r.publishedAt, firstBidAt: first.submittedAt, hours: round2(hours) });
    }
  }
  const pubToBidMedian = median(pubToBid.map((x) => x.hours));

  // 2. Applications by source.
  const bids = roundIds.length ? await Bid.find({ roundId: { $in: roundIds }, status: { $in: ['SUBMITTED', 'SELECTED', 'UNSUCCESSFUL'] } }).lean() : [];
  const totalApps = bids.length;
  const openCount = bids.filter((b: any) => b.source === 'OPEN').length;
  const invitedCount = bids.filter((b: any) => b.source === 'INVITED').length;

  // 3. Share of pilots meeting targets.
  const pilots = await Pilot.find({ organisationId: orgId }).lean();
  let pilotsWithClaim = 0;
  let pilotsMeeting = 0;
  const pilotRows: any[] = [];
  for (const p of pilots as any[]) {
    const current = await Assessment.findOne({ pilotId: p._id, isCurrent: true }).sort({ createdAt: -1 }).lean();
    if (!current) continue;
    pilotsWithClaim++;
    const validations = await Validation.find({ assessmentId: current._id, decision: 'SIGN_OFF' }).sort({ signedAt: -1 }).lean();
    const signed = current.status === 'VALIDATED' && validations.length > 0;
    if (signed) pilotsMeeting++;
    pilotRows.push({ code: p.code, title: p.title, assessmentStatus: current.status, pass: current.result?.pass, signed, validatedAt: validations[0]?.signedAt ?? null });
  }

  // 4. Median signing-to-finance time.
  const reviews = await PaymentReview.find({ pilotId: { $in: pilots.map((p: any) => p._id) } }).lean();
  const signingToFinance: { reviewId: string; pilotCode: string; signedAt: Date; queuedAt: Date; hours: number }[] = [];
  for (const rev of reviews as any[]) {
    if (!rev.currentValidationId) continue;
    const val = await Validation.findById(rev.currentValidationId).lean();
    const pilot = pilots.find((p: any) => String(p._id) === String(rev.pilotId));
    if (!val) continue;
    const queuedAt = rev.createdAt ?? new Date();
    signingToFinance.push({ reviewId: String(rev._id), pilotCode: pilot?.code ?? '', signedAt: val.signedAt, queuedAt, hours: round2((new Date(queuedAt).getTime() - new Date(val.signedAt).getTime()) / 3600000) });
  }
  const signingMedian = median(signingToFinance.map((x) => x.hours));

  // 5. Overdue actions by owner.
  const overdueRows: any[] = [];
  for (const p of pilots as any[]) {
    const obs = await Obligation.find({ pilotId: p._id, status: { $in: ['OPEN', 'IN_PROGRESS', 'DISPUTED'] }, dueAt: { $ne: null, $lt: now } }).lean();
    for (const o of obs as any[]) {
      const ownerOrg = await Organisation.findById(o.ownerOrgId).lean();
      overdueRows.push({ pilotCode: p.code, title: o.title, owner: ownerOrg?.name ?? 'Unknown', dueAt: o.dueAt, impact: o.impact, status: o.status, overdueDays: Math.floor((now.getTime() - new Date(o.dueAt).getTime()) / 86400000) });
    }
  }
  const byOwner = new Map<string, number>();
  for (const r of overdueRows) byOwner.set(r.owner, (byOwner.get(r.owner) ?? 0) + 1);

  return {
    generatedAt: now.toISOString(),
    organisationId: orgId,
    notes: 'All figures are computed from the permitted records of this organisation. Denominators and units are shown for each metric. "Insufficient data" means no record exists yet; no percentage is invented.',
    metrics: {
      timeToFirstBid: {
        label: 'Time from publication to first eligible bid',
        unit: 'hours',
        medianHours: pubToBidMedian === null ? null : round2(pubToBidMedian),
        samples: pubToBid,
        status: pubToBid.length ? 'ok' : 'insufficient_data',
        explanation: 'Median hours between the published timestamp and the first submitted bid on each published round. Submitted bids passed the server eligibility check.'
      },
      applicationsBySource: {
        label: 'Applications by source',
        unit: 'submitted bids',
        total: totalApps,
        open: openCount,
        invited: invitedCount,
        openShare: totalApps ? round2((openCount / totalApps) * 100) : null,
        invitedShare: totalApps ? round2((invitedCount / totalApps) * 100) : null,
        status: totalApps ? 'ok' : 'insufficient_data',
        explanation: 'Count of submitted bids by whether the startup applied through the open public call or an invitation. Both routes use the same form and rubric.'
      },
      pilotsMeetingTargets: {
        label: 'Share of pilots meeting targets',
        unit: 'pilots with a current claim',
        meeting: pilotsMeeting,
        withClaim: pilotsWithClaim,
        share: pilotsWithClaim ? round2((pilotsMeeting / pilotsWithClaim) * 100) : null,
        pilots: pilotRows,
        status: pilotsWithClaim ? 'ok' : 'insufficient_data',
        explanation: 'A pilot counts as meeting its target only when the current assessment is VALIDATED with an independent sign-off.'
      },
      signingToFinance: {
        label: 'Median signing-to-finance time',
        unit: 'hours',
        medianHours: signingMedian === null ? null : round2(signingMedian),
        samples: signingToFinance,
        status: signingToFinance.length ? 'ok' : 'insufficient_data',
        explanation: 'Median hours between the independent sign-off timestamp and creation of the finance review. Only reviews with a current validation are included.'
      },
      overdueActions: {
        label: 'Overdue actions by owner',
        unit: 'actions past due date',
        total: overdueRows.length,
        byOwner: [...byOwner.entries()].map(([owner, count]) => ({ owner, count })),
        rows: overdueRows,
        status: overdueRows.length ? 'ok' : 'ok_no_overdue',
        explanation: 'Open or disputed obligations with a due date before the current business clock. Actions without a due date are excluded and shown on the ledger.'
      }
    }
  };
}

export async function reportsCsv(orgId: string): Promise<string> {
  const report = await reportsForOrganisation(orgId);
  const rows: unknown[][] = [];
  for (const s of report.metrics.timeToFirstBid.samples) rows.push(['time_to_first_bid', s.roundCode, s.roundTitle, s.hours, 'hours']);
  rows.push(['applications_by_source', 'open', report.metrics.applicationsBySource.open, 'count']);
  rows.push(['applications_by_source', 'invited', report.metrics.applicationsBySource.invited, 'count']);
  if (report.metrics.pilotsMeetingTargets.share !== null) rows.push(['pilots_meeting_targets', 'share', report.metrics.pilotsMeetingTargets.share, 'percent']);
  for (const s of report.metrics.signingToFinance.samples) rows.push(['signing_to_finance', s.pilotCode, s.reviewId, s.hours, 'hours']);
  for (const r of report.metrics.overdueActions.rows) rows.push(['overdue_action', r.pilotCode, r.title, r.owner, r.overdueDays, 'days_overdue']);
  return buildCsv(['metric', 'key', 'detail', 'value', 'unit'], rows);
}
