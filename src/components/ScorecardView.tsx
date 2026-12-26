import { useState } from 'react';
import { motion } from 'framer-motion';
import type { BallRecord, MatchStatsSnapshot, MatchSummary } from '../types/krikbuzz';
import { BROADCAST_EASE, StaggerContainer, StaggerItem, TiltCard } from './MotionPrimitives';
import { ScorecardInsights } from './ScorecardInsights';
import { ManhattanChart3D } from './three/ManhattanChart3D';
import { WormGraph3D } from './three/WormGraph3D';

export function ScorecardView({
  match,
  stats,
  balls,
}: {
  match: MatchSummary;
  stats: MatchStatsSnapshot | null;
  balls: BallRecord[];
}) {
  const [selectedInnings, setSelectedInnings] = useState<number>(match.innings);
  const [chartView, setChartView] = useState<'3d' | '2d'>('3d');

  const batting = (stats?.batting ?? []).filter((b) => b.innings === selectedInnings);
  const bowling = (stats?.bowling ?? []).filter((b) => b.innings === selectedInnings);
  const overs = (stats?.overByOverRuns ?? []).filter((o) => o.innings === selectedInnings);
  const maxOverRuns = Math.max(12, ...overs.map((o) => o.runs));

  const inningsTeam =
    selectedInnings === match.innings ? match.battingTeam : match.bowlingTeam;
  const bowlingTeam =
    selectedInnings === match.innings ? match.bowlingTeam : match.battingTeam;

  return (
    <div className="space-y-6">
      {/* Header & Innings Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Match Scorecard & Analytics
          </h1>
          <p className="mt-1 text-xs text-slate-400 sm:text-sm">
            Authoritative figures aggregated directly from cycle {match.cycleId} deliveries
          </p>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg bg-[#121826] p-1 border border-white/[0.08]">
          {[1, 2].map((inn) => {
            const active = selectedInnings === inn;
            return (
              <button
                key={inn}
                type="button"
                onClick={() => setSelectedInnings(inn)}
                className={`relative whitespace-nowrap shrink-0 rounded-md px-4 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  active ? 'text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="innings-tab-bg"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                    className="absolute inset-0 rounded-md bg-emerald-400"
                  />
                )}
                <span className="relative z-10">Innings {inn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Key Performers Highlight Cards */}
      <StaggerContainer className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        <StaggerItem>
          <TiltCard className="p-4 sm:p-5">
            <div className="text-xs text-slate-400">Top scorer (active innings)</div>
            <div className="mt-2 text-xl font-semibold text-white">
              {stats?.topScorer?.batter ?? '—'}
            </div>
            <div className="mt-1 font-mono text-sm tabular-nums text-emerald-300">
              {stats?.topScorer
                ? `${stats.topScorer.runs} (${stats.topScorer.ballsFaced}) · SR ${stats.topScorer.strikeRate}`
                : 'No runs yet'}
            </div>
          </TiltCard>
        </StaggerItem>
        <StaggerItem>
          <TiltCard className="p-4 sm:p-5">
            <div className="text-xs text-slate-400">Best bowler (active innings)</div>
            <div className="mt-2 text-xl font-semibold text-white">
              {stats?.bestBowler?.bowler ?? '—'}
            </div>
            <div className="mt-1 font-mono text-sm tabular-nums text-amber-300">
              {stats?.bestBowler
                ? `${stats.bestBowler.wickets}/${stats.bestBowler.runsConceded} (${stats.bestBowler.overs} ov) · Econ ${stats.bestBowler.economy}`
                : 'No overs yet'}
            </div>
          </TiltCard>
        </StaggerItem>
        <StaggerItem className="sm:col-span-2 lg:col-span-1">
          <TiltCard className="p-4 sm:p-5">
            <div className="text-xs text-slate-400">Extras breakdown</div>
            <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-white">
              {stats?.extrasBreakdown.total ?? 0}
            </div>
            <div className="mt-1 font-mono text-xs tabular-nums text-slate-400">
              W {stats?.extrasBreakdown.wides ?? 0} · NB {stats?.extrasBreakdown.noballs ?? 0} · B{' '}
              {stats?.extrasBreakdown.byes ?? 0} · LB {stats?.extrasBreakdown.legbyes ?? 0}
            </div>
          </TiltCard>
        </StaggerItem>
      </StaggerContainer>

      {/* Over-by-Over Animated Manhattan Chart */}
      <section className="neon-panel rounded-2xl border border-white/[0.08] bg-[#121826] p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Runs per Over</h2>
            <p className="text-xs text-slate-400">
              {chartView === '3d'
                ? 'Drag to orbit 3D bars · Red crystal marks a wicket over'
                : 'Red dot indicates a wicket fell in that over'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {overs.length} {overs.length === 1 ? 'over' : 'overs'} recorded
            </span>
            <div
              role="group"
              aria-label="Chart view mode"
              className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#0B0F17] p-0.5"
            >
              {(['3d', '2d'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setChartView(v)}
                  aria-pressed={chartView === v}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium uppercase cursor-pointer transition-colors ${
                    chartView === v
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        {overs.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            Over-by-over data for Innings {selectedInnings} will appear as deliveries arrive.
          </div>
        ) : chartView === '3d' ? (
          <div className="mt-5">
            <ManhattanChart3D overs={overs} />
          </div>
        ) : (
          <div className="mt-6 flex h-44 items-end gap-2.5 overflow-x-auto pb-2">
            {overs.map((ov) => {
              const heightPct = Math.max(8, (ov.runs / maxOverRuns) * 100);
              return (
                <div
                  key={`${ov.innings}-${ov.over}`}
                  className="flex min-w-[38px] flex-1 flex-col items-center justify-end gap-1.5"
                >
                  <div className="flex items-center gap-1">
                    <span className="font-mono text-xs font-medium tabular-nums text-slate-200">
                      {ov.runs}
                    </span>
                    {ov.wickets > 0 && (
                      <span
                        title={`${ov.wickets} wicket${ov.wickets > 1 ? 's' : ''}`}
                        className="h-2 w-2 rounded-full bg-rose-400"
                      />
                    )}
                  </div>
                  <div className="relative flex h-28 w-full items-end overflow-hidden rounded-t-md bg-white/[0.04]">
                    <motion.div
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      transition={{ duration: 0.42, ease: BROADCAST_EASE }}
                      style={{
                        height: `${heightPct}%`,
                        transformOrigin: 'bottom',
                      }}
                      className={`w-full rounded-t-md ${
                        ov.runs >= 11
                          ? 'bg-amber-400'
                          : ov.runs >= 6
                            ? 'bg-emerald-400'
                            : 'bg-slate-400'
                      }`}
                    />
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">
                    Ov {ov.over}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3D Run-Chase Worm Ribbon */}
      <section className="neon-panel rounded-2xl border border-white/[0.08] bg-[#121826] p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">3D Run-Chase Worm Graph</h2>
            <p className="text-xs text-slate-400">
              Drag to orbit · Vertical crimson pins mark wicket falls across innings
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-400">
            Cycle {match.cycleId}
          </span>
        </div>
        <WormGraph3D
          overs={stats?.overByOverRuns ?? []}
          team1={match.innings === 1 ? match.battingTeam : match.bowlingTeam}
          team2={match.innings === 1 ? match.bowlingTeam : match.battingTeam}
        />
      </section>

      {/* Phase Breakdown, Fall of Wickets & Over-by-Over Mini Strips */}
      <ScorecardInsights
        balls={balls}
        cycleId={match.cycleId}
        selectedInnings={selectedInnings}
      />

      {/* Batting & Bowling Tables */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121826]">
          <div className="border-b border-white/[0.08] px-5 py-4">
            <h2 className="text-base font-semibold text-white">{inningsTeam} Batting</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[360px] text-xs sm:text-sm">
              <thead className="border-b border-white/[0.06] text-xs text-slate-400">
                <tr>
                  <th className="px-3 py-3 text-left font-medium sm:px-5">Batter</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-3">R</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-3">B</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-3">4s</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-3">6s</th>
                  <th className="px-3 py-3 text-right font-medium sm:px-5">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {batting.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400 sm:px-5">
                      No batting records yet for this innings.
                    </td>
                  </tr>
                ) : (
                  batting.map((row) => (
                    <tr
                      key={`${row.innings}-${row.batter}`}
                      className="transition-colors hover:bg-white/[0.03]"
                    >
                      <td className="px-3 py-3 sm:px-5">
                        <div className="font-medium text-white">{row.batter}</div>
                        <div className="text-[11px] text-slate-500 sm:text-xs">
                          {row.isOut ? row.dismissal ?? 'out' : 'not out'}
                        </div>
                      </td>
                      <td className="px-2 py-3 text-right font-mono font-semibold tabular-nums text-white sm:px-3">
                        {row.runs}
                      </td>
                      <td className="px-2 py-3 text-right font-mono tabular-nums text-slate-400 sm:px-3">
                        {row.ballsFaced}
                      </td>
                      <td className="px-2 py-3 text-right font-mono tabular-nums text-slate-300 sm:px-3">
                        {row.fours}
                      </td>
                      <td className="px-2 py-3 text-right font-mono tabular-nums text-slate-300 sm:px-3">
                        {row.sixes}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-300 sm:px-5">
                        {row.strikeRate}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121826]">
          <div className="border-b border-white/[0.08] px-5 py-4">
            <h2 className="text-base font-semibold text-white">{bowlingTeam} Bowling</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[320px] text-xs sm:text-sm">
              <thead className="border-b border-white/[0.06] text-xs text-slate-400">
                <tr>
                  <th className="px-3 py-3 text-left font-medium sm:px-5">Bowler</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-3">O</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-3">R</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-3">W</th>
                  <th className="px-3 py-3 text-right font-medium sm:px-5">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {bowling.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400 sm:px-5">
                      No bowling records yet for this innings.
                    </td>
                  </tr>
                ) : (
                  bowling.map((row) => (
                    <tr
                      key={`${row.innings}-${row.bowler}`}
                      className="transition-colors hover:bg-white/[0.03]"
                    >
                      <td className="px-3 py-3 sm:px-5">
                        <div className="font-medium text-white">{row.bowler}</div>
                        {(row.wides > 0 || row.noBalls > 0) && (
                          <div className="font-mono text-[11px] tabular-nums text-slate-500 sm:text-xs">
                            WD {row.wides} · NB {row.noBalls}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-3 text-right font-mono tabular-nums text-slate-300 sm:px-3">
                        {row.overs}
                      </td>
                      <td className="px-2 py-3 text-right font-mono tabular-nums text-slate-300 sm:px-3">
                        {row.runsConceded}
                      </td>
                      <td className="px-2 py-3 text-right font-mono font-semibold tabular-nums text-amber-300 sm:px-3">
                        {row.wickets}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-200 sm:px-5">
                        {row.economy}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
