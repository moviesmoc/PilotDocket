import { config } from './config.js';
import { Setting } from './models.js';
import { AppError } from './errors.js';

export function realNow(): Date {
  return new Date();
}

export async function getBusinessNow(): Promise<Date> {
  if (config.demoMode && config.demoClockEnabled) {
    const row = await Setting.findOne({ key: 'demoClockAt' }).lean();
    if (row?.value) {
      const d = new Date(String(row.value));
      if (Number.isFinite(d.getTime())) return d;
    }
  }
  return new Date();
}

export async function setDemoClock(iso: string, label = 'Demo checkpoint clock'): Promise<Date> {
  if (config.isProduction) throw new AppError(403, 'DEMO_DISABLED', 'Demo clock cannot be changed in production');
  if (!config.demoMode) throw new AppError(403, 'DEMO_DISABLED', 'Demo mode is not enabled');
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) throw new AppError(422, 'INVALID_CLOCK', 'Supply a valid ISO date');
  await Setting.updateOne({ key: 'demoClockAt' }, { $set: { value: d.toISOString(), label } }, { upsert: true });
  return d;
}

export async function getDemoClockInfo(): Promise<{ businessNow: string; demoClockEnabled: boolean; label: string }> {
  const now = await getBusinessNow();
  const row = await Setting.findOne({ key: 'demoClockAt' }).lean();
  return { businessNow: now.toISOString(), demoClockEnabled: config.demoMode && config.demoClockEnabled, label: String(row?.label ?? '') };
}
