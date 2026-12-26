import React, { createContext, useContext, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
} from 'framer-motion';
import type { MotionMode } from '../types/krikbuzz';

export const BROADCAST_EASE = [0.16, 1, 0.3, 1] as const;

interface MotionConfigValue {
  mode: MotionMode;
  setMode: (mode: MotionMode) => void;
  duration: number;
  allowTilt: boolean;
  allowBursts: boolean;
}

const MotionModeContext = createContext<MotionConfigValue>({
  mode: 'broadcast',
  setMode: () => {},
  duration: 0.28,
  allowTilt: true,
  allowBursts: true,
});

export function MotionModeProvider({ children }: { children: React.ReactNode }) {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [mode, setMode] = useState<MotionMode>(prefersReduced ? 'reduced' : 'broadcast');

  const value = useMemo<MotionConfigValue>(
    () => ({
      mode,
      setMode,
      duration: mode === 'reduced' ? 0.08 : mode === 'crisp' ? 0.16 : 0.3,
      allowTilt: mode === 'broadcast',
      allowBursts: mode !== 'reduced',
    }),
    [mode]
  );

  return <MotionModeContext.Provider value={value}>{children}</MotionModeContext.Provider>;
}

export function useMotionMode(): MotionConfigValue {
  return useContext(MotionModeContext);
}

/**
 * 3D Perspective Card with cursor-following radial sheen (compositor-only transform & opacity).
 */
export function TiltCard({
  children,
  className = '',
  intensity = 5,
}: {
  children: React.ReactNode;
  className?: string;
  intensity?: number;
}) {
  const { allowTilt } = useMotionMode();
  const ref = useRef<HTMLDivElement>(null);
  const mouseX = useMotionValue(0.5);
  const mouseY = useMotionValue(0.5);
  const hover = useMotionValue(0);

  const springConfig = { stiffness: 260, damping: 24, mass: 0.6 };
  const rotateY = useSpring(useTransform(mouseX, [0, 1], [-intensity, intensity]), springConfig);
  const rotateX = useSpring(useTransform(mouseY, [0, 1], [intensity, -intensity]), springConfig);
  const sheenOpacity = useSpring(hover, { stiffness: 220, damping: 26 });
  const sheenBg = useTransform([mouseX, mouseY], ([x, y]) => {
    const px = Number(x) * 100;
    const py = Number(y) * 100;
    return `radial-gradient(360px circle at ${px}% ${py}%, rgba(16, 185, 129, 0.11), transparent 62%)`;
  });

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!allowTilt || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    mouseX.set((e.clientX - rect.left) / Math.max(1, rect.width));
    mouseY.set((e.clientY - rect.top) / Math.max(1, rect.height));
  };

  const handleEnter = () => {
    if (allowTilt) hover.set(1);
  };

  const handleLeave = () => {
    mouseX.set(0.5);
    mouseY.set(0.5);
    hover.set(0);
  };

  return (
    <div style={{ perspective: allowTilt ? 1100 : undefined }} className="h-full">
      <motion.div
        ref={ref}
        onMouseMove={handleMove}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        style={allowTilt ? { rotateX, rotateY, transformStyle: 'preserve-3d' } : undefined}
        whileHover={allowTilt ? { y: -2 } : undefined}
        transition={{ duration: 0.18, ease: BROADCAST_EASE }}
        className={`relative h-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#121826] transition-colors hover:border-emerald-500/30 ${className}`}
      >
        {allowTilt && (
          <motion.div
            aria-hidden="true"
            style={{ opacity: sheenOpacity, background: sheenBg }}
            className="pointer-events-none absolute inset-0 z-10"
          />
        )}
        <div className="relative z-20 h-full">{children}</div>
      </motion.div>
    </div>
  );
}

/**
 * Odometer-style vertical rolling number for live scores, overs, and leaderboard points.
 */
export function RollingNumber({
  value,
  className = '',
}: {
  value: string | number;
  className?: string;
}) {
  const { mode } = useMotionMode();
  const str = String(value);

  if (mode === 'reduced') {
    return <span className={`tabular-nums ${className}`}>{str}</span>;
  }

  return (
    <span className={`inline-flex items-baseline tabular-nums ${className}`}>
      {str.split('').map((ch, idx) => (
        <span
          key={`${idx}-${str.length}`}
          className="relative inline-block overflow-hidden align-baseline"
          style={{ minWidth: ch === '.' || ch === '/' || ch === ':' ? '0.32ch' : undefined }}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={ch}
              initial={{ y: '55%', opacity: 0 }}
              animate={{ y: '0%', opacity: 1 }}
              exit={{ y: '-55%', opacity: 0 }}
              transition={{ duration: mode === 'crisp' ? 0.18 : 0.32, ease: BROADCAST_EASE }}
              className="inline-block"
            >
              {ch}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

/**
 * Smooth directional page/tab transition wrapper.
 */
export function PageTransition({
  viewKey,
  direction = 1,
  children,
}: {
  viewKey: string;
  direction?: number;
  children: React.ReactNode;
}) {
  const { mode, duration } = useMotionMode();
  const offset = mode === 'reduced' ? 0 : mode === 'crisp' ? 8 : 16;

  return (
    <motion.div
      key={viewKey}
      initial={{ opacity: 0, y: offset * (direction >= 0 ? 1 : -0.6), scale: mode === 'broadcast' ? 0.992 : 1 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -offset * 0.5, scale: mode === 'broadcast' ? 0.994 : 1 }}
      transition={{ duration, ease: BROADCAST_EASE }}
      className="w-full"
    >
      {children}
    </motion.div>
  );
}

/**
 * Orchestrated staggered card entrance cascade.
 */
export function StaggerContainer({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { mode } = useMotionMode();
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: mode === 'reduced' ? 0 : mode === 'crisp' ? 0.03 : 0.055,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { mode } = useMotionMode();
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: mode === 'reduced' ? 0 : 12 },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: mode === 'reduced' ? 0.08 : 0.28, ease: BROADCAST_EASE },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Tactile spring button with subtle press scale and smooth hover lift.
 */
export function TactileButton({
  children,
  className = '',
  onClick,
  disabled,
  type = 'button',
  ariaLabel,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
  ariaLabel?: string;
  title?: string;
}) {
  const { mode } = useMotionMode();
  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel}
      title={title}
      whileHover={disabled || mode === 'reduced' ? undefined : { scale: 1.015 }}
      whileTap={disabled || mode === 'reduced' ? undefined : { scale: 0.97 }}
      transition={{ duration: 0.14, ease: BROADCAST_EASE }}
      className={`cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {children}
    </motion.button>
  );
}
