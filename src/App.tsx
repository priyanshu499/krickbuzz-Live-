import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { LogOut, Play, SlidersHorizontal } from 'lucide-react';
import { clearAuth, getStoredUser } from './client/api';
import { MatchSyncController, type SyncState } from './client/sync';
import { AdminSimulateDrawer } from './components/AdminSimulateDrawer';
import { AiRecommendBot } from './components/AiRecommendBot';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { ChatAskView } from './components/ChatAskView';
import { LiveScoreboard } from './components/LiveScoreboard';
import { LiveTickerStrip } from './components/LiveTickerStrip';
import { MatchPulseBar } from './components/MatchPulseBar';
import {
  BROADCAST_EASE,
  MotionModeProvider,
  PageTransition,
  TactileButton,
  useMotionMode,
} from './components/MotionPrimitives';
import { PredictionsView } from './components/PredictionsView';
import { ScorecardView } from './components/ScorecardView';
import { StadiumTrajectory3D } from './components/three/StadiumTrajectory3D';
import { PartnershipBridge3D } from './components/three/PartnershipBridge3D';
import { FieldPlacement3D } from './components/three/FieldPlacement3D';
import { DeliveryStrip3D } from './components/three/DeliveryStrip3D';
import { MilestoneEmblem3D, type MilestonePayload } from './components/three/MilestoneEmblem3D';
import type { AuthUser, MotionMode } from './types/krikbuzz';

type TabId = 'live' | 'scorecard' | 'predict' | 'chat';

const NAV_TABS: Array<{ id: TabId; label: string }> = [
  { id: 'live', label: 'Live' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Ask & Chat' },
];

const MOTION_MODES: Array<{ id: MotionMode; label: string }> = [
  { id: 'broadcast', label: 'Broadcast' },
  { id: 'crisp', label: 'Crisp' },
  { id: 'reduced', label: 'Reduced' },
];

function KrikbuzzShell() {
  const [activeTab, setActiveTab] = useState<TabId>('live');
  const [direction, setDirection] = useState<number>(1);
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());
  const [authOpen, setAuthOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const [burstVisible, setBurstVisible] = useState(false);
  const [resetBannerCycle, setResetBannerCycle] = useState<number | null>(null);
  const [activeMilestone, setActiveMilestone] = useState<MilestonePayload | null>(null);
  const seenMilestonesRef = useRef<Set<string>>(new Set());
  const lastBurstSeqRef = useRef<number>(0);

  const { mode, setMode } = useMotionMode();

  const [sync, setSync] = useState<SyncState>({
    connectionState: 'connecting',
    lastSeq: 0,
    match: null,
    stats: null,
    balls: [],
    chat: [],
    leaderboard: [],
    inningsSummaries: [],
    lastBallEvent: null,
    cycleResetNotice: null,
  });

  useEffect(() => {
    const controller = new MatchSyncController('demo');
    const unsub = controller.subscribe(setSync);
    controller.start();
    return () => {
      unsub();
      controller.destroy();
    };
  }, []);

  // Trigger brief broadcast burst banner on live 4, 6, or Wicket
  useEffect(() => {
    const b = sync.lastBallEvent;
    if (!b || b.seq <= lastBurstSeqRef.current) return;
    lastBurstSeqRef.current = b.seq;
    if (b.isWicket || b.runsBatter === 4 || b.runsBatter === 6) {
      setBurstVisible(true);
      const timer = window.setTimeout(() => setBurstVisible(false), 2600);
      return () => window.clearTimeout(timer);
    }
  }, [sync.lastBallEvent]);

  // Brief banner when demo match rolls over to a fresh cycle
  useEffect(() => {
    if (sync.cycleResetNotice === null) return;
    setResetBannerCycle(sync.cycleResetNotice);
    const timer = window.setTimeout(() => setResetBannerCycle(null), 4000);
    return () => window.clearTimeout(timer);
  }, [sync.cycleResetNotice]);

  // Trigger 3D Milestone Emblem automatically on 50, 100, or 5-wicket haul
  useEffect(() => {
    if (!sync.stats || !sync.match) return;
    const cycle = sync.match.cycleId;
    for (const bat of sync.stats.batting) {
      if (bat.innings !== sync.match.innings) continue;
      if (bat.runs >= 100) {
        const key = `${cycle}-100-${bat.innings}-${bat.batter}`;
        if (!seenMilestonesRef.current.has(key)) {
          seenMilestonesRef.current.add(key);
          setActiveMilestone({
            badge: '100',
            title: 'Century Milestone',
            subtitle: `${bat.batter} reaches ${bat.runs} (${bat.ballsFaced})`,
            tone: 'amber',
          });
        }
      } else if (bat.runs >= 50) {
        const key = `${cycle}-50-${bat.innings}-${bat.batter}`;
        if (!seenMilestonesRef.current.has(key)) {
          seenMilestonesRef.current.add(key);
          setActiveMilestone({
            badge: '50',
            title: 'Half-Century',
            subtitle: `${bat.batter} brings up ${bat.runs} (${bat.ballsFaced})`,
            tone: 'emerald',
          });
        }
      }
    }
    for (const bw of sync.stats.bowling) {
      if (bw.innings !== sync.match.innings) continue;
      if (bw.wickets >= 5) {
        const key = `${cycle}-5w-${bw.innings}-${bw.bowler}`;
        if (!seenMilestonesRef.current.has(key)) {
          seenMilestonesRef.current.add(key);
          setActiveMilestone({
            badge: '5W',
            title: 'Five-Wicket Haul',
            subtitle: `${bw.bowler} ${bw.wickets}/${bw.runsConceded}`,
            tone: 'rose',
          });
        }
      }
    }
  }, [sync.stats, sync.match]);

  const tabIndex = useMemo(() => NAV_TABS.findIndex((t) => t.id === activeTab), [activeTab]);

  const switchTab = (next: TabId) => {
    if (next === activeTab) return;
    const nextIdx = NAV_TABS.findIndex((t) => t.id === next);
    setDirection(nextIdx >= tabIndex ? 1 : -1);
    setActiveTab(next);
  };

  // Keyboard quick-switch (1-4) when not focused inside form controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const idx = ['1', '2', '3', '4'].indexOf(e.key);
      if (idx !== -1 && NAV_TABS[idx]) {
        const next = NAV_TABS[idx].id;
        setDirection(idx >= tabIndex ? 1 : -1);
        setActiveTab(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tabIndex]);

  const handleLogout = () => {
    clearAuth();
    setUser(null);
    setSimOpen(false);
  };

  return (
    <div className="neon-on flex min-h-screen flex-col bg-[#0B0F17] text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="neon-header sticky top-0 z-40 border-b border-white/[0.08] bg-[#0B0F17]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-3.5 sm:h-16 sm:gap-6 sm:px-5 md:gap-8 md:px-6 xl:max-w-7xl">
          {/* Zone 1: Single-line brand wordmark */}
          <button
            type="button"
            onClick={() => switchTab('live')}
            className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer sm:text-2xl"
          >
            Krikbuzz <span className="neon-wordmark text-emerald-400">Live</span>
          </button>

          {/* Zone 2: 4 concise single-line nav links with shared-element underline */}
          <nav
            aria-label="Primary sections"
            className="hidden items-center gap-6 md:flex"
          >
            {NAV_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <motion.span
                      layoutId="top-nav-underline"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="neon-underline absolute inset-x-0 -bottom-[17px] h-[2px] bg-emerald-400"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <div className="flex items-center gap-2 sm:gap-2.5">
                <span className="hidden max-w-[140px] truncate text-xs font-medium text-slate-300 sm:inline whitespace-nowrap">
                  {user.name}
                </span>
                <TactileButton
                  onClick={handleLogout}
                  ariaLabel="Sign out"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#121826] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-white/25 whitespace-nowrap shrink-0 sm:px-3 sm:py-2"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </TactileButton>
              </div>
            ) : (
              <TactileButton
                onClick={() => setAuthOpen(true)}
                className="neon-btn-emerald rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 whitespace-nowrap shrink-0 sm:px-4 sm:py-2"
              >
                Sign in
              </TactileButton>
            )}
          </div>
        </div>
        <div aria-hidden="true" className="neon-rim-line h-[1px] w-full" />
      </header>

      {/* Mobile Sticky 4-Tab Navigation Strip */}
      <nav
        aria-label="Mobile sections"
        className="sticky top-[57px] z-30 grid grid-cols-4 gap-1 border-b border-white/[0.06] bg-[#0B0F17]/95 px-2.5 py-1.5 backdrop-blur-md sm:top-[65px] md:hidden"
      >
        {NAV_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchTab(tab.id)}
              className={`min-h-[38px] rounded-lg px-1.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer sm:text-xs ${
                active ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-3.5 py-4 sm:px-5 sm:py-6 md:px-6 md:py-8 xl:max-w-7xl">
        {/* Restrained screen-reader score announcements */}
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {sync.match
            ? `${sync.match.battingTeam} ${sync.match.runs} for ${sync.match.wickets} in ${sync.match.overs} overs.`
            : ''}
        </div>

        {/* Workspace Toolbar: Motion Intensity Selector & Admin Trigger */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Motion</span>
            <div
              role="group"
              aria-label="Animation intensity"
              className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#121826] p-0.5"
            >
              {MOTION_MODES.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    aria-pressed={active}
                    className={`relative rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="motion-mode-bg"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="absolute inset-0 rounded-md bg-white/[0.12]"
                      />
                    )}
                    <span className="relative z-10">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {user?.role === 'admin' && (
            <TactileButton
              onClick={() => setSimOpen(true)}
              className="neon-btn-emerald inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Simulate delivery</span>
            </TactileButton>
          )}
        </div>

        {/* Compact Match Quick-Stats Strip */}
        {sync.match && (
          <LiveTickerStrip
            match={sync.match}
            stats={sync.stats}
            balls={sync.balls}
            onNavigate={switchTab}
          />
        )}

        {/* Persistent Compact Live Scoreboard Bar on non-Live tabs */}
        <AnimatePresence initial={false}>
          {sync.match && activeTab !== 'live' && (
            <motion.div
              key="mini-scoreboard"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: BROADCAST_EASE }}
              className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#121826] px-5 py-3"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-semibold text-white">{sync.match.battingTeam}</span>
                <span className="font-mono text-lg font-bold tabular-nums text-emerald-300">
                  {sync.match.runs}/{sync.match.wickets}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-400">
                  ({sync.match.overs} ov)
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono text-xs tabular-nums text-slate-300">
                  CRR {sync.match.runRate}
                </span>
                {sync.match.innings === 2 && sync.match.target !== null && (
                  <>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="font-mono text-xs tabular-nums text-amber-300">
                      Target {sync.match.target}
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono tabular-nums text-slate-500">Seq #{sync.match.lastSeq}</span>
                <span
                  className={
                    sync.connectionState === 'live'
                      ? 'text-emerald-300'
                      : sync.connectionState === 'offline'
                        ? 'text-rose-300'
                        : 'text-amber-300'
                  }
                >
                  {sync.connectionState === 'live'
                    ? 'Live feed'
                    : sync.connectionState === 'replaying'
                      ? 'Catching up'
                      : sync.connectionState === 'offline'
                        ? 'Polling fallback'
                        : 'Reconnecting'}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Cycle Reset Banner */}
        <AnimatePresence>
          {resetBannerCycle !== null && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: BROADCAST_EASE }}
              className="mb-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
            >
              Match completed — seamlessly looped into fresh Cycle {resetBannerCycle} with sequence
              counter preserved at #{sync.lastSeq}.
            </motion.div>
          )}
        </AnimatePresence>

        {/* Loading skeleton on very first paint before WS snapshot arrives */}
        {!sync.match ? (
          <div className="space-y-6">
            <div className="h-64 animate-pulse rounded-2xl border border-white/[0.06] bg-[#121826]" />
            <div className="grid gap-4 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-32 animate-pulse rounded-xl border border-white/[0.06] bg-[#121826]"
                />
              ))}
            </div>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {activeTab === 'live' && (
              <PageTransition viewKey="live" direction={direction}>
                <div className="space-y-6">
                  <LiveScoreboard
                    match={sync.match}
                    stats={sync.stats}
                    balls={sync.balls}
                    connectionState={sync.connectionState}
                    lastBallEvent={sync.lastBallEvent}
                    inningsSummaries={sync.inningsSummaries}
                    burstVisible={burstVisible}
                  />
                  <MatchPulseBar
                    match={sync.match}
                    stats={sync.stats}
                    balls={sync.balls}
                  />
                  {/* Interactive 3D Broadcast Stage */}
                  <div className="neon-panel rounded-2xl border border-transparent">
                    <StadiumTrajectory3D
                      balls={sync.balls}
                      lastBallEvent={sync.lastBallEvent}
                      chatCount={sync.chat.length}
                      mode={mode}
                    />
                  </div>
                  {/* 3D Broadcast Telemetry Strip */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <span className="text-xs font-medium text-slate-400">
                        3D Match Insights · Auto-syncs with live overs & crease
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveMilestone({
                            badge: '50',
                            title: 'Milestone Emblem',
                            subtitle: `${sync.stats?.topScorer?.batter ?? sync.match!.battingTeam} · Preview burst`,
                            tone: 'amber',
                          })
                        }
                        className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 transition-colors hover:bg-amber-400/20 cursor-pointer"
                      >
                        Preview 3D Milestone
                      </button>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {(() => {
                        const batters = sync.stats?.currentBatters ?? [];
                        const b1Name = batters[0] ?? 'Striker';
                        const b2Name = batters[1] ?? 'Non-striker';
                        const b1 = sync.stats?.batting.find(
                          (b) => b.innings === sync.match!.innings && b.batter === b1Name
                        );
                        const b2 = sync.stats?.batting.find(
                          (b) => b.innings === sync.match!.innings && b.batter === b2Name
                        );
                        return (
                          <PartnershipBridge3D
                            strikerName={b1Name}
                            strikerRuns={b1?.runs ?? 0}
                            nonStrikerName={b2Name}
                            nonStrikerRuns={b2?.runs ?? 0}
                          />
                        );
                      })()}
                      <FieldPlacement3D currentOver={sync.match.currentOver} />
                      <div className="sm:col-span-2 lg:col-span-1">
                        <DeliveryStrip3D balls={sync.balls} />
                      </div>
                    </div>
                  </div>
                  <BallFeed balls={sync.balls} />
                </div>
              </PageTransition>
            )}

            {activeTab === 'scorecard' && (
              <PageTransition viewKey="scorecard" direction={direction}>
                <ScorecardView match={sync.match} stats={sync.stats} balls={sync.balls} />
              </PageTransition>
            )}

            {activeTab === 'predict' && (
              <PageTransition viewKey="predict" direction={direction}>
                <PredictionsView
                  match={sync.match}
                  leaderboard={sync.leaderboard}
                  user={user}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              </PageTransition>
            )}

            {activeTab === 'chat' && (
              <PageTransition viewKey="chat" direction={direction}>
                <ChatAskView
                  match={sync.match}
                  chat={sync.chat}
                  user={user}
                  lastBallEvent={sync.lastBallEvent}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              </PageTransition>
            )}
          </AnimatePresence>
        )}
      </main>

      {/* Quiet minimal footer */}
      <footer className="border-t border-white/[0.06] py-5 pb-20 sm:pb-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-3.5 text-xs text-slate-500 sm:gap-3 sm:px-5 md:px-6 xl:max-w-7xl">
          <span>Krikbuzz Live · Real-Time Cricket Match Centre</span>
          <span>Live simulation active · Continuous WebSocket sync</span>
        </div>
      </footer>

      <AiRecommendBot match={sync.match} onNavigate={switchTab} />

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={setUser}
      />

      {sync.match && (
        <AdminSimulateDrawer
          open={simOpen}
          matchId={sync.match.id}
          onClose={() => setSimOpen(false)}
        />
      )}

      {activeMilestone && (
        <MilestoneEmblem3D
          milestone={activeMilestone}
          onClose={() => setActiveMilestone(null)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <MotionModeProvider>
      <KrikbuzzShell />
    </MotionModeProvider>
  );
}
