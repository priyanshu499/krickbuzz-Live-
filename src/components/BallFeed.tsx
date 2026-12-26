import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import type { BallRecord } from '../types/krikbuzz';
import { BROADCAST_EASE, useMotionMode } from './MotionPrimitives';

type FeedFilter = 'all' | 'boundaries' | 'wickets' | 'extras';

const FILTERS: Array<{ id: FeedFilter; label: string }> = [
  { id: 'all', label: 'All balls' },
  { id: 'boundaries', label: '4s & 6s' },
  { id: 'wickets', label: 'Wickets' },
  { id: 'extras', label: 'Extras' },
];

function getOutcomeTag(ball: BallRecord): { label: string; style: string } {
  if (ball.isWicket) return { label: 'W', style: 'neon-chip-w bg-rose-500/20 text-rose-300 border-rose-500/35' };
  if (ball.runsBatter === 6) return { label: '6', style: 'neon-chip-6 bg-amber-400/25 text-amber-200 border-amber-400/45' };
  if (ball.runsBatter === 4) return { label: '4', style: 'neon-chip-4 bg-emerald-500/25 text-emerald-200 border-emerald-400/45' };
  if (ball.extraType !== 'none') {
    const abbr =
      ball.extraType === 'wide' ? 'WD' : ball.extraType === 'noball' ? 'NB' : ball.extraType === 'bye' ? 'B' : 'LB';
    return { label: `${ball.extras}${abbr}`, style: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  }
  return { label: String(ball.runsBatter), style: 'bg-white/[0.06] text-slate-200 border-white/10' };
}

export function BallFeed({
  balls,
}: {
  balls: BallRecord[];
}) {
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
  const { mode } = useMotionMode();

  const filtered = useMemo(() => {
    const reversed = [...balls].reverse();
    switch (filter) {
      case 'boundaries':
        return reversed.filter((b) => b.runsBatter === 4 || b.runsBatter === 6);
      case 'wickets':
        return reversed.filter((b) => b.isWicket);
      case 'extras':
        return reversed.filter((b) => b.extraType !== 'none');
      default:
        return reversed.slice(0, 30);
    }
  }, [balls, filter]);

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#121826] p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Ball-by-Ball Commentary</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Click any delivery card to inspect full scoring breakdown
          </p>
        </div>

        {/* Segmented filter bar with sliding layoutId active indicator */}
        <div
          role="tablist"
          aria-label="Filter deliveries"
          className="flex w-full items-center gap-1 overflow-x-auto rounded-lg bg-[#0B0F17] p-1 sm:inline-flex sm:w-auto"
        >
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setFilter(f.id)}
                className={`relative whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="ball-filter-active"
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                    className="absolute inset-0 rounded-md bg-white/[0.1]"
                  />
                )}
                <span className="relative z-10">{f.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 space-y-2.5">
        {filtered.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            No deliveries match this filter in the current cycle yet.
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {filtered.map((ball) => {
              const outcome = getOutcomeTag(ball);
              const isExpanded = expandedSeq === ball.seq;
              return (
                <motion.div
                  key={ball.seq}
                  layout={mode !== 'reduced'}
                  initial={mode === 'reduced' ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.985 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.24, ease: BROADCAST_EASE }}
                  className="overflow-hidden rounded-xl border border-white/[0.06] bg-[#0B0F17]/60 transition-colors hover:border-white/[0.14]"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedSeq(isExpanded ? null : ball.seq)}
                    aria-expanded={isExpanded}
                    className="flex w-full items-start gap-3 p-3 text-left cursor-pointer sm:gap-4 sm:p-4"
                  >
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border font-mono text-sm font-bold tabular-nums ${outcome.style}`}
                    >
                      {outcome.label}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono font-semibold tabular-nums text-slate-200">
                          {ball.over - 1}.{ball.ballInOver}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-300">
                          {ball.bowler} to {ball.batter}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-500">#{ball.seq}</span>
                        {ball.commentarySource && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                ball.commentarySource === 'ai'
                                  ? 'text-emerald-400/90'
                                  : 'text-slate-500'
                              }
                            >
                              {ball.commentarySource === 'ai' ? 'AI' : 'Auto'}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-1 text-sm leading-relaxed text-slate-200">
                        {ball.commentary || 'Updating commentary...'}
                      </p>
                    </div>

                    <motion.div
                      animate={{ rotate: isExpanded ? 180 : 0 }}
                      transition={{ duration: 0.18, ease: BROADCAST_EASE }}
                      className="mt-1 shrink-0 text-slate-500"
                    >
                      <ChevronDown className="h-4 w-4" />
                    </motion.div>
                  </button>

                  {/* Smooth accordion expand card detail */}
                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.22, ease: BROADCAST_EASE }}
                        className="overflow-hidden border-t border-white/[0.06] bg-[#121826]/70"
                      >
                        <div className="grid grid-cols-2 gap-3 px-4 py-3 text-xs sm:grid-cols-4">
                          <div>
                            <div className="text-slate-500">Bat runs</div>
                            <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-100">
                              {ball.runsBatter}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">Extras</div>
                            <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-100">
                              {ball.extras} ({ball.extraType})
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">Total runs</div>
                            <div className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-300">
                              +{ball.totalRuns}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">Legal delivery</div>
                            <div className="mt-0.5 font-medium text-slate-100">
                              {ball.isLegal ? 'Yes' : 'No (re-bowled)'}
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </AnimatePresence>
        )}
      </div>
    </section>
  );
}
