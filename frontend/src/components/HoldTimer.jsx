import { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';

export default function HoldTimer({ expiresAt, onExpire }) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
  );
  const expiredNotifiedRef = useRef(false);

  useEffect(() => {
    expiredNotifiedRef.current = false;

    const updateRemaining = () => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(remaining);

      if (remaining === 0 && !expiredNotifiedRef.current) {
        expiredNotifiedRef.current = true;
        if (typeof onExpire === 'function') {
          onExpire();
        }
      }
    };

    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [expiresAt, onExpire]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const isUrgent = secondsLeft > 0 && secondsLeft <= 30;
  const isExpired = secondsLeft === 0;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-mono font-semibold border ${
        isExpired
          ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
          : isUrgent
            ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 animate-pulse'
            : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
      }`}
    >
      <Clock className="w-3.5 h-3.5" />
      {isExpired ? '00:00 (Expired)' : `${mins}:${secs} left`}
    </span>
  );
}
