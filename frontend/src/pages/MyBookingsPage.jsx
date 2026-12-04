import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  Landmark,
  MapPin,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCw,
  Smartphone,
  Ticket,
  X,
  XCircle,
} from 'lucide-react';
import { api, getHoldIdempotencyKey } from '../api/client';
import EventPoster from '../components/EventPoster';
import HoldTimer from '../components/HoldTimer';

const STATUS_DISPLAY = {
  ACTIVE: {
    label: 'Held',
    classes: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  CONFIRMED: {
    label: 'Confirmed',
    classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  EXPIRED: {
    label: 'Expired',
    classes: 'bg-slate-700/40 text-slate-400 border-slate-700',
  },
  CANCELLED: {
    label: 'Cancelled',
    classes: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

const PAYMENT_OPTIONS = [
  { id: 'UPI', label: 'UPI', subtitle: 'GPay, PhonePe, BHIM', icon: Smartphone },
  { id: 'Card', label: 'Card', subtitle: 'Visa, Mastercard, RuPay', icon: CreditCard },
  { id: 'NetBanking', label: 'NetBanking', subtitle: 'HDFC, ICICI, SBI & more', icon: Landmark },
];

export default function MyBookingsPage({ onHoldChanged }) {
  const [holds, setHolds] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [checkoutHold, setCheckoutHold] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('UPI');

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

  const handleConfirmWithPayment = async (hold, selectedMethod) => {
    setError('');
    setFeedback(null);
    setBusyId(`hold-confirm-${hold.id}`);
    try {
      const key = getHoldIdempotencyKey(hold.id);
      const res = await api.confirmHold(hold.id, key, selectedMethod);
      const ref = res.booking.booking_ref || `FSB-${String(res.booking.id).padStart(4, '0')}`;
      setFeedback({
        type: 'success',
        message: res.idempotent_replay
          ? `Idempotent replay: Receipt ${ref} already existed for key ${key.slice(0, 8)}...`
          : `Payment verified via ${res.booking.payment_method}! Confirmed ${ref} (₹${Number(
              res.booking.total_amount || 0
            ).toLocaleString('en-IN')}) for ${res.booking.seats_count} seat(s).`,
      });
      setCheckoutHold(null);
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
        message: `Hold #${holdId} released. ${res.hold.seats_count} seat(s) returned to inventory.`,
      });
      if (checkoutHold?.id === holdId) {
        setCheckoutHold(null);
      }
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
      const res = await api.confirmHold(
        booking.hold_id,
        booking.idempotency_key,
        booking.payment_method || 'UPI'
      );
      const ref = res.booking.booking_ref || `FSB-${String(res.booking.id).padStart(4, '0')}`;
      setFeedback({
        type: 'success',
        message: `Idempotent Retry Verified (HTTP 200, idempotent_replay: ${String(
          res.idempotent_replay
        )}): Reused Idempotency-Key "${booking.idempotency_key.slice(
          0,
          12
        )}..." and returned existing receipt ${ref} (₹${Number(
          res.booking.total_amount || 0
        ).toLocaleString('en-IN')}) with zero duplicate charge.`,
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

  const buildTicketText = (b) => {
    const refCode = b.booking_ref || `FSB-${String(b.id).padStart(4, '0')}`;
    const seatsLabel =
      Array.isArray(b.seat_codes) && b.seat_codes.length > 0
        ? b.seat_codes.join(', ')
        : `${b.seats_count} seat(s)`;
    return [
      '========================================',
      '        FAIRSEAT E-TICKET RECEIPT       ',
      '========================================',
      `Booking Reference : ${refCode}`,
      `Status            : ${b.status}`,
      `Event             : ${b.event_title}`,
      `City              : ${b.event_city}`,
      `Venue             : ${b.event_venue || 'Main Venue'}`,
      `Date & Time       : ${new Date(b.event_date).toLocaleString()}`,
      `Seats (${b.seats_count})         : ${seatsLabel}`,
      '----------------------------------------',
      `Payment Method    : ${b.payment_method || 'UPI'} (${b.payment_status || 'PAID'})`,
      `Total Paid        : INR ${Number(b.total_amount || 0).toLocaleString('en-IN')}`,
      `Idempotency-Key   : ${b.idempotency_key}`,
      `Issued At         : ${new Date(b.created_at).toLocaleString()}`,
      '========================================',
    ].join('\n');
  };

  const handleDownloadTicket = (b) => {
    const refCode = b.booking_ref || `FSB-${String(b.id).padStart(4, '0')}`;
    const blob = new Blob([buildTicketText(b)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${refCode}-ticket.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePrintTicket = (b) => {
    const refCode = b.booking_ref || `FSB-${String(b.id).padStart(4, '0')}`;
    const seatsLabel =
      Array.isArray(b.seat_codes) && b.seat_codes.length > 0
        ? b.seat_codes.join(', ')
        : `${b.seats_count} seat(s)`;
    const win = window.open('', '_blank', 'width=640,height=700');
    if (!win) {
      handleDownloadTicket(b);
      return;
    }
    win.document.write(`
      <html>
        <head>
          <title>Ticket ${refCode}</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 32px; color: #0f172a; }
            .card { border: 2px solid #0f172a; border-radius: 16px; padding: 24px; max-width: 520px; margin: 0 auto; }
            .badge { display: inline-block; background: #dcfce7; color: #166534; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
            h1 { margin: 12px 0 4px; font-size: 22px; }
            .meta { color: #475569; font-size: 13px; margin: 4px 0; }
            .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; margin-top: 16px; font-size: 13px; }
            .row { display: flex; justify-content: space-between; margin: 6px 0; }
            .mono { font-family: monospace; font-size: 11px; color: #64748b; word-break: break-all; margin-top: 12px; }
          </style>
        </head>
        <body>
          <div class="card">
            <span class="badge">${b.status} • ${refCode}</span>
            <h1>${b.event_title}</h1>
            <p class="meta">${b.event_city} • ${b.event_venue || 'Main Venue'}</p>
            <p class="meta">${new Date(b.event_date).toLocaleString()}</p>
            <div class="box">
              <div class="row"><strong>Seats (${b.seats_count}):</strong><span>${seatsLabel}</span></div>
              <div class="row"><strong>Payment Method:</strong><span>${b.payment_method || 'UPI'} (${b.payment_status || 'PAID'})</span></div>
              <div class="row"><strong>Total Paid:</strong><span>₹${Number(b.total_amount || 0).toLocaleString('en-IN')}</span></div>
            </div>
            <p class="mono">Idempotency-Key: ${b.idempotency_key}</p>
          </div>
          <script>window.onload = () => window.print();</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const activeHolds = holds.filter((h) => h.status === 'ACTIVE');
  const historicalHolds = holds.filter((h) => h.status !== 'ACTIVE');

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">My Holds & Bookings</h1>
          <p className="text-sm text-slate-400">
            Complete simulated payment before your 2-minute TTL expires, or test idempotent retries.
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
                No active holds right now. Browse events to select seats on the venue map.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {activeHolds.map((hold) => {
                  const idemKey = getHoldIdempotencyKey(hold.id);
                  const subtotal =
                    Number(hold.total_price || 0) > 0
                      ? Number(hold.total_price)
                      : Number(hold.event_ticket_price || 0) * hold.seats_count;
                  const statusMeta = STATUS_DISPLAY[hold.status] || STATUS_DISPLAY.ACTIVE;

                  return (
                    <div
                      key={hold.id}
                      className="rounded-2xl border border-indigo-500/30 bg-slate-900/80 p-5 shadow-lg space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
                            <EventPoster event={hold} className="h-full w-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-mono text-slate-400">HOLD #{hold.id}</span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.classes}`}
                              >
                                {statusMeta.label}
                              </span>
                            </div>
                            <h3 className="mt-1 text-base font-semibold text-white truncate">
                              {hold.event_title}
                            </h3>
                            <p className="text-xs text-slate-400 truncate">
                              {hold.event_city}
                              {hold.event_venue ? ` • ${hold.event_venue}` : ''} • {hold.seats_count}{' '}
                              seat{hold.seats_count > 1 ? 's' : ''}
                            </p>
                          </div>
                        </div>
                        <HoldTimer expiresAt={hold.expires_at} onExpire={() => loadData(true)} />
                      </div>

                      {Array.isArray(hold.seat_codes) && hold.seat_codes.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-400 mr-1">Held Seats:</span>
                          {hold.seat_codes.map((code) => (
                            <span
                              key={code}
                              className="rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[11px] font-mono font-semibold text-indigo-200"
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center justify-between rounded-xl bg-slate-950/80 border border-slate-800 px-3.5 py-2.5 text-xs">
                        <span className="text-slate-400">
                          {hold.seats_count} seat{hold.seats_count > 1 ? 's' : ''}
                        </span>
                        <span className="font-semibold text-white">
                          Payable: ₹{subtotal.toLocaleString('en-IN')}
                        </span>
                      </div>

                      <div className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-[11px] text-slate-400 font-mono truncate">
                        Idempotency-Key: <span className="text-slate-200">{idemKey}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={busyId === `hold-confirm-${hold.id}`}
                          onClick={() => {
                            setPaymentMethod('UPI');
                            setCheckoutHold(hold);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <CreditCard className="w-4 h-4" />
                          Confirm & Pay
                        </button>

                        <button
                          type="button"
                          disabled={busyId === `hold-cancel-${hold.id}`}
                          onClick={() => handleCancelHold(hold.id)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-sm font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          Release / Cancel
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Bookings / Confirmation Receipts */}
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              Confirmation Receipts & Tickets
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
                  const statusMeta = STATUS_DISPLAY[b.status] || STATUS_DISPLAY.EXPIRED;
                  const refCode = b.booking_ref || `FSB-${String(b.id).padStart(4, '0')}`;
                  const totalAmount = Number(b.total_amount || 0);
                  const unitPrice = Number(b.unit_price || 0);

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
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
                            <EventPoster event={b} className="h-full w-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-slate-200">
                                <Ticket className="w-3.5 h-3.5 text-emerald-400" />
                                {refCode}
                              </span>
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.classes}`}
                              >
                                {statusMeta.label}
                              </span>
                              <span className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                                {b.payment_status || 'PAID'} • {b.payment_method || 'UPI'}
                              </span>
                            </div>
                            <h3 className="mt-2 text-lg font-bold text-white truncate">
                              {b.event_title}
                            </h3>
                          </div>
                        </div>

                        <div className="flex flex-col items-center rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2 text-center shrink-0">
                          <QrCode className="w-6 h-6 text-slate-300" />
                          <span className="mt-1 text-xs font-bold text-white">
                            {b.seats_count} {b.seats_count === 1 ? 'SEAT' : 'SEATS'}
                          </span>
                        </div>
                      </div>

                      {Array.isArray(b.seat_codes) && b.seat_codes.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-400 mr-1">Seats:</span>
                          {b.seat_codes.map((code) => (
                            <span
                              key={code}
                              className="rounded border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-mono font-semibold text-emerald-200"
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-300">
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {b.event_city}
                        </span>
                        {b.event_venue && (
                          <span className="inline-flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-slate-400" />
                            {b.event_venue}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {new Date(b.event_date).toLocaleString(undefined, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </span>
                      </div>

                      <div className="mt-3 rounded-xl bg-slate-950/80 border border-slate-800 p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between text-slate-400">
                          <span className="inline-flex items-center gap-1.5">
                            <Receipt className="w-3.5 h-3.5" />
                            Amount Breakdown ({b.seats_count} × ₹{unitPrice.toLocaleString('en-IN')})
                          </span>
                          <span className="font-semibold text-emerald-300">
                            ₹{totalAmount.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 truncate">
                          Idempotency-Key:{' '}
                          <span className="text-slate-200">{b.idempotency_key}</span>
                        </div>
                      </div>

                      {isConfirmed && (
                        <div className="mt-4 flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800/80">
                          <button
                            type="button"
                            disabled={busyId === `retry-${b.id}`}
                            onClick={() => handleTestIdempotentRetry(b)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-50"
                          >
                            <RotateCw
                              className={`w-3.5 h-3.5 ${
                                busyId === `retry-${b.id}` ? 'animate-spin' : ''
                              }`}
                            />
                            Idempotent Retry
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePrintTicket(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDownloadTicket(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Save
                          </button>

                          <button
                            type="button"
                            disabled={busyId === `booking-cancel-${b.id}`}
                            onClick={() => handleCancelBooking(b.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 ml-auto"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancel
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
              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/50">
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
                    {historicalHolds.map((h) => {
                      const statusMeta = STATUS_DISPLAY[h.status] || STATUS_DISPLAY.EXPIRED;
                      return (
                        <tr key={h.id}>
                          <td className="px-4 py-3 font-mono">#{h.id}</td>
                          <td className="px-4 py-3 font-medium text-white">{h.event_title}</td>
                          <td className="px-4 py-3">
                            {h.seats_count}
                            {h.seat_codes?.length ? ` (${h.seat_codes.join(', ')})` : ''}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusMeta.classes}`}
                            >
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-400">
                            {new Date(h.created_at).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {/* Simulated Payment & Idempotent Confirmation Modal */}
      {checkoutHold && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-semibold text-white">Simulated Payment & Confirm</h2>
                <p className="text-xs text-slate-400">
                  Protected by Idempotency-Key so retries never double-charge.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutHold(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-white">{checkoutHold.event_title}</p>
                <p className="text-xs text-slate-400">
                  {checkoutHold.seats_count} seat{checkoutHold.seats_count > 1 ? 's' : ''}
                  {checkoutHold.seat_codes?.length
                    ? ` (${checkoutHold.seat_codes.join(', ')})`
                    : ''}{' '}
                  • {checkoutHold.event_city}
                </p>
              </div>
              <HoldTimer
                expiresAt={checkoutHold.expires_at}
                onExpire={() => {
                  setCheckoutHold(null);
                  loadData(true);
                }}
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-300">Select Payment Method</p>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = paymentMethod === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaymentMethod(opt.id)}
                      className={`rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-indigo-500 bg-indigo-500/15 text-white'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mb-1.5 ${active ? 'text-indigo-400' : 'text-slate-500'}`}
                      />
                      <span className="block text-xs font-semibold">{opt.label}</span>
                      <span className="block text-[10px] text-slate-400 mt-0.5 leading-tight">
                        {opt.subtitle}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {(() => {
              const totalPayable =
                Number(checkoutHold.total_price || 0) > 0
                  ? Number(checkoutHold.total_price)
                  : Number(checkoutHold.event_ticket_price || 0) * checkoutHold.seats_count;
              return (
                <>
                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-xs space-y-2">
                    <div className="flex justify-between text-slate-400">
                      <span>Tickets ({checkoutHold.seats_count})</span>
                      <span>₹{totalPayable.toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Platform Fee</span>
                      <span className="text-emerald-400">₹0 (Waived)</span>
                    </div>
                    <div className="border-t border-slate-800 pt-2 flex justify-between text-sm font-bold text-white">
                      <span>Total Payable</span>
                      <span>₹{totalPayable.toLocaleString('en-IN')}</span>
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-[11px] font-mono text-slate-400 truncate">
                    Idempotency-Key:{' '}
                    <span className="text-slate-200">{getHoldIdempotencyKey(checkoutHold.id)}</span>
                  </div>

                  <div className="flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setCheckoutHold(null)}
                      className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={busyId === `hold-confirm-${checkoutHold.id}`}
                      onClick={() => handleConfirmWithPayment(checkoutHold, paymentMethod)}
                      className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {busyId === `hold-confirm-${checkoutHold.id}`
                        ? 'Processing...'
                        : `Pay ₹${totalPayable.toLocaleString('en-IN')} & Confirm`}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
