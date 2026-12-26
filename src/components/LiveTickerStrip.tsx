import { useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { computePulseMetrics, computeWinProbability } from '../client/analytics';
import type { BallRecord, MatchStatsSnapshot, MatchSummary } from '../types/krikbuzz';

type TabTarget = 'live' | 'scorecard' | 'predict' | 'chat';

export function LiveTickerStrip({
  match,
  stats,
  balls,
  onNavigate,
}: {
  match: MatchSummary;
  stats: MatchStatsSnapshot | null;
  balls: BallRecord[];
  onNavigate: (tab: TabTarget) => void;
}) {
  const items = useMemo(() => {
    const winProb = computeWinProbability(match, stats);
    const pulse = computePulseMetrics(match, balls);
    const list: Array<{ label: string; value: string; accent: string; tab: TabTarget }> = [
      {
        label: 'Edge',
        value: `${winProb.favored} ${Math.max(winProb.teamAPct, winProb.teamBPct)}%`,
        accent: 'text-emerald-300',
        tab: 'live',
      },
      {
        label: 'Partnership',
        value: `${pulse.partnershipRuns} (${pulse.partnershipBalls})`,
        accent: 'text-white',
        tab: 'live',
      },
      {
        label: 'Last 3 ov RR',
        value: pulse.recentRunRate,
        accent: 'text-amber-300',
        tab: 'scorecard',
      },
    ];

    if (stats?.topScorer) {
      list.push({
        label: 'Top bat',
        value: `${stats.topScorer.batter} ${stats.topScorer.runs} (${stats.topScorer.ballsFaced})`,
        accent: 'text-emerald-300',
        tab: 'scorecard',
      });
    }
    if (stats?.bestBowler) {
      list.push({
        label: 'Best bowl',
        value: `${stats.bestBowler.bowler} ${stats.bestBowler.wickets}/${stats.bestBowler.runsConceded}`,
        accent: 'text-amber-300',
        tab: 'scorecard',
      });
    }

    list.push({
      label: 'Next lock',
      value: `Over ${match.nextPredictableOver}`,
      accent: 'text-sky-300',
      tab: 'predict',
    });

    return list;
  }, [match, stats, balls]);

  return (
    <div
      aria-label="Match quick stats"
      className="neon-ticker mb-4 flex items-center gap-2 overflow-x-auto rounded-xl border border-white/[0.06] bg-[#0F1522] px-2.5 py-2 sm:mb-5 sm:px-3"
    >
      <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-500 pr-2 border-r border-white/[0.08]">
        Pulse
      </span>
      <div className="flex items-center gap-1.5">
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => onNavigate(item.tab)}
            className="group inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <span className="text-slate-400">{item.label}</span>
            <span className={`font-mono font-semibold tabular-nums ${item.accent}`}>
              {item.value}
            </span>
            <ArrowUpRight className="h-3 w-3 text-slate-600 transition-colors group-hover:text-slate-300" />
          </button>
        ))}
      </div>
    </div>
  );
}
