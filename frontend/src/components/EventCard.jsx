import { useRef, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  Grid3X3,
  IndianRupee,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Ticket,
} from 'lucide-react';
import { generateUuid } from '../api/client';
import EventPoster from './EventPoster';

export default function EventCard({ event, onHoldCreated, onOpenSeatMap, onNavigateBookings }) {
  const [seatsCount, setSeatsCount] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [holdSuccess, setHoldSuccess] = useState(null);
  const submitIdempotencyKeyRef = useRef(null);

  const available = Number(event.available_seats);
  const total = Number(event.total_capacity);
  const activeHolds = Number(event.active_holds || 0);
  const confirmedBookings = Number(event.confirmed_bookings || 0);
  const unitPrice = Number(event.ticket_price || 0);
  const isReconciled = available + activeHolds + confirmedBookings === total;

  const pctAvailable = total > 0 ? Math.round((available / total) * 100) : 0;
  const barColor =
    available === 0 ? 'bg-rose-500' : pctAvailable <= 30 ? 'bg-amber-500' : 'bg-emerald-500';

  const formattedDate = new Date(event.event_date).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const handleSeatChange = (nextVal) => {
    const parsed = Number.parseInt(nextVal, 10);
    if (Number.isNaN(parsed)) {
      setSeatsCount(1);
      return;
    }
    const maxAllowed = Math.max(1, available);
    setSeatsCount(Math.min(maxAllowed, Math.max(1, parsed)));
    submitIdempotencyKeyRef.current = null;
  };

  const handleQuickHoldSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;

    setError('');
    setHoldSuccess(null);
    setLoading(true);

    if (!submitIdempotencyKeyRef.current) {
      submitIdempotencyKeyRef.current = generateUuid();
    }

    try {
      const result = await onHoldCreated(event.id, seatsCount, submitIdempotencyKeyRef.current);
      setHoldSuccess(result.hold);
      setSeatsCount(1);
      submitIdempotencyKeyRef.current = null;
    } catch (err) {
      setError(err.message || 'Could not place hold.');
      submitIdempotencyKeyRef.current = null;
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-lg transition hover:border-slate-700">
      <div>
        <div className="relative h-40 w-full overflow-hidden border-b border-slate-800 bg-slate-950">
          <EventPoster event={event} className="h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/15 to-transparent" />
          <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full bg-slate-950/85 backdrop-blur px-2.5 py-0.5 text-xs font-medium text-indigo-300 border border-indigo-500/40">
                {event.category}
              </span>
              <span className="inline-flex items-center rounded-full bg-slate-950/85 backdrop-blur px-2 py-0.5 text-[10px] font-mono text-slate-300 border border-slate-700">
                {event.layout_type || 'CONCERT'}
              </span>
            </div>

            <span
              title="G5 Book Reconciliation: Available + Held + Booked = Total"
              className={`inline-flex items-center gap-1 rounded-full bg-slate-950/85 backdrop-blur px-2 py-0.5 text-[11px] font-medium border shrink-0 ${
                isReconciled
                  ? 'text-emerald-300 border-emerald-500/40'
                  : 'text-rose-300 border-rose-500/40'
              }`}
            >
              <ShieldCheck className="w-3 h-3" />
              {isReconciled ? 'Reconciled' : 'Mismatch'}
            </span>
          </div>

          <div className="absolute bottom-2.5 right-3">
            <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-950/90 backdrop-blur px-2.5 py-0.5 text-xs font-semibold text-white border border-slate-700">
              {unitPrice === 0 ? (
                'Free'
              ) : (
                <>
                  <IndianRupee className="w-3 h-3 text-emerald-400" />
                  {unitPrice.toLocaleString('en-IN')}+
                </>
              )}
            </span>
          </div>
        </div>

        <div className="p-5 pb-0">
          <h3 className="text-lg font-semibold text-white">{event.title}</h3>
        {event.description && (
          <p className="mt-1.5 text-sm text-slate-400 line-clamp-2">{event.description}</p>
        )}

        <div className="mt-4 space-y-1.5 text-xs text-slate-300">
          <div className="flex items-center gap-2">
            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>{event.city}</span>
          </div>
          {event.venue && (
            <div className="flex items-center gap-2">
              <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{event.venue}</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>{formattedDate}</span>
          </div>
        </div>

        <div className="mt-5 rounded-xl bg-slate-950/80 border border-slate-800 p-3.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-medium text-slate-400">Live Availability</span>
            <span className="text-sm font-semibold text-white">
              <span className={available === 0 ? 'text-rose-400' : 'text-emerald-400'}>
                {available}
              </span>{' '}
              <span className="text-slate-500">/ {total} seats</span>
            </span>
          </div>

          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all duration-300 ${barColor}`}
              style={{ width: `${pctAvailable}%` }}
            />
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 font-mono">
            <span>Avail: {available}</span>
            <span>+ Held: {activeHolds}</span>
            <span>+ Booked: {confirmedBookings}</span>
            <span className="text-slate-200 font-semibold">= {total}</span>
          </div>
        </div>
      </div>
      </div>

      <div className="m-5 mt-4 pt-3 border-t border-slate-800/80 space-y-2.5">
        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {holdSuccess && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
            <div className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Held {holdSuccess.seats_count} seat{holdSuccess.seats_count > 1 ? 's' : ''}
                {holdSuccess.seat_codes?.length ? ` (${holdSuccess.seat_codes.join(', ')})` : ''}!
              </span>
            </div>
            <button
              type="button"
              onClick={onNavigateBookings}
              className="mt-1.5 text-emerald-300 underline hover:text-emerald-200 font-medium"
            >
              Pay & Confirm in My Bookings →
            </button>
          </div>
        )}

        {/* Primary Visual Seat Map CTA */}
        <button
          type="button"
          onClick={() => onOpenSeatMap(event)}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500"
        >
          <Grid3X3 className="w-4 h-4" />
          {available === 0 ? 'View Seat Map (Sold Out)' : 'Select Seats on Map'}
        </button>

        {/* Quick 1..N Hold option */}
        <form onSubmit={handleQuickHoldSubmit} className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-700 bg-slate-950">
            <button
              type="button"
              disabled={available === 0 || seatsCount <= 1 || loading}
              onClick={() => handleSeatChange(seatsCount - 1)}
              className="p-1.5 text-slate-300 hover:text-white disabled:opacity-40"
              aria-label="Decrease seats"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              type="number"
              min={1}
              max={Math.max(1, available)}
              value={seatsCount}
              disabled={available === 0 || loading}
              onChange={(e) => handleSeatChange(e.target.value)}
              className="w-10 bg-transparent text-center text-xs font-medium text-white focus:outline-none"
              aria-label="Seats count"
            />
            <button
              type="button"
              disabled={available === 0 || seatsCount >= available || loading}
              onClick={() => handleSeatChange(seatsCount + 1)}
              className="p-1.5 text-slate-300 hover:text-white disabled:opacity-40"
              aria-label="Increase seats"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="submit"
            disabled={available === 0 || loading}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Ticket className="w-3.5 h-3.5" />
            {available === 0 ? 'Sold Out' : loading ? 'Holding...' : 'Quick Hold (2m)'}
          </button>
        </form>
      </div>
    </div>
  );
}
