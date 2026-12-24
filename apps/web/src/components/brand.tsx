import type { ReactNode } from 'react';
import { BRAND } from '../lib/brand';

export function Logo({ size = 30, tone = 'ink', withWord = true }: { size?: number; tone?: 'ink' | 'white'; withWord?: boolean }) {
  const ink = tone === 'white' ? '#FFFFFF' : '#152E35';
  const teal = tone === 'white' ? '#FFFFFF' : '#006357';
  const leaf = tone === 'white' ? '#FFFFFF' : '#FFFFFF';
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <g fill="none" stroke={teal} strokeWidth="2.2" strokeLinejoin="round">
          <path d="M5 6.5h14.5l4 4V26H5z" fill={leaf} />
          <path d="M9.5 4.5h13l4 4" opacity="0.55" />
        </g>
        <g fill="none" stroke={ink} strokeWidth="2" strokeLinecap="square">
          <path d="M9 21.5h4.5V17" />
          <path d="M13.5 17h4.5v-4.5" />
        </g>
        <rect x="17" y="11.5" width="3" height="3" fill={teal} />
      </svg>
      {withWord && (
        <span className="font-semibold tracking-[0.04em] text-[19px]" style={{ color: tone === 'white' ? '#FFFFFF' : '#152E35' }}>
          {BRAND.name}
        </span>
      )}
    </span>
  );
}

const STARTUP_MARKS: Record<string, ReactNode> = {
  looproute: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M6 15a6 6 0 1 1 6 6H9" />
      <circle cx="17" cy="8" r="2" fill="currentColor" stroke="none" />
    </g>
  ),
  wardpath: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 18l6-12 4 8 6-10" />
      <circle cx="10" cy="6" r="1.8" fill="currentColor" stroke="none" />
    </g>
  ),
  civicloop: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="5" y="5" width="14" height="14" rx="4" />
      <path d="M5 12h14M12 5v14" opacity="0.6" />
    </g>
  ),
  cleanarc: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M5 19a9 9 0 0 1 14-7" />
      <path d="M19 5v5h-5" />
      <circle cx="8" cy="19" r="1.8" fill="currentColor" stroke="none" />
    </g>
  ),
  streetleaf: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 20V8" />
      <path d="M12 12c0-4 4-6 8-5-1 4-4 6-8 5z" fill="currentColor" stroke="none" opacity="0.85" />
    </g>
  ),
  routeworks: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="5" y="5" width="5" height="5" /><rect x="14" y="14" width="5" height="5" />
      <path d="M10 7.5h4.5V14" strokeDasharray="2 2" />
    </g>
  ),
  urbantrace: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M5 19V5M12 19V9M19 19V3" />
      <circle cx="19" cy="3" r="1.8" fill="currentColor" stroke="none" />
    </g>
  ),
  wardfleet: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M5 17h10l3-5h2v5" />
      <circle cx="8" cy="18" r="2" /><circle cx="17" cy="18" r="2" />
      <path d="M5 12h7" />
    </g>
  )
};

export function StartupMark({ name, size = 24, className = '' }: { name: string; size?: number; className?: string }) {
  const key = name.toLowerCase().replace(/[^a-z]/g, '');
  const mark = STARTUP_MARKS[key];
  const initials = name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '·';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded border border-rule bg-white text-teal ${className}`}
      style={{ width: size + 8, height: size + 8 }}
      aria-hidden="true"
    >
      {mark ? (
        <svg width={size} height={size} viewBox="0 0 24 24">{mark}</svg>
      ) : (
        <span className="text-[11px] font-semibold tracking-wide">{initials}</span>
      )}
    </span>
  );
}

export function RouteDiagram({ compact = false }: { compact?: boolean }) {
  const stops = Array.from({ length: 16 }, (_, i) => i);
  return (
    <svg viewBox="0 0 520 300" role="img" aria-label="Illustrative VAD-01 route diagram: 100-stop schematic with target line at 90 and one flagged repeated pickup" className="w-full h-auto">
      <rect x="0" y="0" width="520" height="300" fill="#FFFFFF" />
      <g fontFamily="IBM Plex Sans, sans-serif" fontSize="11" fill="#465F64">
        <text x="24" y="28" fontWeight="600" fill="#152E35">Illustrative pilot · VAD-01</text>
        <text x="24" y="44">Ward route schematic · 100 scheduled stops · target 90%</text>
      </g>
      <g stroke="#CFDBD6" strokeWidth="1">
        <line x1="24" y1="234" x2="496" y2="234" />
        <line x1="24" y1="234" x2="24" y2="60" />
      </g>
      {/* 16 schematic stops on a stepped route; each stands for 6 or 7 of the 100 */}
      {stops.map((i) => {
        const x = 40 + i * 28;
        const y = 200 - Math.round(18 * Math.sin((i / 15) * Math.PI));
        const flagged = i === 11; // repeat marker
        const matched = i < 14; // 14/16 ~ 88 schematic stops
        return (
          <g key={i}>
            {flagged && (
              <g>
                <circle cx={x} cy={y - 6} r="8" fill="none" stroke="#A33325" strokeWidth="1.5" strokeDasharray="3 2" />
                <text x={x} y={y - 26} textAnchor="middle" fontSize="10" fill="#A33325" fontWeight="600">repeat</text>
                <line x1={x} y1={y - 20} x2={x} y2={y - 14} stroke="#A33325" strokeWidth="1.2" />
              </g>
            )}
            <circle cx={x} cy={y} r={matched ? 4.5 : 3.5} fill={flagged ? '#A33325' : matched ? '#006357' : '#FFFFFF'} stroke={matched ? '#006357' : '#465F64'} strokeWidth="1.4" />
          </g>
        );
      })}
      <path d="M40 200 Q140 150 210 176 T380 172 T480 196" fill="none" stroke="#006357" strokeWidth="1.6" opacity="0.35" strokeDasharray="2 4" />
      {/* Target line fixed at 90% */}
      <line x1="24" y1="76" x2="496" y2="76" stroke="#006357" strokeWidth="1.4" strokeDasharray="5 4" />
      <rect x="350" y="66" width="128" height="20" rx="3" fill="#E4F1EC" />
      <text x="358" y="80" fontFamily="IBM Plex Sans, sans-serif" fontSize="11" fill="#006357" fontWeight="600">Target line · 90 of 100</text>
      <g fontFamily="IBM Plex Mono, monospace" fontSize="10" fill="#465F64">
        <text x="24" y="258">P001</text>
        <text x="466" y="258">P100</text>
        <text x="24" y="282">Exact matches only. A repeated ID is flagged, never counted twice. Missing city log stays unverified.</text>
      </g>
      {!compact && (
        <g>
          <rect x="24" y="90" width="198" height="24" rx="4" fill="#FFF1D8" />
          <text x="34" y="106" fontFamily="IBM Plex Sans, sans-serif" fontSize="11" fill="#804409">First claim: 88 of 100 verified · 2 short</text>
        </g>
      )}
    </svg>
  );
}

export function WardGrid({ sites, labelled = true }: { sites: { key: string; cleared: boolean }[]; labelled?: boolean }) {
  return (
    <div>
      <svg viewBox="0 0 320 130" role="img" aria-label={`Illustrative five-ward grid: ${sites.filter((s) => s.cleared).length} of ${sites.length || 5} wards cleared`} className="w-full h-auto max-w-[320px]">
        <g fontFamily="IBM Plex Sans, sans-serif">
          {['A', 'B', 'C', 'D', 'E'].map((key, i) => {
            const found = sites.find((s) => s.key === key);
            const cleared = Boolean(found?.cleared);
            const col = i < 3 ? i : i - 2;
            const row = i < 3 ? 0 : 1;
            const x = 16 + col * 98 + (row ? 30 : 0);
            const y = 14 + row * 58;
            return (
              <g key={key}>
                <rect x={x} y={y} width="86" height="44" rx="5" fill={cleared ? '#E4F1EC' : '#FFF1D8'} stroke={cleared ? '#006357' : '#B9A06A'} strokeWidth="1.2" />
                <text x={x + 10} y={y + 20} fontSize="12" fontWeight="600" fill={cleared ? '#006357' : '#804409'}>Ward {key}</text>
                <text x={x + 10} y={y + 35} fontSize="10" fill={cleared ? '#006357' : '#804409'}>{cleared ? 'Permission recorded' : 'Permission due'}</text>
              </g>
            );
          })}
        </g>
      </svg>
      {labelled && (
        <p className="text-[12px] text-muted mt-1">Illustrative schematic, not a map. Text list: {sites.length ? sites.map((s) => `Ward ${s.key} ${s.cleared ? 'cleared' : 'pending'}`).join('; ') : 'no clearances recorded yet'}.</p>
      )}
    </div>
  );
}
