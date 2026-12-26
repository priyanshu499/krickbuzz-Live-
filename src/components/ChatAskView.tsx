import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { MessageSquare, Send, ShieldAlert, HelpCircle } from 'lucide-react';
import { ApiError, krikbuzzApi } from '../client/api';
import type { AuthUser, BallRecord, ChatMessageRecord, MatchSummary } from '../types/krikbuzz';
import { BROADCAST_EASE, TactileButton, useMotionMode } from './MotionPrimitives';
import { CricketBallViewer3D } from './three/CricketBallViewer3D';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer right now?',
  'Who has the best bowling figures?',
  'What is the current score and run rate?',
  'What was the last wicket?',
  'What is the stadium weather?',
];

export function ChatAskView({
  match,
  chat,
  user,
  lastBallEvent,
  onOpenAuth,
}: {
  match: MatchSummary;
  chat: ChatMessageRecord[];
  user: AuthUser | null;
  lastBallEvent: BallRecord | null;
  onOpenAuth: () => void;
}) {
  const { mode } = useMotionMode();
  const [chatText, setChatText] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string }>>([]);
  const [askError, setAskError] = useState<string | null>(null);

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const trimmed = chatText.trim();
    if (!trimmed) return;

    setChatSending(true);
    setChatError(null);
    try {
      await krikbuzzApi.sendChat(match.id, trimmed);
      setChatText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setChatError(`Blocked by moderation: ${err.message}`);
        } else if (err.status === 429) {
          setChatError(`Slow down! Max 5 messages per 10s. ${err.message}`);
        } else {
          setChatError(err.message);
        }
      } else {
        setChatError('Could not send message.');
      }
    } finally {
      setChatSending(false);
    }
  };

  const submitQuestion = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setAsking(true);
    setAskError(null);
    try {
      const { answer } = await krikbuzzApi.askMatch(match.id, trimmed);
      setQaHistory((prev) => [{ q: trimmed, a: answer }, ...prev]);
      setQuestion('');
    } catch (err) {
      setAskError(err instanceof ApiError ? err.message : 'Unable to query match data right now.');
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Left: Real-time Moderated Fan Chat */}
      <section className="neon-panel flex h-[460px] flex-col rounded-2xl border border-white/[0.08] bg-[#121826] sm:h-[540px] lg:h-[600px]">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">Live Fan Chat</h2>
          </div>
          <span className="text-xs text-slate-400">Moderated · 5 msgs / 10s</span>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
          {chat.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              No messages yet. Start the match conversation!
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {chat.map((msg) => {
                const isMine = user?.id === msg.userId;
                return (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 10, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ duration: 0.22, ease: BROADCAST_EASE }}
                    className={`rounded-xl border px-4 py-2.5 ${
                      isMine
                        ? 'border-emerald-500/30 bg-emerald-500/[0.08]'
                        : 'border-white/[0.06] bg-[#0B0F17]/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-200">{msg.userName}</span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-200">{msg.text}</p>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}
        </div>

        <form onSubmit={handleSendChat} className="border-t border-white/[0.08] p-4 space-y-2.5">
          <AnimatePresence>
            {chatError && (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{chatError}</span>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="flex items-center gap-2">
            <label htmlFor="fan-chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="fan-chat-input"
              type="text"
              value={chatText}
              onChange={(e) => {
                setChatText(e.target.value);
                if (chatError) setChatError(null);
              }}
              placeholder={user ? 'Share your reaction...' : 'Sign in to join fan chat...'}
              maxLength={500}
              className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-emerald-400 sm:px-3.5"
            />
            <TactileButton
              type="submit"
              disabled={chatSending}
              ariaLabel="Send message"
              className="neon-btn-emerald inline-flex h-[42px] items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 text-sm font-semibold text-slate-950 hover:bg-emerald-400 whitespace-nowrap shrink-0"
            >
              <Send className="h-4 w-4" />
              <span>Send</span>
            </TactileButton>
          </div>
        </form>
      </section>

      {/* Right: Strictly Grounded "Ask the Match" */}
      <section className="neon-panel flex h-[480px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121826] sm:h-[540px] lg:h-[600px]">
        <div className="relative flex items-center justify-between gap-3 border-b border-white/[0.08] bg-gradient-to-r from-[#121826] via-[#101824] to-[#0a131c] px-4 py-3 sm:gap-4 sm:px-5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <HelpCircle className="h-4 w-4 shrink-0 text-amber-300" />
              <h2 className="text-base font-semibold text-white">Ask the Match</h2>
            </div>
            <p className="text-[11px] text-slate-400 sm:text-xs">
              Grounded in cycle {match.cycleId} stats · Hover ball to tilt seam
            </p>
            <div className="font-mono text-[11px] text-emerald-300/90">
              {lastBallEvent?.isWicket
                ? 'Seam wobble · Wicket'
                : lastBallEvent?.runsBatter === 6
                  ? 'High RPM spin · Six'
                  : lastBallEvent?.runsBatter === 4
                    ? 'Fast seam · Four'
                    : 'Live seam spin'}
            </div>
          </div>
          <div className="h-[88px] w-[104px] shrink-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#070b12] sm:h-[108px] sm:w-[132px]">
            <CricketBallViewer3D lastBallEvent={lastBallEvent} mode={mode} />
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* Quick prompt buttons */}
          <div className="flex flex-nowrap gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={asking}
                onClick={() => void submitQuestion(q)}
                className="shrink-0 rounded-lg border border-white/[0.08] bg-[#0B0F17] px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-emerald-400/40 hover:text-white cursor-pointer disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          {qaHistory.length === 0 ? (
            <div className="rounded-xl border border-white/[0.06] bg-[#0B0F17]/60 p-5 text-sm leading-relaxed text-slate-400">
              Ask any question about current scores, batters, bowlers, extras, or wickets. Questions
              outside stored match records (like weather, stadium name, or future predictions) are
              explicitly refused.
            </div>
          ) : (
            <div className="space-y-3">
              <AnimatePresence initial={false}>
                {qaHistory.map((item, idx) => (
                  <motion.div
                    key={`${item.q}-${idx}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.24, ease: BROADCAST_EASE }}
                    className="space-y-2 rounded-xl border border-white/[0.08] bg-[#0B0F17]/80 p-4"
                  >
                    <div className="text-xs font-medium text-emerald-300">{item.q}</div>
                    <p className="text-sm leading-relaxed text-slate-100">{item.a}</p>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(question);
          }}
          className="border-t border-white/[0.08] p-4 space-y-2.5"
        >
          {askError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {askError}
            </div>
          )}
          <div className="flex items-center gap-2">
            <label htmlFor="ask-match-input" className="sr-only">
              Ask about match statistics
            </label>
            <input
              id="ask-match-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about top scorer, economy, extras..."
              maxLength={400}
              className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-amber-400 sm:px-3.5"
            />
            <TactileButton
              type="submit"
              disabled={asking || !question.trim()}
              className="rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
            >
              {asking ? 'Checking...' : 'Ask'}
            </TactileButton>
          </div>
        </form>
      </section>
    </div>
  );
}
