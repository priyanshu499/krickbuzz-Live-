import { AnimatePresence, motion } from 'framer-motion';
import { Radio, RefreshCw, Trophy, WifiOff } from 'lucide-react';
import type {
  BallRecord,
  ConnectionState,
  MatchStatsSnapshot,
  MatchSummary,
} from '../types/krikbuzz';
import {
  BROADCAST_EASE,
  RollingNumber,
  StaggerContainer,
  StaggerItem,
  TiltCard,
  useMotionMode,
} from './MotionPrimitives';
import { FloodlightParticles3D } from './three/FloodlightParticles3D';

const HERO_IMAGE = '/src/assets/images/stadium_night_hero_1797950890361.jpg';

function getBallBadgeStyle(ball: BallRecord): { label: string; className: string } {
  if (ball.isWicket) {
    return { label: 'W', className: 'neon-chip-w bg-rose-500/20 text-rose-300 border-rose-500/40' };
  }
  if (ball.extraType === 'wide') {
    return { label: `${ball.extras}wd`, className: 'bg-amber-500/15 text-amber-300 border-amber-500/35' };
  }
  if (ball.extraType === 'noball') {
    return {
      label: ball.runsBatter > 0 ? `${ball.runsBatter}+nb` : 'nb',
      className: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    };
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return {
      label: `${ball.extras}${ball.extraType === 'bye' ? 'b' : 'lb'}`,
      className: 'bg-slate-700/60 text-slate-200 border-white/15',
    };
  }
  if (ball.runsBatter === 6) {
    return { label: '6', className: 'neon-chip-6 bg-amber-400/25 text-amber-200 border-amber-400/50' };
  }
  if (ball.runsBatter === 4) {
    return { label: '4', className: 'neon-chip-4 bg-emerald-500/25 text-emerald-200 border-emerald-400/50' };
  }
  if (ball.runsBatter === 0) {
    return { label: '0', className: 'bg-white/[0.05] text-slate-400 border-white/10' };
  }
  return { label: String(ball.runsBatter), className: 'bg-white/[0.08] text-slate-100 border-white/15' };
}

function getBurstInfo(ball: BallRecord | null): { text: string; sub: string; tone: string } | null {
  if (!ball) return null;
  if (ball.isWicket) {
    return {
      text: 'WICKET',
      sub: `${ball.dismissedBatter ?? ball.batter} · ${ball.wicketType ?? 'out'}`,
      tone: 'from-rose-600/90 via-rose-500/80 to-rose-700/90 text-white border-rose-300/40',
    };
  }
  if (ball.runsBatter === 6) {
    return {
      text: 'SIX',
      sub: `${ball.batter} clears the rope off ${ball.bowler}`,
      tone: 'from-amber-500/90 via-amber-400/85 to-orange-500/90 text-slate-950 border-amber-200/50',
    };
  }
  if (ball.runsBatter === 4) {
    return {
      text: 'FOUR',
      sub: `${ball.batter} strikes a boundary`,
      tone: 'from-emerald-500/90 via-emerald-400/85 to-teal-500/90 text-slate-950 border-emerald-200/50',
    };
  }
  return null;
}

function ConnectionStatusText({ state }: { state: ConnectionState }) {
  if (state === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
        </span>
        Live feed
      </span>
    );
  }
  if (state === 'replaying' || state === 'reconnecting' || state === 'connecting') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        {state === 'replaying' ? 'Syncing missed balls' : 'Reconnecting'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-300">
      <WifiOff className="h-3.5 w-3.5" />
      Polling fallback
    </span>
  );
}

export function LiveScoreboard({
  match,
  stats,
  balls,
  connectionState,
  lastBallEvent,
  inningsSummaries,
  burstVisible,
}: {
  match: MatchSummary;
  stats: MatchStatsSnapshot | null;
  balls: BallRecord[];
  connectionState: ConnectionState;
  lastBallEvent: BallRecord | null;
  inningsSummaries: Array<{ innings: number; highlights: [string, string, string] }>;
  burstVisible: boolean;
}) {
  const { allowBursts, mode } = useMotionMode();
  const burst = burstVisible && allowBursts ? getBurstInfo(lastBallEvent) : null;

  const currentOverBalls = balls
    .filter((b) => b.innings === match.innings && b.over === match.currentOver)
    .slice(-10);

  const overProgress = ((match.legalBalls % 6) / 6) * 100;
  const activeBatters = stats?.currentBatters ?? [];
  const batterCards = activeBatters.map((name) => {
    const found = stats?.batting.find((b) => b.innings === match.innings && b.batter === name);
    return (
      found ?? {
        innings: match.innings,
        batter: name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: '0.0',
        isOut: false,
        dismissal: null,
      }
    );
  });

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const activeBowler = latestBall
    ? stats?.bowling.find((bw) => bw.innings === match.innings && bw.bowler === latestBall.bowler) ?? null
    : stats?.bestBowler ?? null;

  const neonCardState = burst
    ? lastBallEvent?.isWicket
      ? 'neon-score-card-wicket'
      : lastBallEvent?.runsBatter === 6
        ? 'neon-score-card-six'
        : 'neon-score-card-four'
    : 'neon-score-card';

  return (
    <div className="space-y-6">
      {/* Hero Stadium Scoreboard */}
      <div className={`relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121826] transition-all duration-300 ${neonCardState}`}>
        <div className="relative min-h-[220px] w-full sm:min-h-[260px]">
          <img
            src={HERO_IMAGE}
            alt="Modern international cricket stadium at night under floodlights"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover object-center opacity-60"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0F17] via-[#0B0F17]/72 to-[#0B0F17]/38" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B0F17]/88 via-[#0B0F17]/40 to-transparent" />
          <FloodlightParticles3D lastBallEvent={lastBallEvent} mode={mode} />

          {/* Kinetic boundary/wicket flash burst — positioned below metadata row so Live feed is never covered */}
          <AnimatePresence>
            {burst && (
              <motion.div
                key={`burst-${lastBallEvent?.seq}`}
                initial={{ opacity: 0, scale: 0.9, y: -8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 1.03, y: -6 }}
                transition={{ duration: 0.26, ease: BROADCAST_EASE }}
                className={`absolute top-12 right-3 z-30 rounded-xl border bg-gradient-to-r px-3 py-1.5 shadow-2xl sm:top-14 sm:right-6 sm:px-4 sm:py-2 md:top-[76px] md:right-auto md:left-1/2 md:-translate-x-1/2 ${burst.tone}`}
              >
                <div className="font-display text-lg font-extrabold leading-none tracking-tight sm:text-2xl">
                  {burst.text}
                </div>
                <div className="mt-0.5 max-w-[160px] truncate text-[11px] font-medium opacity-90 sm:max-w-none sm:text-xs">
                  {burst.sub}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="relative z-20 flex flex-col justify-between gap-5 p-4 sm:gap-6 sm:p-6 md:p-8">
            {/* Top metadata line — clean unboxed typography */}
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-300 sm:text-xs">
                <span className="font-medium text-white">{match.title}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>Inn {match.innings}/2</span>
                <span aria-hidden="true" className="hidden text-slate-600 sm:inline">·</span>
                <span className="hidden sm:inline">Cycle {match.cycleId}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono tabular-nums text-slate-400">#{match.lastSeq}</span>
              </div>
              <ConnectionStatusText state={connectionState} />
            </div>

            {/* Score & Teams */}
            <div className="flex flex-col gap-5 sm:gap-6 md:flex-row md:items-end md:justify-between">
              <div className="min-w-0">
                <div className="text-xs font-medium text-emerald-300 sm:text-sm">
                  {match.battingTeam} batting against {match.bowlingTeam}
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <div className="neon-score-text font-display text-5xl font-extrabold leading-none tracking-tight text-white sm:text-6xl md:text-7xl">
                    <RollingNumber value={match.runs} />
                    <span className="text-slate-500">/</span>
                    <RollingNumber value={match.wickets} />
                  </div>
                  <div className="font-mono text-lg font-medium tabular-nums text-slate-300 sm:text-xl">
                    (<RollingNumber value={match.overs} /> ov)
                  </div>
                </div>

                {/* Live Chase / Run Rate line */}
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-300">
                  <span className="tabular-nums">
                    Current RR <strong className="font-mono text-white">{match.runRate}</strong>
                  </span>
                  {match.innings === 2 && match.target !== null && stats && stats.scoreboard.requiredRuns !== null && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="tabular-nums">
                        Target <strong className="font-mono text-amber-300">{match.target}</strong>
                      </span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="tabular-nums">
                        Need <strong className="font-mono text-white">{stats.scoreboard.requiredRuns}</strong> off{' '}
                        <strong className="font-mono text-white">{stats.scoreboard.remainingLegalBalls}</strong> balls
                        {stats.scoreboard.requiredRunRate ? ` (RRR ${stats.scoreboard.requiredRunRate})` : ''}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Current Over Ribbon */}
              <div className="w-full max-w-sm space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span>Over {match.currentOver} balls</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {match.legalBalls % 6}/6 legal
                  </span>
                </div>
                <div className="flex min-h-[38px] flex-wrap items-center gap-1.5">
                  <AnimatePresence initial={false}>
                    {currentOverBalls.length === 0 ? (
                      <span className="text-xs text-slate-400">First ball of Over {match.currentOver} upcoming</span>
                    ) : (
                      currentOverBalls.map((b) => {
                        const style = getBallBadgeStyle(b);
                        return (
                          <motion.div
                            key={b.seq}
                            layout
                            initial={mode === 'reduced' ? { opacity: 0 } : { opacity: 0, scale: 0.4, y: 8 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            transition={{ type: 'spring', stiffness: 420, damping: 24 }}
                            title={`${b.over - 1}.${b.ballInOver} ${b.batter} off ${b.bowler}`}
                            className={`flex h-9 min-w-[36px] items-center justify-center rounded-lg border px-2 font-mono text-xs font-semibold tabular-nums ${style.className}`}
                          >
                            {style.label}
                          </motion.div>
                        );
                      })
                    )}
                  </AnimatePresence>
                </div>
                {/* Animated over progress bar */}
                <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <motion.div
                    className="neon-bar-emerald h-full bg-emerald-400"
                    initial={false}
                    animate={{ width: `${overProgress}%` }}
                    transition={{ duration: 0.35, ease: BROADCAST_EASE }}
                  />
                </div>
              </div>
            </div>

            {/* Latest Ball Commentary Banner */}
            <div className="border-t border-white/[0.08] pt-4">
              <AnimatePresence mode="wait">
                <motion.div
                  key={latestBall ? `${latestBall.seq}-${latestBall.commentary ?? 'pending'}` : 'empty'}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.22, ease: BROADCAST_EASE }}
                  className="flex items-start gap-2.5 text-sm text-slate-200"
                >
                  <Radio className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <p className="leading-relaxed">
                    {latestBall
                      ? latestBall.commentary || 'Generating ball commentary...'
                      : 'Waiting for first delivery from the match simulator.'}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>

      {/* Active Innings Summaries (when an innings finishes) */}
      <AnimatePresence>
        {inningsSummaries.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-5"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
              <Trophy className="h-4 w-4" />
              <span>Innings {inningsSummaries[inningsSummaries.length - 1].innings} Summary</span>
            </div>
            <ul className="mt-3 grid gap-2 text-sm text-slate-200 md:grid-cols-3">
              {inningsSummaries[inningsSummaries.length - 1].highlights.map((h, i) => (
                <li key={i} className="rounded-lg bg-black/25 p-3 leading-relaxed">
                  {h}
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Matchups — 3D Perspective Tilt Cards */}
      <StaggerContainer className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {batterCards.map((batter, idx) => (
          <StaggerItem key={`bat-${batter.batter}-${idx}`}>
            <TiltCard className="p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{idx === 0 ? 'On crease · Striker' : 'On crease · Non-striker'}</span>
                <span className="font-mono tabular-nums text-emerald-400">SR {batter.strikeRate}</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <h3 className="truncate text-lg font-semibold text-white">{batter.batter}</h3>
                <div className="font-mono text-2xl font-bold tabular-nums text-white">
                  <RollingNumber value={batter.runs} />
                  <span className="ml-1 text-sm font-normal text-slate-400">
                    ({batter.ballsFaced})
                  </span>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-3 text-xs text-slate-400">
                <span className="tabular-nums">4s: {batter.fours} · 6s: {batter.sixes}</span>
                <span>{match.battingTeam}</span>
              </div>
              <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <motion.div
                  className="h-full bg-emerald-400/80"
                  initial={false}
                  animate={{ width: `${Math.min(100, Number(batter.strikeRate) / 2)}%` }}
                  transition={{ duration: 0.4, ease: BROADCAST_EASE }}
                />
              </div>
            </TiltCard>
          </StaggerItem>
        ))}

        <StaggerItem className="sm:col-span-2 lg:col-span-1">
          <TiltCard className="p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Current bowler</span>
              <span className="font-mono tabular-nums text-amber-300">
                Econ {activeBowler?.economy ?? '0.00'}
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <h3 className="truncate text-lg font-semibold text-white">
                {activeBowler?.bowler ?? '—'}
              </h3>
              <div className="font-mono text-2xl font-bold tabular-nums text-white">
                <RollingNumber value={activeBowler?.wickets ?? 0} />
                <span className="text-slate-500">/</span>
                <RollingNumber value={activeBowler?.runsConceded ?? 0} />
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-3 text-xs text-slate-400">
              <span className="font-mono tabular-nums">{activeBowler?.overs ?? '0.0'} ov</span>
              <span>{match.bowlingTeam}</span>
            </div>
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <motion.div
                className="h-full bg-amber-400/80"
                initial={false}
                animate={{ width: `${Math.min(100, (Number(activeBowler?.economy ?? 0) / 14) * 100)}%` }}
                transition={{ duration: 0.4, ease: BROADCAST_EASE }}
              />
            </div>
          </TiltCard>
        </StaggerItem>
      </StaggerContainer>
    </div>
  );
}
