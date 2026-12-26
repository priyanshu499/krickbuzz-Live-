import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { ApiError, krikbuzzApi, persistAuth } from '../client/api';
import type { AuthUser } from '../types/krikbuzz';
import { BROADCAST_EASE, TactileButton } from './MotionPrimitives';

export function AuthModal({
  open,
  onClose,
  onAuthenticated,
}: {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: AuthUser) => void;
}) {
  const [tab, setTab] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res =
        tab === 'signup'
          ? await krikbuzzApi.signup(email.trim(), password, name.trim())
          : await krikbuzzApi.login(email.trim(), password);
      persistAuth(res.token, res.user);
      onAuthenticated(res.user);
      onClose();
      setName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/70 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.24, ease: BROADCAST_EASE }}
            className="relative z-10 max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#121826] p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-center justify-between">
              <h2 id="auth-modal-title" className="font-display text-2xl font-bold text-white">
                {tab === 'signup' ? 'Join Krikbuzz Live' : 'Welcome back'}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sign in dialog"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-[#0B0F17] p-1">
              {(['signup', 'login'] as const).map((id) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setTab(id);
                      setError(null);
                    }}
                    className={`relative rounded-md py-2 text-xs font-medium cursor-pointer transition-colors ${
                      active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="auth-tab-bg"
                        transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                        className="absolute inset-0 rounded-md bg-white/[0.1]"
                      />
                    )}
                    <span className="relative z-10">
                      {id === 'signup' ? 'Create account' : 'Sign in'}
                    </span>
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {tab === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="mb-1.5 block text-xs font-medium text-slate-300">
                    Display name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Rohan Verma"
                    className="w-full rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-slate-300">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="mb-1.5 block text-xs font-medium text-slate-300">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={tab === 'signup' ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-400"
                />
              </div>

              {error && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <TactileButton
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {loading
                  ? 'Please wait...'
                  : tab === 'signup'
                    ? 'Create fan account'
                    : 'Sign in'}
              </TactileButton>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
