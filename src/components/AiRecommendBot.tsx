import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Bot,
  RotateCcw,
  Send,
  Sparkles,
  Target,
  TrendingUp,
  UserCheck,
  X,
} from 'lucide-react';
import { ApiError, krikbuzzApi } from '../client/api';
import type {
  AiRecommendationItem,
  AiRecommendTurn,
  MatchSummary,
  RecommendationCategory,
} from '../types/krikbuzz';
import { BROADCAST_EASE, TactileButton } from './MotionPrimitives';

type NavTabTarget = 'live' | 'scorecard' | 'predict' | 'chat';

interface BotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  recommendations?: AiRecommendationItem[];
  createdAt: string;
}

const QUICK_PROMPTS = [
  'Next over prediction pick?',
  'Who should bowl the next over?',
  'Key batting matchup right now?',
  'Best strategy from here?',
];

function getCategoryMeta(cat: RecommendationCategory): {
  label: string;
  border: string;
  text: string;
  bg: string;
  icon: typeof Target;
  targetTab: NavTabTarget;
  cta: string;
} {
  switch (cat) {
    case 'prediction':
      return {
        label: 'Over Pick',
        border: 'border-emerald-400/35',
        text: 'text-emerald-300',
        bg: 'bg-emerald-500/[0.08]',
        icon: Target,
        targetTab: 'predict',
        cta: 'Open Predict',
      };
    case 'player':
      return {
        label: 'Player Focus',
        border: 'border-amber-400/35',
        text: 'text-amber-300',
        bg: 'bg-amber-500/[0.08]',
        icon: UserCheck,
        targetTab: 'scorecard',
        cta: 'View Stats',
      };
    case 'strategy':
      return {
        label: 'Tactics',
        border: 'border-cyan-400/35',
        text: 'text-cyan-300',
        bg: 'bg-cyan-500/[0.08]',
        icon: TrendingUp,
        targetTab: 'live',
        cta: 'Live View',
      };
    default:
      return {
        label: 'Match Read',
        border: 'border-white/[0.12]',
        text: 'text-slate-200',
        bg: 'bg-white/[0.04]',
        icon: Sparkles,
        targetTab: 'scorecard',
        cta: 'Scorecard',
      };
  }
}

export function AiRecommendBot({
  match,
  onNavigate,
}: {
  match: MatchSummary | null;
  onNavigate: (tab: NavTabTarget) => void;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);
  const [messages, setMessages] = useState<BotMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Ask me for next-over prediction picks, tactical bowling changes, player matchups, or chase strategy based on the live scoreboard.',
      createdAt: new Date().toISOString(),
    },
  ]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, messages, sending, error]);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [open]);

  const sendMessage = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || !match || sending) return;

    setError(null);
    setLastPrompt(trimmed);
    setInput('');

    const userMsg: BotMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setSending(true);

    // Build compact conversational turn list excluding static welcome message
    const apiTurns: AiRecommendTurn[] = nextMessages
      .filter((m) => m.id !== 'welcome')
      .slice(-10)
      .map((m) => ({
        role: m.role,
        content: m.content.slice(0, 600),
      }));

    try {
      const res = await krikbuzzApi.recommend(match.id, apiTurns);
      const botMsg: BotMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        recommendations: res.recommendations,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, botMsg]);
      setLastPrompt(null);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : 'Could not reach AI Coach right now. Please try again.';
      setError(message);
    } finally {
      setSending(false);
    }
  };

  const resetChat = () => {
    setError(null);
    setLastPrompt(null);
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        content:
          'Fresh chat started! Ask for next-over picks, bowling matchups, or live chase recommendations.',
        createdAt: new Date().toISOString(),
      },
    ]);
  };

  return (
    <>
      {/* Floating Neon AI Coach Launcher */}
      <AnimatePresence>
        {!open && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.85, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.85, y: 12 }}
            transition={{ duration: 0.2, ease: BROADCAST_EASE }}
            onClick={() => setOpen(true)}
            aria-label="Open AI Recommendation Coach"
            className="neon-btn-emerald fixed right-4 bottom-4 z-40 inline-flex items-center gap-2 rounded-full border border-cyan-300/50 bg-gradient-to-r from-emerald-500 to-cyan-400 px-3.5 py-2.5 text-sm font-semibold text-slate-950 shadow-2xl transition-transform hover:scale-[1.03] active:scale-95 cursor-pointer sm:right-5 sm:bottom-5 sm:px-4"
          >
            <Bot className="h-4.5 w-4.5 shrink-0" />
            <span className="hidden sm:inline">AI Coach</span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Backdrop on narrow mobile screens */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-black/55 backdrop-blur-xs sm:hidden"
          />
        )}
      </AnimatePresence>

      {/* Responsive Chatbot Drawer / Widget */}
      <AnimatePresence>
        {open && (
          <motion.aside
            role="dialog"
            aria-modal="false"
            aria-label="Krikbuzz AI Recommendation Coach"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.96 }}
            transition={{ duration: 0.22, ease: BROADCAST_EASE }}
            className="neon-panel fixed inset-x-0 bottom-0 z-50 flex h-[82dvh] flex-col overflow-hidden rounded-t-2xl border border-cyan-400/35 bg-[#0D1320]/98 shadow-2xl backdrop-blur-md sm:inset-x-auto sm:right-5 sm:bottom-5 sm:h-[580px] sm:w-[400px] sm:rounded-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-gradient-to-r from-[#101a28] via-[#0d1624] to-[#0a1820] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400/40 bg-emerald-500/15 text-emerald-300">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-white">Krikbuzz AI Coach</h2>
                  <p className="truncate font-mono text-[11px] tabular-nums text-cyan-300/90">
                    {match
                      ? `${match.battingTeam} ${match.runs}/${match.wickets} · ${match.overs} ov`
                      : 'Connecting to live match...'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={resetChat}
                  title="New conversation"
                  aria-label="Reset conversation"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close AI Coach"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Quick Prompt Strip */}
            <div className="flex gap-1.5 overflow-x-auto border-b border-white/[0.06] bg-[#0B0F17]/70 px-3 py-2">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={sending || !match}
                  onClick={() => void sendMessage(prompt)}
                  className="shrink-0 rounded-lg border border-white/[0.08] bg-[#121826] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-cyan-400/45 hover:text-white cursor-pointer disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {/* Messages Thread */}
            <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-3.5">
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed sm:text-[13px] ${
                        isUser
                          ? 'rounded-br-sm border border-emerald-400/35 bg-emerald-500/15 text-emerald-50'
                          : 'rounded-bl-sm border border-white/[0.08] bg-[#131b2b] text-slate-100'
                      }`}
                    >
                      {msg.content}
                    </div>

                    {msg.recommendations && msg.recommendations.length > 0 && (
                      <div className="w-full space-y-2">
                        {msg.recommendations.map((rec, idx) => {
                          const meta = getCategoryMeta(rec.category);
                          const Icon = meta.icon;
                          return (
                            <div
                              key={`${msg.id}-rec-${idx}`}
                              className={`rounded-xl border p-3 ${meta.border} ${meta.bg}`}
                            >
                              <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide">
                                <span className={`inline-flex items-center gap-1 ${meta.text}`}>
                                  <Icon className="h-3 w-3" />
                                  {meta.label}
                                </span>
                                <span className="font-mono text-slate-300">
                                  {rec.confidence} conf
                                </span>
                              </div>
                              <div className="mt-1 text-xs font-semibold text-white">
                                {rec.title}
                              </div>
                              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                                {rec.reason}
                              </p>
                              <div className="mt-2 flex justify-end">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onNavigate(meta.targetTab);
                                    if (window.innerWidth < 640) setOpen(false);
                                  }}
                                  className={`inline-flex items-center gap-1 text-[11px] font-medium transition-opacity hover:opacity-80 cursor-pointer ${meta.text}`}
                                >
                                  <span>{meta.cta}</span>
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {sending && (
                <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm border border-white/[0.08] bg-[#131b2b] px-3.5 py-2.5 text-xs text-slate-300 w-fit">
                  <span className="inline-flex gap-1">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400 [animation-delay:150ms]" />
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400 [animation-delay:300ms]" />
                  </span>
                  <span>Analyzing live match...</span>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
                  <div>{error}</div>
                  {lastPrompt && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void sendMessage(lastPrompt)}
                      className="mt-1.5 font-semibold text-rose-100 underline hover:text-white cursor-pointer"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
              className="border-t border-white/[0.08] bg-[#0B0F17] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              <div className="flex items-center gap-2">
                <label htmlFor="ai-coach-input" className="sr-only">
                  Ask AI Coach for recommendations
                </label>
                <input
                  ref={inputRef}
                  id="ai-coach-input"
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={match ? 'Ask for over pick, tactic, player...' : 'Waiting for match...'}
                  maxLength={600}
                  disabled={!match || sending}
                  className="min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#121826] px-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-cyan-400 sm:text-sm disabled:opacity-50"
                />
                <TactileButton
                  type="submit"
                  disabled={!match || sending || !input.trim()}
                  ariaLabel="Send to AI Coach"
                  className="neon-btn-emerald inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                </TactileButton>
              </div>
            </form>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
