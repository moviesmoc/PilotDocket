import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { api } from '../lib/api';
import { ActionButton, Notice } from './ui';

// ----------------- 1. Eligibility Impact Chart -----------------
export function EligibilityImpactChart({ impact }: { impact: any }) {
  const data = (impact?.scenarios ?? []).map((s: any) => ({
    name: s.key === 'active' ? 'Active rules' : s.key === 'withoutTurnover' ? 'No turnover gate' : s.key === 'withoutYears' ? 'No years gate' : 'Neither optional',
    eligible: s.eligibleCount,
    gained: s.gainedCount ?? 0,
    total: impact.denominator
  }));
  if (!data.length) return null;
  return (
    <div className="rounded-lg border border-rule bg-paper/45 p-4 mb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <p className="kicker">Eligible startups out of {impact.denominator} consented profiles</p>
        <p className="text-[12px] text-muted">Mandatory identity review & field readiness stay active</p>
      </div>
      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 28, left: 16, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#D4DFDA" horizontal={false} />
            <XAxis type="number" domain={[0, impact.denominator]} allowDecimals={false} tick={{ fontSize: 12, fill: '#425A61' }} stroke="#D4DFDA" />
            <YAxis type="category" dataKey="name" width={132} tick={{ fontSize: 12, fill: '#10262D', fontWeight: 500 }} stroke="#D4DFDA" />
            <Tooltip
              formatter={(value: any) => [`${value} of ${impact.denominator} startups`, 'Eligible']}
              contentStyle={{ borderRadius: 8, border: '1px solid #D4DFDA', fontSize: 13 }}
            />
            <Bar dataKey="eligible" radius={[0, 5, 5, 0]} barSize={24}>
              {data.map((entry: any, i: number) => (
                <Cell key={i} fill={i === 3 ? '#0A5E52' : i === 0 ? '#8A4B08' : '#3D7E73'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ----------------- 2. Tender Loophole Stress Test -----------------
interface StressArea {
  id: string;
  label: string;
  scheduled: number;
  departmentAccessGranted: boolean;
}

const DEFAULT_AREAS: StressArea[] = [
  { id: 'A', label: 'Ward A', scheduled: 40, departmentAccessGranted: true },
  { id: 'B', label: 'Ward B', scheduled: 30, departmentAccessGranted: true },
  { id: 'C', label: 'Ward C', scheduled: 20, departmentAccessGranted: true },
  { id: 'D', label: 'Ward D', scheduled: 10, departmentAccessGranted: true }
];

export function TenderStressTestPanel({ challengeId, targetPercent }: { challengeId: string; targetPercent: number }) {
  const [areas, setAreas] = useState<StressArea[]>(DEFAULT_AREAS);
  const [floor, setFloor] = useState<number>(0);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = async (nextFloor = floor, nextAreas = areas) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ result: any }>(`/api/v1/gov/challenges/${challengeId}/stress-test`, {
        body: {
          targetPercent: Number(targetPercent) || 90,
          minAreaCoveragePercent: nextFloor,
          areas: nextAreas
        }
      });
      setResult(r.result);
    } catch (e: any) {
      setErr(e?.message ?? 'Could not run stress test');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    run(0, DEFAULT_AREAS);
  }, [challengeId, targetPercent]);

  const toggleAccess = (id: string) => {
    const next = areas.map((a) => (a.id === id ? { ...a, departmentAccessGranted: !a.departmentAccessGranted } : a));
    setAreas(next);
    run(floor, next);
  };

  const chartData = (result?.allocations ?? []).map((a: any) => ({
    name: a.label,
    coverage: a.coveragePercent,
    delivered: a.delivered,
    scheduled: a.scheduled,
    neglected: a.neglected,
    blocked: !a.departmentAccessGranted
  }));

  return (
    <div className="border-t border-rule mt-6 pt-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="kicker text-teal">Pre-publish contract check</p>
          <h3 className="font-semibold text-[16px] mt-0.5">Tender loophole stress test</h3>
          <p className="text-[13px] text-muted mt-0.5 max-w-2xl">
            Tests whether an aggregate <strong>{targetPercent}%</strong> target lets a vendor skip an entire small ward and still legally pass — or if blocked department access makes the target impossible.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionButton variant="secondary" className="btn-sm" busy={busy} onClick={() => { setFloor(0); setAreas(DEFAULT_AREAS); run(0, DEFAULT_AREAS); }}>Show loophole (0% floor)</ActionButton>
          <ActionButton variant="primary" className="btn-sm" busy={busy} onClick={() => { setFloor(70); run(70, areas); }}>Apply 70% zone floor</ActionButton>
        </div>
      </div>

      <div className="space-y-4">
        <div className="rounded-lg border border-rule bg-paper/45 p-4 space-y-3 text-[13px]">
          <div>
            <label htmlFor="st-floor" className="font-medium text-ink flex justify-between">
              <span>Min per-zone coverage floor</span>
              <span className="font-mono text-teal font-semibold">{floor}%</span>
            </label>
            <input
              id="st-floor"
              type="range"
              min={0}
              max={90}
              step={5}
              value={floor}
              onChange={(e) => {
                const v = Number(e.target.value);
                setFloor(v);
                run(v, areas);
              }}
              className="w-full mt-2 accent-teal"
            />
          </div>
          <div className="border-t border-rule pt-3">
            <p className="text-[11.5px] uppercase tracking-wider text-muted font-semibold mb-2">Department access granted?</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {areas.map((a) => (
                <label key={a.id} className="flex items-center justify-between gap-2 rounded border border-rule bg-white px-2.5 py-2 cursor-pointer">
                  <span className="leading-tight"><strong>{a.label}</strong> <span className="text-muted text-[12px] block">{a.scheduled} units</span></span>
                  <input
                    type="checkbox"
                    checked={a.departmentAccessGranted}
                    onChange={() => toggleAccess(a.id)}
                    className="h-4 w-4 rounded border-rule text-teal focus:ring-teal shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-3 min-w-0">
          {err && <Notice kind="bad">{err}</Notice>}
          {result && (
            <>
              <div className={`rounded-lg border p-3.5 flex items-start gap-2.5 text-[13.5px] ${result.impossibleUnderAccess ? 'bg-red-bg border-red-border text-red-text' : result.loopholeFound ? 'bg-amber-bg border-amber-border text-amber-text' : 'bg-green-bg border-green-border text-teal'}`}>
                {result.impossibleUnderAccess ? <ShieldAlert size={18} className="shrink-0 mt-0.5" aria-hidden="true" /> : result.loopholeFound ? <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" /> : <CheckCircle2 size={18} className="shrink-0 mt-0.5" aria-hidden="true" />}
                <div>
                  <p className="font-semibold">{result.summary}</p>
                  <p className="text-[12.5px] opacity-90 mt-1">{result.recommendation}</p>
                </div>
              </div>
              <div className="rounded-lg border border-rule bg-white p-3">
                <p className="kicker mb-2">Worst-case legal delivery per ward (still meets overall rule? {result.adversarialPassesOverall ? 'Yes' : 'No'})</p>
                <div className="h-[200px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#D4DFDA" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#10262D' }} stroke="#D4DFDA" />
                      <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#425A61' }} stroke="#D4DFDA" />
                      <Tooltip
                        formatter={(val: any, _n: any, item: any) => [`${val}% (${item.payload.delivered}/${item.payload.scheduled})`, 'Worst-case coverage']}
                        contentStyle={{ borderRadius: 8, border: '1px solid #D4DFDA', fontSize: 13 }}
                      />
                      <Bar dataKey="coverage" radius={[5, 5, 0, 0]} barSize={42}>
                        {chartData.map((d: any, i: number) => (
                          <Cell key={i} fill={d.blocked ? '#8FA1A6' : d.neglected ? '#A22F22' : d.coverage < 80 ? '#C0893D' : '#0A5E52'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ----------------- 3. Weighted Selection Score Chart -----------------
export function SelectionScoreChart({ bids }: { bids: any[] }) {
  const data = bids
    .filter((b) => b.mean !== null && b.mean !== undefined)
    .map((b) => {
      const avg = (crit: string) => {
        const entry = (b.criteria ?? []).find((c: any) => c.criterion === crit);
        const list = entry?.entries ?? [];
        if (!list.length) return 0;
        return Math.round((list.reduce((s: number, x: any) => s + Number(x.mark ?? 0), 0) / list.length) * 10) / 10;
      };
      return {
        name: b.applicant?.name ? `${b.applicant.name} (${b.source === 'INVITED' ? 'Invited' : 'Open'})` : b.alias,
        Quality: avg('quality'),
        Rollout: avg('rollout'),
        'Cost value': avg('costValue'),
        Total: Number(b.mean ?? 0)
      };
    });
  if (!data.length) return null;
  return (
    <div className="rounded-lg border border-rule bg-paper/45 p-4 mt-4">
      <p className="kicker mb-2">Criterion & weighted total comparison (0–100)</p>
      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#D4DFDA" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#10262D' }} stroke="#D4DFDA" />
            <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#425A61' }} stroke="#D4DFDA" />
            <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #D4DFDA', fontSize: 13 }} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="Quality" fill="#0A5E52" radius={[4, 4, 0, 0]} />
            <Bar dataKey="Rollout" fill="#3D7E73" radius={[4, 4, 0, 0]} />
            <Bar dataKey="Cost value" fill="#C0893D" radius={[4, 4, 0, 0]} />
            <Bar dataKey="Total" fill="#10262D" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ----------------- 4. Department Reports Charts -----------------
export function SourceSplitChart({ openCount, invitedCount }: { openCount: number; invitedCount: number }) {
  const data = [
    { route: 'Open public route', count: openCount },
    { route: 'Invited route', count: invitedCount }
  ];
  return (
    <div className="h-[170px] w-full mt-3">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, left: -20, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#D4DFDA" vertical={false} />
          <XAxis dataKey="route" tick={{ fontSize: 12, fill: '#10262D' }} stroke="#D4DFDA" />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#425A61' }} stroke="#D4DFDA" />
          <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #D4DFDA', fontSize: 13 }} />
          <Bar dataKey="count" radius={[5, 5, 0, 0]} barSize={48}>
            <Cell fill="#0A5E52" />
            <Cell fill="#C0893D" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ----------------- 5. Blocked Days Overlap Timeline -----------------
export function BlockedDaysTimeline({
  trialDays,
  ledger,
  merged
}: {
  trialDays: number;
  ledger: any[];
  merged: [number, number][];
}) {
  const bounded = (ledger ?? []).filter(
    (o) => typeof o.startDay === 'number' && typeof o.endDay === 'number' && o.endDay > o.startDay && o.status !== 'RESOLVED'
  );
  if (!bounded.length || !trialDays) return null;
  const maxD = Math.max(trialDays, 1);
  const ticks = [0, Math.round(maxD * 0.25), Math.round(maxD * 0.5), Math.round(maxD * 0.75), maxD];

  return (
    <div className="sheet p-4 md:p-5 mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <div>
          <p className="kicker text-teal">Two-sided delay attribution</p>
          <h3 className="font-semibold text-[15.5px]">Day 0–{maxD} blocked-day overlap timeline</h3>
        </div>
        <p className="text-[12px] text-muted">Overlapping delay intervals are unioned so shared days are counted once</p>
      </div>
      <div className="space-y-2.5">
        {bounded.map((o) => {
          const left = Math.max(0, Math.min(100, (o.startDay / maxD) * 100));
          const width = Math.max(1.5, Math.min(100 - left, ((o.endDay - o.startDay) / maxD) * 100));
          return (
            <div key={o.id} className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-2 md:gap-4 items-center text-[13px]">
              <div className="min-w-0">
                <p className="font-medium leading-snug">{o.title}</p>
                <p className="text-[11.5px] text-muted">{o.ownerOrganisation} · Day {o.startDay}–{o.endDay}</p>
              </div>
              <div className="relative h-7 rounded bg-paper border border-rule">
                <div
                  className="absolute top-1 bottom-1 rounded bg-amber-bg border border-[#C0893D] flex items-center justify-center font-mono text-[10.5px] font-semibold text-amber-text overflow-hidden"
                  style={{ left: `${left}%`, width: `${width}%` }}
                  title={`Blocked: Day ${o.startDay} to Day ${o.endDay}`}
                >
                  {o.endDay - o.startDay}d
                </div>
              </div>
            </div>
          );
        })}
        {/* Merged union bar */}
        <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-2 md:gap-4 items-center text-[13px] pt-2 border-t border-rule">
          <div className="min-w-0">
            <p className="font-semibold text-ink">Combined blocked union</p>
            <p className="text-[11.5px] text-muted">Unique days lost to delays</p>
          </div>
          <div>
            <div className="relative h-7 rounded bg-green-bg/60 border border-green-border">
              {(merged ?? []).map(([s, e], i) => (
                <div
                  key={i}
                  className="absolute top-1 bottom-1 rounded bg-ink flex items-center justify-center font-mono text-[10.5px] font-semibold text-white"
                  style={{ left: `${(s / maxD) * 100}%`, width: `${Math.max(1.5, ((e - s) / maxD) * 100)}%` }}
                >
                  {e - s}d blocked
                </div>
              ))}
            </div>
            <div className="flex justify-between font-mono text-[10.5px] text-muted mt-1">
              {ticks.map((t) => <span key={t}>Day {t}</span>)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ----------------- 6. 100-Stop Evidence Dot Matrix -----------------
export function PickupDotMatrix({
  total,
  matched,
  flags,
  addedIds
}: {
  total: number;
  matched: string[];
  flags: any[];
  addedIds?: string[];
}) {
  if (!total || total > 250) return null;
  const matchedSet = new Set(matched ?? []);
  const addedSet = new Set(addedIds ?? []);
  const flagById = new Map<string, string>();
  for (const f of flags ?? []) {
    const id = f.id ?? f.pickup_id;
    if (id && !flagById.has(id)) flagById.set(id, f.reason);
  }
  const repeatIds = new Set((flags ?? []).filter((f) => f.reason === 'repeat').map((f) => f.id ?? f.pickup_id));
  const ids = Array.from({ length: total }, (_, i) => `P${String(i + 1).padStart(3, '0')}`);

  return (
    <div className="rounded-lg border border-rule bg-paper/45 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="kicker">Schedule verification matrix ({total} scheduled stops)</p>
        <div className="flex flex-wrap gap-3 text-[11.5px] text-muted">
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-teal" />Verified</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-teal ring-2 ring-amber-border" />Newly added</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-teal ring-2 ring-red-text" />Had duplicate row</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-amber-bg border border-[#C0893D]" />Late</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-white border border-rule" />Unverified / absent</span>
        </div>
      </div>
      <div className="grid grid-cols-[repeat(10,minmax(0,1fr))] sm:grid-cols-[repeat(20,minmax(0,1fr))] gap-1">
        {ids.map((id) => {
          const isMatched = matchedSet.has(id);
          const isAdded = addedSet.has(id);
          const hasRepeat = repeatIds.has(id);
          const reason = flagById.get(id);
          const isLate = reason === 'late';
          const cls = isMatched
            ? isAdded
              ? 'bg-teal text-white ring-2 ring-amber-border'
              : hasRepeat
                ? 'bg-teal text-white ring-2 ring-red-text'
                : 'bg-teal/85 text-white'
            : isLate
              ? 'bg-amber-bg border border-[#C0893D] text-amber-text'
              : 'bg-white border border-rule text-muted';
          const label = isMatched
            ? `${id}: verified on time${isAdded ? ' (newly added)' : ''}${hasRepeat ? ' (also submitted as duplicate — counted once)' : ''}`
            : isLate
              ? `${id}: late in municipal log`
              : `${id}: not verified in claim or missing from city log`;
          return (
            <div
              key={id}
              title={label}
              aria-label={label}
              className={`aspect-square rounded-[3px] flex items-center justify-center font-mono text-[9px] font-medium select-none ${cls}`}
            >
              {id.slice(1)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
