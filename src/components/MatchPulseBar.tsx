import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, TrendingUp } from 'lucide-react';
import { computePulseMetrics, computeWinProbability } from '../client/analytics';
import type { BallRecord, MatchStatsSnapshot, MatchSummary } from '../types/krikbuzz';
import { BROADCAST_EASE, RollingNumber } from './MotionPrimitives';

function getBallLabel(ball: BallRecord): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'noball') return `${ball.runsBatter}+nb`;
  if (ball.extraType === 'bye') return `${ball.extras}b`;
  if (ball.extraType === 'legbye') return `${ball.extras}lb`;
  return String(ball.runsBatter);
}

export function MatchPulseBar({
  match,
  stats,
  balls,
}: {
  match: MatchSummary;
  stats: MatchStatsSnapshot | null;
  balls: BallRecord[];
}) {
  const [hoveredSeq, setHoveredSeq] = useState<number | null>(null);

  const winProb = useMemo(() => computeWinProbability(match, stats), [match, stats]);
  const pulse = useMemo(() => computePulseMetrics(match, balls), [match, balls]);

  const hoveredBall =
    hoveredSeq !== null ? pulse.last12.find((b) => b.seq === hoveredSeq) ?? null : null;

  return (
    <section
      aria-label="Live match momentum and win probability"
      className="neon-panel grid gap-4 rounded-2xl border border-white/[0.08] bg-[#121826] p-4 sm:p-5 md:grid-cols-2 lg:grid-cols-12"
    >
      {/* Win Probability Split Gauge */}
      <div className="flex flex-col justify-between gap-3 md:col-span-2 lg:col-span-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>Win Probability</span>
          </div>
          <span className="text-[11px] text-slate-400">{winProb.swingNote}</span>
        </div>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between text-sm">
            <div className="flex items-baseline gap-2">
              <span className="font-semibold text-white">{winProb.teamAName}</span>
              <span className="font-mono text-lg font-bold tabular-nums text-emerald-300">
                <RollingNumber value={winProb.teamAPct} />%
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-lg font-bold tabular-nums text-amber-300">
                <RollingNumber value={winProb.teamBPct} />%
              </span>
              <span className="font-semibold text-white">{winProb.teamBName}</span>
            </div>
          </div>

          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#0B0F17]">
            <motion.div
              className="neon-bar-emerald h-full bg-gradient-to-r from-emerald-500 to-emerald-400"
              initial={false}
              animate={{ width: `${winProb.teamAPct}%` }}
              transition={{ duration: 0.45, ease: BROADCAST_EASE }}
            />
            <div className="h-full w-[2px] shrink-0 bg-[#0B0F17]" />
            <motion.div
              className="neon-bar-amber h-full flex-1 bg-gradient-to-r from-amber-400 to-amber-500"
              initial={false}
              transition={{ duration: 0.45, ease: BROADCAST_EASE }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/[0.06] pt-2.5 text-xs text-slate-400">
          <span className="tabular-nums">
            Partnership{' '}
            <strong className="font-mono text-slate-100">
              {pulse.partnershipRuns} ({pulse.partnershipBalls})
            </strong>
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="tabular-nums">
            Dot <strong className="font-mono text-slate-100">{pulse.dotBallPct}%</strong>
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="tabular-nums">
            Boundary <strong className="font-mono text-emerald-300">{pulse.boundaryPct}%</strong>
          </span>
        </div>
      </div>

      {/* Recent 12-Ball Momentum Sparkline */}
      <div className="flex flex-col justify-between gap-2 border-t border-white/[0.06] pt-4 md:col-span-1 lg:col-span-4 lg:border-t-0 lg:border-l lg:pl-5 lg:pt-0">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <TrendingUp className="h-3.5 w-3.5 text-amber-300" />
            <span>Last 12 Deliveries</span>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            {hoveredBall
              ? `${hoveredBall.over - 1}.${hoveredBall.ballInOver} · ${hoveredBall.batter} ${getBallLabel(hoveredBall)}`
              : `Recent RR ${pulse.recentRunRate}`}
          </span>
        </div>

        {pulse.last12.length === 0 ? (
          <div className="flex h-16 items-center justify-center rounded-lg bg-[#0B0F17]/70 text-xs text-slate-500">
            Waiting for live deliveries
          </div>
        ) : (
          <div className="flex h-16 items-end gap-1 rounded-lg bg-[#0B0F17]/70 px-2 py-2 sm:gap-1.5 sm:px-3">
            {pulse.last12.map((ball) => {
              const heightPct = ball.isWicket
                ? 86
                : Math.max(18, Math.min(100, (ball.totalRuns / 6) * 100));
              const barColor = ball.isWicket
                ? 'neon-bar-rose bg-rose-500'
                : ball.runsBatter === 6
                  ? 'neon-bar-amber bg-amber-400'
                  : ball.runsBatter === 4
                    ? 'neon-bar-emerald bg-emerald-400'
                    : ball.totalRuns === 0
                      ? 'bg-slate-600/70'
                      : 'bg-cyan-400/85';
              return (
                <button
                  key={ball.seq}
                  type="button"
                  onMouseEnter={() => setHoveredSeq(ball.seq)}
                  onMouseLeave={() => setHoveredSeq(null)}
                  onFocus={() => setHoveredSeq(ball.seq)}
                  onBlur={() => setHoveredSeq(null)}
                  aria-label={`Over ${ball.over - 1}.${ball.ballInOver}: ${ball.batter} scored ${getBallLabel(ball)}`}
                  className="group flex h-full flex-1 flex-col items-center justify-end gap-1 cursor-pointer"
                >
                  <motion.div
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={{ duration: 0.28, ease: BROADCAST_EASE }}
                    style={{ height: `${heightPct}%`, transformOrigin: 'bottom' }}
                    className={`w-full rounded-t-[3px] transition-opacity ${barColor} ${
                      hoveredSeq !== null && hoveredSeq !== ball.seq ? 'opacity-45' : 'opacity-100'
                    }`}
                  />
                  <span className="font-mono text-[9px] leading-none tabular-nums text-slate-500 group-hover:text-white">
                    {ball.isWicket ? 'W' : ball.totalRuns}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Projected Score / Chase Pace */}
      <div className="flex flex-col justify-between gap-2 border-t border-white/[0.06] pt-4 md:col-span-1 md:border-l md:pl-5 lg:col-span-3 lg:border-t-0 lg:pt-0">
        <div className="text-xs font-medium text-slate-300">
          {match.innings === 1 ? 'Projected Total' : 'Chase Pace'}
        </div>

        {match.innings === 1 ? (
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-[#0B0F17]/70 px-2.5 py-2 text-center">
              <div className="text-[10px] text-slate-500">CRR</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white">
                {pulse.projectedAtCrr}
              </div>
            </div>
            <div className="rounded-lg bg-[#0B0F17]/70 px-2.5 py-2 text-center">
              <div className="text-[10px] text-slate-500">10/ov</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-300">
                {pulse.projectedAt10}
              </div>
            </div>
            <div className="rounded-lg bg-[#0B0F17]/70 px-2.5 py-2 text-center">
              <div className="text-[10px] text-slate-500">12/ov</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-amber-300">
                {pulse.projectedAt12}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-[#0B0F17]/70 px-3 py-2">
              <div className="text-[10px] text-slate-500">At CRR Finish</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-300">
                {pulse.projectedAtCrr}
              </div>
            </div>
            <div className="rounded-lg bg-[#0B0F17]/70 px-3 py-2">
              <div className="text-[10px] text-slate-500">Req. Rate</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-amber-300">
                {stats?.scoreboard.requiredRunRate ?? '—'}
              </div>
            </div>
          </div>
        )}

        <div className="text-[11px] text-slate-500 tabular-nums">
          {Math.ceil(pulse.remainingOvers)} overs left in innings {match.innings}
        </div>
      </div>
    </section>
  );
}
