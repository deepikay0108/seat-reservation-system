import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bus,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import { api, generateUuid } from '../api/client';
import EventPoster from './EventPoster';

const TIER_STYLES = {
  VIP: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
  PREMIUM: 'text-indigo-300 border-indigo-500/30 bg-indigo-500/10',
  FRONT_POD: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
  WINDOW: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
  AISLE: 'text-sky-300 border-sky-500/30 bg-sky-500/10',
  STANDARD: 'text-slate-300 border-slate-700 bg-slate-800/70',
};

function groupSeatsByRow(seats) {
  const map = new Map();
  for (const seat of seats) {
    if (!map.has(seat.row_label)) {
      map.set(seat.row_label, []);
    }
    map.get(seat.row_label).push(seat);
  }
  return Array.from(map.entries()).map(([rowLabel, rowSeats]) => ({
    rowLabel,
    tier: rowSeats[0]?.tier || 'STANDARD',
    price: rowSeats[0]?.price || 0,
    seats: rowSeats,
  }));
}

export default function SeatMapModal({ event, isOpen, onClose, onHoldSuccess, onNavigateBookings }) {
  const [liveEvent, setLiveEvent] = useState(event);
  const [seats, setSeats] = useState([]);
  const [selectedCodes, setSelectedCodes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [holdResult, setHoldResult] = useState(null);
  const submitKeyRef = useRef(null);

  const loadSeatMap = useCallback(
    async (silent = false) => {
      if (!event?.id) return;
      if (!silent) setLoading(true);
      try {
        const data = await api.getEventSeats(event.id);
        setLiveEvent(data.event);
        setSeats(data.seats || []);

        // Prune any selected seat that became unavailable concurrently
        const availSet = new Set(
          (data.seats || []).filter((s) => s.status === 'AVAILABLE').map((s) => s.seat_code)
        );
        setSelectedCodes((prev) => prev.filter((code) => availSet.has(code)));
      } catch (err) {
        if (!silent) setError(err.message || 'Failed to load seat map.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [event?.id]
  );

  useEffect(() => {
    if (!isOpen || !event?.id) return;
    setSelectedCodes([]);
    setError('');
    setHoldResult(null);
    submitKeyRef.current = null;
    loadSeatMap(false);

    const interval = setInterval(() => loadSeatMap(true), 5000);
    return () => clearInterval(interval);
  }, [isOpen, event?.id, loadSeatMap]);

  const rows = useMemo(() => groupSeatsByRow(seats), [seats]);

  const selectedSeatObjects = useMemo(() => {
    const selectedSet = new Set(selectedCodes);
    return seats.filter((s) => selectedSet.has(s.seat_code));
  }, [seats, selectedCodes]);

  const selectedTotal = useMemo(
    () => Number(selectedSeatObjects.reduce((sum, s) => sum + Number(s.price || 0), 0).toFixed(2)),
    [selectedSeatObjects]
  );

  if (!isOpen || !event) return null;

  const layoutType = liveEvent?.layout_type || event.layout_type || 'CONCERT';

  const toggleSeat = (seat) => {
    if (seat.status !== 'AVAILABLE' || submitting) return;
    setError('');
    setHoldResult(null);
    submitKeyRef.current = null;
    setSelectedCodes((prev) =>
      prev.includes(seat.seat_code)
        ? prev.filter((c) => c !== seat.seat_code)
        : [...prev, seat.seat_code]
    );
  };

  const handleHoldSelected = async () => {
    if (selectedCodes.length === 0 || submitting) return;
    setError('');
    setHoldResult(null);
    setSubmitting(true);

    if (!submitKeyRef.current) {
      submitKeyRef.current = generateUuid();
    }

    try {
      const res = await api.createHold({
        eventId: event.id,
        seatCodes: selectedCodes,
        idempotencyKey: submitKeyRef.current,
      });
      setHoldResult(res.hold);
      setSelectedCodes([]);
      submitKeyRef.current = null;
      await loadSeatMap(true);
      if (typeof onHoldSuccess === 'function') {
        onHoldSuccess();
      }
    } catch (err) {
      setError(err.message || 'Could not hold selected seats.');
      submitKeyRef.current = null;
      // Immediately refresh seat map on conflict (G1)
      await loadSeatMap(true);
    } finally {
      setSubmitting(false);
    }
  };

  const renderSeatButton = (seat) => {
    const isSelected = selectedCodes.includes(seat.seat_code);
    const isAvailable = seat.status === 'AVAILABLE';
    const isHeldByMe = seat.status === 'HELD' && seat.held_by_me;
    const isHeldByOthers = seat.status === 'HELD' && !seat.held_by_me;
    const isBooked = seat.status === 'BOOKED';

    let styleClass =
      'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/25 hover:border-emerald-400 cursor-pointer';
    if (isSelected) {
      styleClass =
        'border-indigo-400 bg-indigo-600 text-white shadow-md shadow-indigo-600/30 ring-2 ring-indigo-400/50 cursor-pointer';
    } else if (isHeldByMe) {
      styleClass = 'border-sky-500/40 bg-sky-500/20 text-sky-200 cursor-not-allowed';
    } else if (isHeldByOthers) {
      styleClass = 'border-amber-500/30 bg-amber-500/15 text-amber-300/80 cursor-not-allowed';
    } else if (isBooked) {
      styleClass = 'border-rose-500/25 bg-rose-500/10 text-rose-300/60 line-through cursor-not-allowed';
    }

    const titleText = isAvailable
      ? `${seat.seat_code} (${seat.tier}) • ₹${Number(seat.price).toLocaleString('en-IN')}`
      : isHeldByMe
        ? `${seat.seat_code} — Held by you`
        : isHeldByOthers
          ? `${seat.seat_code} — Held by another user`
          : `${seat.seat_code} — Booked`;

    return (
      <button
        key={seat.seat_code}
        type="button"
        disabled={!isAvailable || submitting}
        onClick={() => toggleSeat(seat)}
        title={titleText}
        className={`min-w-[2.6rem] rounded-lg border px-2 py-1.5 text-[11px] font-mono font-semibold transition ${styleClass}`}
      >
        {seat.seat_code}
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-3 sm:p-4">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl">
        {/* Header with Event Poster */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <div className="flex items-start gap-4 min-w-0">
            <div className="hidden sm:block h-20 w-32 shrink-0 overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
              <EventPoster event={liveEvent || event} className="h-full w-full object-cover" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-indigo-500/15 border border-indigo-500/30 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300">
                  {layoutType} LAYOUT
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  {liveEvent?.available_seats ?? event.available_seats} /{' '}
                  {liveEvent?.total_capacity ?? event.total_capacity} available
                </span>
                <span className="rounded-full bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  2-min TTL Hold
                </span>
              </div>
              <h2 className="mt-1.5 text-lg font-bold text-white truncate">{event.title}</h2>
              <p className="text-xs text-slate-400 flex items-center gap-1.5 truncate">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                {event.city}
                {event.venue ? ` • ${event.venue}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadSeatMap(true)}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
              title="Refresh live seat map"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Close seat map"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center justify-center gap-4 border-b border-slate-800/80 bg-slate-950/60 px-4 py-2.5 text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-emerald-400 bg-emerald-500/20" />
            Available
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-indigo-400 bg-indigo-600" />
            Selected by You
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-sky-400 bg-sky-500/25" />
            Held by You
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-amber-400 bg-amber-500/20" />
            Held by Others
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-rose-500/40 bg-rose-500/15" />
            Booked
          </span>
        </div>

        {/* Interactive Seat Map Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {holdResult && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs text-emerald-200">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <p className="font-semibold text-sm text-white">
                    Seats Locked for 2 Minutes: {(holdResult.seat_codes || []).join(', ')}
                  </p>
                  <p className="text-emerald-200/80 mt-0.5">
                    Complete simulated payment in My Bookings before your hold timer expires.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateBookings();
                }}
                className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Proceed to Payment →
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400">
              Loading live seat layout...
            </div>
          ) : layoutType === 'BUS' ? (
            <div className="mx-auto max-w-md rounded-2xl border border-slate-800 bg-slate-950/80 p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                  <Bus className="w-4 h-4 text-emerald-400" />
                  Coach Deck (2 + Aisle + 2)
                </span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-mono">
                  DRIVER / FRONT
                </span>
              </div>

              <div className="space-y-2.5">
                {rows.map((row) => {
                  const left = row.seats.slice(0, 2);
                  const right = row.seats.slice(2, 4);
                  return (
                    <div key={row.rowLabel} className="flex items-center justify-center gap-3">
                      <span className="w-8 text-right text-[11px] font-mono text-slate-500">
                        {row.rowLabel}
                      </span>
                      <div className="flex gap-1.5">{left.map(renderSeatButton)}</div>
                      <div className="w-6 text-center text-[10px] font-mono text-slate-600">|</div>
                      <div className="flex gap-1.5">{right.map(renderSeatButton)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : layoutType === 'WORKSHOP' ? (
            <div className="space-y-5">
              <div className="mx-auto max-w-md rounded-xl border border-amber-500/30 bg-amber-500/10 py-2 text-center text-xs font-semibold tracking-wider text-amber-200 uppercase flex items-center justify-center gap-2">
                <Users className="w-4 h-4" />
                Speaker Podium / Demo Stage
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {rows.map((pod) => (
                  <div
                    key={pod.rowLabel}
                    className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono font-bold text-white">
                        Table {pod.rowLabel}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                          TIER_STYLES[pod.tier] || TIER_STYLES.STANDARD
                        }`}
                      >
                        {pod.tier.replace('_', ' ')} • ₹{Number(pod.price).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">{pod.seats.map(renderSeatButton)}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            /* CONCERT / Auditorium Layout */
            <div className="space-y-5">
              <div className="mx-auto max-w-lg rounded-b-3xl border-x border-b border-indigo-500/40 bg-gradient-to-b from-indigo-500/20 to-indigo-500/5 py-2.5 text-center text-xs font-bold tracking-[0.25em] text-indigo-200 uppercase">
                Main Stage / Screen
              </div>

              <div className="space-y-3 overflow-x-auto pb-2">
                {rows.map((row) => (
                  <div
                    key={row.rowLabel}
                    className="flex items-center justify-between gap-3 min-w-max mx-auto max-w-2xl"
                  >
                    <div className="flex items-center gap-2 w-36 shrink-0">
                      <span className="w-6 text-xs font-mono font-bold text-slate-300">
                        {row.rowLabel}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          TIER_STYLES[row.tier] || TIER_STYLES.STANDARD
                        }`}
                      >
                        {row.tier} ₹{Number(row.price).toLocaleString('en-IN')}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 justify-center flex-1">
                      {row.seats.map(renderSeatButton)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Selection Footer */}
        <div className="border-t border-slate-800 bg-slate-950/90 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            {selectedCodes.length === 0 ? (
              <p className="text-xs text-slate-400">
                Click any green available seat(s) above to reserve them for 2 minutes.
              </p>
            ) : (
              <div>
                <p className="text-sm font-semibold text-white">
                  Selected ({selectedCodes.length}):{' '}
                  <span className="font-mono text-indigo-300">{selectedCodes.join(', ')}</span>
                </p>
                <p className="text-xs text-slate-400">
                  Total payable on confirmation:{' '}
                  <span className="font-semibold text-emerald-300">
                    ₹{selectedTotal.toLocaleString('en-IN')}
                  </span>
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={selectedCodes.length === 0 || submitting}
            onClick={handleHoldSelected}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 transition"
          >
            <Ticket className="w-4 h-4" />
            {submitting
              ? 'Locking Seats...'
              : selectedCodes.length > 0
                ? `Hold ${selectedCodes.length} Seat${selectedCodes.length > 1 ? 's' : ''} (2m)`
                : 'Select Seats to Hold'}
          </button>
        </div>
      </div>
    </div>
  );
}
