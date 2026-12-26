import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Play } from 'lucide-react';
import { ApiError, krikbuzzApi } from '../client/api';
import type { SimulateDeliveryPayload } from '../types/krikbuzz';
import { BROADCAST_EASE, TactileButton } from './MotionPrimitives';

const PRESETS: Array<{ label: string; payload?: SimulateDeliveryPayload }> = [
  { label: 'Random delivery' },
  { label: 'Four (4)', payload: { runsBatter: 4, extraType: 'none', isWicket: false } },
  { label: 'Six (6)', payload: { runsBatter: 6, extraType: 'none', isWicket: false } },
  { label: 'Wicket (W)', payload: { runsBatter: 0, extraType: 'none', isWicket: true, wicketType: 'caught' } },
  { label: 'Wide (1wd)', payload: { extraType: 'wide', extras: 1, runsBatter: 0, isWicket: false } },
];

export function AdminSimulateDrawer({
  open,
  matchId,
  onClose,
}: {
  open: boolean;
  matchId: string;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const trigger = async (label: string, payload?: SimulateDeliveryPayload) => {
    setLoading(true);
    setStatus(null);
    try {
      const res = await krikbuzzApi.simulateBall(matchId, payload);
      setStatus(`Ingested ${label} as Seq #${res.ball.seq}`);
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : 'Simulation failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.26, ease: BROADCAST_EASE }}
            className="relative z-10 flex h-full w-full max-w-[92vw] flex-col overflow-y-auto border-l border-white/[0.1] bg-[#121826] p-5 shadow-2xl sm:max-w-sm sm:p-6"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
              <h2 className="font-display text-2xl font-bold text-white">Simulate Delivery</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close simulate drawer"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-400">
              Admin-only controls route directly through the same transactional ingestion and
              WebSocket broadcast pipeline as the live simulator.
            </p>
            <div className="mt-5 space-y-2.5">
              {PRESETS.map((preset) => (
                <TactileButton
                  key={preset.label}
                  disabled={loading}
                  onClick={() => void trigger(preset.label, preset.payload)}
                  className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#0B0F17] px-4 py-3 text-sm font-medium text-white hover:border-emerald-400/40"
                >
                  <span>{preset.label}</span>
                  <Play className="h-4 w-4 text-emerald-400" />
                </TactileButton>
              ))}
            </div>
            {status && (
              <div className="mt-5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                {status}
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
