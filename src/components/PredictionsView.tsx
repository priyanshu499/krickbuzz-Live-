import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Lock, Trophy } from 'lucide-react';
import { ApiError, krikbuzzApi } from '../client/api';
import type {
  AuthUser,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
} from '../types/krikbuzz';
import {
  BROADCAST_EASE,
  RollingNumber,
  StaggerContainer,
  StaggerItem,
  TactileButton,
  TiltCard,
} from './MotionPrimitives';
import { PressureGauge3D } from './three/PressureGauge3D';

const BUCKETS: Array<{ id: PredictionBucket; label: string; desc: string }> = [
  { id: '0-5', label: '0–5 runs', desc: 'Tight bowling over' },
  { id: '6-10', label: '6–10 runs', desc: 'Steady rotation' },
  { id: '11+', label: '11+ runs', desc: 'Big boundary over' },
];

export function PredictionsView({
  match,
  leaderboard,
  user,
  onOpenAuth,
}: {
  match: MatchSummary;
  leaderboard: LeaderboardEntry[];
  user: AuthUser | null;
  onOpenAuth: () => void;
}) {
  const [selectedOver, setSelectedOver] = useState<number>(match.nextPredictableOver);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (selectedOver < match.nextPredictableOver) {
      setSelectedOver(match.nextPredictableOver);
    }
  }, [match.nextPredictableOver, selectedOver]);

  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    let active = true;
    krikbuzzApi
      .getMyPredictions(match.id)
      .then((res) => {
        if (active) setMyPredictions(res.predictions);
      })
      .catch(() => {
        if (active) setMyPredictions([]);
      });
    return () => {
      active = false;
    };
  }, [user, match.id, match.cycleId, leaderboard]);

  const overOptions = Array.from(
    { length: Math.min(4, Math.max(0, match.maxOvers - match.nextPredictableOver + 1)) },
    (_, i) => match.nextPredictableOver + i
  );

  const alreadyPredicted = myPredictions.some(
    (p) => p.innings === match.innings && p.over === selectedOver
  );

  const handleSubmit = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await krikbuzzApi.submitPrediction(
        match.id,
        match.innings,
        selectedOver,
        selectedBucket
      );
      setMyPredictions((prev) => [created, ...prev]);
      setFeedback({
        kind: 'ok',
        text: `Locked "${selectedBucket}" for Innings ${match.innings}, Over ${selectedOver}. Scores settle automatically when the over ends.`,
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save prediction';
      setFeedback({ kind: 'err', text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const crr = Number(match.runRate) || 0;
  const phaseBoost = match.currentOver >= 16 ? 0.22 : match.currentOver <= 6 ? 0.1 : 0;
  const pressure = Math.min(1, Math.max(0.08, (crr - 5) / 8 + phaseBoost));
  const pressureLabel =
    pressure >= 0.68 ? 'Explosive' : pressure >= 0.38 ? 'Balanced' : 'Tight';

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Predictor Panel */}
      <div className="space-y-6 lg:col-span-7">
        <div className="neon-panel rounded-2xl border border-white/[0.08] bg-[#121826] p-4 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Over Predictions
              </h1>
              <p className="mt-1 text-xs text-slate-400 sm:text-sm">
                10 points for exact bucket · 3 points for adjacent · 0 points otherwise
              </p>
              <div className="mt-2 flex items-center gap-1.5 text-xs text-amber-300">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span className="tabular-nums">Over {match.currentOver} is locked</span>
              </div>
            </div>
            <div className="self-start shrink-0 sm:self-center">
              <PressureGauge3D pressure={pressure} label={pressureLabel} />
            </div>
          </div>

          {overOptions.length === 0 ? (
            <div className="mt-6 rounded-xl bg-[#0B0F17] p-6 text-center text-sm text-slate-400">
              No unlocked overs remain in the current innings. Wait for the next innings or match cycle.
            </div>
          ) : (
            <div className="mt-6 space-y-5">
              {/* Over Selector */}
              <div>
                <div className="mb-2 text-xs font-medium text-slate-400">
                  Choose an upcoming over (Innings {match.innings})
                </div>
                <div className="flex flex-wrap gap-2">
                  {overOptions.map((ov) => {
                    const active = selectedOver === ov;
                    const done = myPredictions.some(
                      (p) => p.innings === match.innings && p.over === ov
                    );
                    return (
                      <button
                        key={ov}
                        type="button"
                        onClick={() => {
                          setSelectedOver(ov);
                          setFeedback(null);
                        }}
                        className={`relative min-w-[74px] flex-1 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer transition-colors sm:flex-none sm:px-4 ${
                          active
                            ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                            : 'border-white/[0.08] bg-[#0B0F17] text-slate-300 hover:border-white/20'
                        }`}
                      >
                        <span className="font-mono tabular-nums">Over {ov}</span>
                        {done && <span className="ml-1.5 text-emerald-400">✓</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Bucket Tilt Cards */}
              <StaggerContainer className="grid gap-3 sm:grid-cols-3">
                {BUCKETS.map((b) => {
                  const active = selectedBucket === b.id;
                  return (
                    <StaggerItem key={b.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBucket(b.id);
                          setFeedback(null);
                        }}
                        className="h-full w-full text-left cursor-pointer"
                      >
                        <TiltCard
                          intensity={6}
                          className={`p-4 ${
                            active
                              ? '!border-emerald-400 bg-emerald-500/[0.1]'
                              : 'bg-[#0B0F17]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-lg font-bold tabular-nums text-white">
                              {b.label}
                            </span>
                            <motion.span
                              animate={{ scale: active ? 1 : 0.75, opacity: active ? 1 : 0.2 }}
                              transition={{ duration: 0.16, ease: BROADCAST_EASE }}
                              className="h-3 w-3 rounded-full bg-emerald-400"
                            />
                          </div>
                          <div className="mt-1.5 text-xs text-slate-400">{b.desc}</div>
                        </TiltCard>
                      </button>
                    </StaggerItem>
                  );
                })}
              </StaggerContainer>

              <div className="flex flex-wrap items-center gap-3">
                <TactileButton
                  onClick={handleSubmit}
                  disabled={submitting || (Boolean(user) && alreadyPredicted)}
                  className="neon-btn-emerald rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 whitespace-nowrap shrink-0"
                >
                  {!user
                    ? 'Sign in to predict'
                    : alreadyPredicted
                      ? `Already predicted Over ${selectedOver}`
                      : submitting
                        ? 'Locking prediction...'
                        : `Lock Over ${selectedOver} (${selectedBucket})`}
                </TactileButton>
              </div>

              <AnimatePresence>
                {feedback && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className={`rounded-lg border px-4 py-3 text-xs ${
                      feedback.kind === 'ok'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    {feedback.text}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>

        {/* User Predictions History */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#121826] p-6">
          <h2 className="text-base font-semibold text-white">Your Predictions (Cycle {match.cycleId})</h2>
          {!user ? (
            <p className="mt-2 text-sm text-slate-400">
              Sign in or create a fan account to track your over picks and earn leaderboard points.
            </p>
          ) : myPredictions.length === 0 ? (
            <p className="mt-2 text-sm text-slate-400">
              You have not locked any predictions in this cycle yet.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-white/[0.06]">
              {myPredictions.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                  <div>
                    <span className="font-mono font-medium tabular-nums text-white">
                      Inn {p.innings} · Over {p.over}
                    </span>
                    <span className="mx-2 text-slate-600">·</span>
                    <span className="text-slate-300">Picked {p.bucket}</span>
                  </div>
                  <div className="font-mono text-xs tabular-nums">
                    {p.points === null ? (
                      <span className="text-amber-300">Pending over end</span>
                    ) : (
                      <span
                        className={
                          p.points === 10
                            ? 'font-semibold text-emerald-300'
                            : p.points === 3
                              ? 'text-amber-300'
                              : 'text-slate-400'
                        }
                      >
                        {p.actualRuns} runs · +{p.points} pts
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Live Animated Leaderboard */}
      <div className="lg:col-span-5">
        <div className="neon-panel rounded-2xl border border-white/[0.08] bg-[#121826] p-4 sm:p-6">
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-4">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-300" />
              <h2 className="text-base font-semibold text-white">Live Leaderboard</h2>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              Cycle {match.cycleId}
            </span>
          </div>

          {leaderboard.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              Leaderboard updates automatically once an over finishes and predictions are scored.
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              <AnimatePresence initial={false}>
                {leaderboard.map((entry, idx) => {
                  const isMe = user?.id === entry.userId;
                  return (
                    <motion.div
                      key={entry.userId}
                      layout
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                      className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 ${
                        isMe
                          ? 'border-emerald-400/40 bg-emerald-500/[0.08]'
                          : 'border-white/[0.06] bg-[#0B0F17]/70'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold tabular-nums ${
                            idx === 0
                              ? 'bg-amber-400/20 text-amber-200'
                              : idx === 1
                                ? 'bg-slate-300/15 text-slate-200'
                                : 'bg-white/[0.05] text-slate-400'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-white">
                            {entry.name} {isMe ? '(You)' : ''}
                          </div>
                          <div className="text-xs text-slate-400 tabular-nums">
                            {entry.exactHits} exact · {entry.adjacentHits} adjacent ·{' '}
                            {entry.predictionsCount} picks
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 font-mono text-lg font-bold tabular-nums text-emerald-300">
                        <RollingNumber value={entry.totalPoints} />
                        <span className="ml-1 text-xs font-normal text-slate-400">pts</span>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
