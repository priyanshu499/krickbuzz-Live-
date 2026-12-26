import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Clock, Flag, Layers } from 'lucide-react';
import {
  computeFallOfWickets,
  computeOverStrips,
  computePhaseBreakdowns,
} from '../client/analytics';
import type { BallRecord } from '../types/krikbuzz';
import { BROADCAST_EASE } from './MotionPrimitives';

function getMiniBallStyle(b: BallRecord): { label: string; cls: string } {
  if (b.isWicket) return { label: 'W', cls: 'neon-chip-w bg-rose-500/20 text-rose-300 border-rose-500/40' };
  if (b.runsBatter === 6) return { label: '6', cls: 'neon-chip-6 bg-amber-400/25 text-amber-200 border-amber-400/45' };
  if (b.runsBatter === 4) return { label: '4', cls: 'neon-chip-4 bg-emerald-500/25 text-emerald-200 border-emerald-400/45' };
  if (b.extraType === 'wide') return { label: `${b.extras}w`, cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35' };
  if (b.extraType === 'noball') return { label: `${b.runsBatter}n`, cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35' };
  if (b.extraType === 'bye' || b.extraType === 'legbye') {
    return { label: `${b.extras}b`, cls: 'bg-slate-700/60 text-slate-200 border-white/15' };
  }
  if (b.runsBatter === 0) return { label: '•', cls: 'bg-white/[0.04] text-slate-400 border-white/10' };
  return { label: String(b.runsBatter), cls: 'bg-white/[0.08] text-slate-100 border-white/15' };
}

export function ScorecardInsights({
  balls,
  cycleId,
  selectedInnings,
}: {
  balls: BallRecord[];
  cycleId: number;
  selectedInnings: number;
}) {
  const phases = useMemo(
    () => computePhaseBreakdowns(balls, cycleId, selectedInnings),
    [balls, cycleId, selectedInnings]
  );
  const fow = useMemo(
    () => computeFallOfWickets(balls, cycleId, selectedInnings),
    [balls, cycleId, selectedInnings]
  );
  const overStrips = useMemo(
    () => computeOverStrips(balls, cycleId, selectedInnings),
    [balls, cycleId, selectedInnings]
  );

  const maxPhaseRuns = Math.max(20, ...phases.map((p) => p.runs));

  return (
    <div className="space-y-6">
      {/* Phase Splits + Fall of Wickets */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* T20 Phase Breakdown */}
        <section className="neon-panel rounded-2xl border border-white/[0.08] bg-[#121826] p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3.5">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">Innings Phase Breakdown</h2>
            </div>
            <span className="text-xs text-slate-400">Innings {selectedInnings}</span>
          </div>

          <div className="mt-4 space-y-4">
            {phases.map((phase) => {
              const widthPct = phase.legalBalls > 0 ? Math.max(6, (phase.runs / maxPhaseRuns) * 100) : 0;
              const barColor =
                phase.id === 'powerplay'
                  ? 'neon-bar-emerald bg-emerald-400'
                  : phase.id === 'middle'
                    ? 'bg-cyan-400'
                    : 'neon-bar-amber bg-amber-400';

              return (
                <div key={phase.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold text-white">{phase.label}</span>
                      <span className="ml-2 text-slate-500">{phase.range}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums text-slate-300 sm:gap-x-3">
                      <span>
                        <strong className="text-white">{phase.runs}/{phase.wickets}</strong>
                      </span>
                      <span className="text-slate-500">RR {phase.runRate}</span>
                      <span className="text-emerald-300">{phase.boundaries} bnd</span>
                      <span className="text-slate-500">{phase.dotPct}% dot</span>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#0B0F17]">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${widthPct}%` }}
                      transition={{ duration: 0.45, ease: BROADCAST_EASE }}
                      className={`h-full rounded-full ${barColor}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Fall of Wickets */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#121826] p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3.5">
            <div className="flex items-center gap-2">
              <Flag className="h-4 w-4 text-rose-400" />
              <h2 className="text-base font-semibold text-white">Fall of Wickets</h2>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {fow.length} {fow.length === 1 ? 'wicket' : 'wickets'}
            </span>
          </div>

          {fow.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              No wickets fallen in Innings {selectedInnings} yet.
            </div>
          ) : (
            <div className="mt-4 max-h-[210px] space-y-2 overflow-y-auto pr-1">
              {fow.map((item) => (
                <div
                  key={`${item.wicketNumber}-${item.overNotation}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0F17]/70 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {item.batter}
                      <span className="ml-1.5 font-normal text-slate-500">
                        {item.wicketType} b {item.bowler}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <span className="font-bold text-rose-300">
                      {item.score}-{item.wicketNumber}
                    </span>
                    <span className="ml-1.5 text-slate-500">({item.overNotation})</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Over-by-Over Mini Strips */}
      {overStrips.length > 0 && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#121826] p-5">
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3.5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-300" />
              <h2 className="text-base font-semibold text-white">Over-by-Over Timeline</h2>
            </div>
            <span className="text-xs text-slate-400">Most recent overs first</span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {overStrips.slice(0, 9).map((ov) => (
              <div
                key={ov.over}
                className="rounded-xl border border-white/[0.06] bg-[#0B0F17]/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold tabular-nums text-white">
                      Over {ov.over}
                    </span>
                    <span className="ml-2 truncate text-slate-400">{ov.bowler}</span>
                  </div>
                  <span className="font-mono font-semibold tabular-nums text-emerald-300">
                    {ov.runs} runs{ov.wickets > 0 ? ` · ${ov.wickets}W` : ''}
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {ov.balls.map((b) => {
                    const st = getMiniBallStyle(b);
                    return (
                      <span
                        key={b.seq}
                        title={`${b.over - 1}.${b.ballInOver} ${b.batter} (${b.totalRuns})`}
                        className={`flex h-6 min-w-[24px] items-center justify-center rounded border px-1 font-mono text-[10px] font-semibold tabular-nums ${st.cls}`}
                      >
                        {st.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
