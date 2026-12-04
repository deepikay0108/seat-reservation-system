import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  MapPin,
  QrCode,
  RefreshCw,
  RotateCw,
  Ticket,
  XCircle,
} from 'lucide-react';
import { api, getHoldIdempotencyKey } from '../api/client';
import HoldTimer from '../components/HoldTimer';

const STATUS_BADGE = {
  ACTIVE: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  CONFIRMED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  EXPIRED: 'bg-slate-700/40 text-slate-400 border-slate-700',
  CANCELLED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

export default function MyBookingsPage({ onHoldChanged }) {
  const [holds, setHolds] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        const data = await api.getMyBookings();
        setHolds(data.holds || []);
        setBookings(data.bookings || []);
        if (typeof onHoldChanged === 'function') {
          onHoldChanged((data.holds || []).filter((h) => h.status === 'ACTIVE').length);
        }
      } catch (err) {
        setError(err.message || 'Failed to load your holds and bookings.');
      } finally {
        setLoading(false);
      }
    },
    [onHoldChanged]
  );

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const handleConfirmHold = async (holdId) => {
    setError('');
    setFeedback(null);
    setBusyId(`hold-confirm-${holdId}`);
    try {
      const key = getHoldIdempotencyKey(holdId);
      const res = await api.confirmHold(holdId, key);
      setFeedback({
        type: 'success',
        message: res.idempotent_replay
          ? `Idempotent replay: Booking #${res.booking.id} already existed for key ${key.slice(0, 8)}...`
          : `Confirmed Booking #${res.booking.id} (${res.booking.seats_count} seat${
              res.booking.seats_count > 1 ? 's' : ''
            }).`,
      });
      await loadData(true);
    } catch (err) {
      setError(err.message || 'Could not confirm hold.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelHold = async (holdId) => {
    setError('');
    setFeedback(null);
    setBusyId(`hold-cancel-${holdId}`);
    try {
      const res = await api.cancelHold(holdId);
      setFeedback({
        type: 'info',
        message: `Hold #${holdId} cancelled. ${res.hold.seats_count} seat(s) returned to inventory.`,
      });
      await loadData(true);
    } catch (err) {
      setError(err.message || 'Could not cancel hold.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTestIdempotentRetry = async (booking) => {
    setError('');
    setFeedback(null);
    setBusyId(`retry-${booking.id}`);
    try {
      const res = await api.confirmHold(booking.hold_id, booking.idempotency_key);
      setFeedback({
        type: 'success',
        message: `Idempotent Retry Verified (HTTP 200, idempotent_replay: ${String(
          res.idempotent_replay
        )}): Reused Idempotency-Key "${booking.idempotency_key.slice(0, 12)}..." and returned existing Booking #${
          res.booking.id
        } without creating a duplicate.`,
      });
    } catch (err) {
      setError(err.message || 'Idempotent retry failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelBooking = async (bookingId) => {
    setError('');
    setFeedback(null);
    setBusyId(`booking-cancel-${bookingId}`);
    try {
      const res = await api.cancelBooking(bookingId);
      setFeedback({
        type: 'info',
        message: `Booking #${bookingId} cancelled. ${res.booking.seats_count} seat(s) returned to event availability.`,
      });
      await loadData(true);
    } catch (err) {
      setError(err.message || 'Could not cancel booking.');
    } finally {
      setBusyId(null);
    }
  };

  const activeHolds = holds.filter((h) => h.status === 'ACTIVE');
  const historicalHolds = holds.filter((h) => h.status !== 'ACTIVE');

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">My Holds & Bookings</h1>
          <p className="text-sm text-slate-400">
            Confirm active holds before their 2-minute TTL expires, or test idempotent retries.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadData(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 self-start sm:self-auto"
        >
          <RefreshCw className="w-4 h-4" />
          Sync Status
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-4 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-200'
          }`}
        >
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{feedback.message}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          <div className="h-36 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          <div className="h-36 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
        </div>
      ) : (
        <>
          {/* Active Holds */}
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              Active Seat Holds
              <span className="rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
                {activeHolds.length}
              </span>
            </h2>

            {activeHolds.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 p-6 text-sm text-slate-400">
                No active holds right now. Browse events to hold seats.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {activeHolds.map((hold) => {
                  const idemKey = getHoldIdempotencyKey(hold.id);
                  return (
                    <div
                      key={hold.id}
                      className="rounded-2xl border border-indigo-500/30 bg-slate-900/80 p-5 shadow-lg space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="text-xs font-mono text-slate-400">HOLD #{hold.id}</span>
                          <h3 className="text-base font-semibold text-white">{hold.event_title}</h3>
                          <p className="text-xs text-slate-400">
                            {hold.event_city} • {hold.seats_count} seat
                            {hold.seats_count > 1 ? 's' : ''}
                          </p>
                        </div>
                        <HoldTimer expiresAt={hold.expires_at} onExpire={() => loadData(true)} />
                      </div>

                      <div className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-[11px] text-slate-400 font-mono truncate">
                        Idempotency-Key: <span className="text-slate-200">{idemKey}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={busyId === `hold-confirm-${hold.id}`}
                          onClick={() => handleConfirmHold(hold.id)}
                          className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {busyId === `hold-confirm-${hold.id}`
                            ? 'Confirming...'
                            : 'Confirm Booking'}
                        </button>

                        <button
                          type="button"
                          disabled={busyId === `hold-cancel-${hold.id}`}
                          onClick={() => handleCancelHold(hold.id)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-sm font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          Cancel Hold
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Bookings / Digital Ticket Passes */}
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              Confirmed & Past Tickets
              <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                {bookings.length}
              </span>
            </h2>

            {bookings.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 p-6 text-sm text-slate-400">
                You have no confirmed bookings yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {bookings.map((b) => {
                  const isConfirmed = b.status === 'CONFIRMED';
                  return (
                    <div
                      key={b.id}
                      className={`relative overflow-hidden rounded-2xl border p-5 shadow-lg ${
                        isConfirmed
                          ? 'border-emerald-500/30 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/30'
                          : 'border-slate-800 bg-slate-900/50 opacity-75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-slate-300">
                              <Ticket className="w-3.5 h-3.5 text-emerald-400" />
                              PASS #BK-{String(b.id).padStart(4, '0')}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                STATUS_BADGE[b.status] || STATUS_BADGE.EXPIRED
                              }`}
                            >
                              {b.status}
                            </span>
                          </div>
                          <h3 className="mt-2 text-lg font-bold text-white">{b.event_title}</h3>
                        </div>

                        <div className="flex flex-col items-center rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2 text-center">
                          <QrCode className="w-6 h-6 text-slate-300" />
                          <span className="mt-1 text-xs font-bold text-white">
                            {b.seats_count} {b.seats_count === 1 ? 'SEAT' : 'SEATS'}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-300">
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {b.event_city}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {new Date(b.event_date).toLocaleString(undefined, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </span>
                      </div>

                      <div className="mt-3 rounded-lg bg-slate-950/80 border border-slate-800 px-3 py-2 text-[11px] font-mono text-slate-400 truncate">
                        Idempotency-Key: <span className="text-slate-200">{b.idempotency_key}</span>
                      </div>

                      {isConfirmed && (
                        <div className="mt-4 flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-800/80">
                          <button
                            type="button"
                            disabled={busyId === `retry-${b.id}`}
                            onClick={() => handleTestIdempotentRetry(b)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-50"
                          >
                            <RotateCw
                              className={`w-3.5 h-3.5 ${
                                busyId === `retry-${b.id}` ? 'animate-spin' : ''
                              }`}
                            />
                            Test Idempotent Retry
                          </button>

                          <button
                            type="button"
                            disabled={busyId === `booking-cancel-${b.id}`}
                            onClick={() => handleCancelBooking(b.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 ml-auto"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancel Booking
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Historical Holds */}
          {historicalHolds.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                Hold History ({historicalHolds.length})
              </h2>
              <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/50">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">Hold</th>
                      <th className="px-4 py-3 font-medium">Event</th>
                      <th className="px-4 py-3 font-medium">Seats</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-slate-300">
                    {historicalHolds.map((h) => (
                      <tr key={h.id}>
                        <td className="px-4 py-3 font-mono">#{h.id}</td>
                        <td className="px-4 py-3 font-medium text-white">{h.event_title}</td>
                        <td className="px-4 py-3">{h.seats_count}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              STATUS_BADGE[h.status] || STATUS_BADGE.EXPIRED
                            }`}
                          >
                            {h.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-400">
                          {new Date(h.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
