import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bus,
  Calendar,
  CheckCircle2,
  Clock,
  IndianRupee,
  Lock,
  MapPin,
  Music,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import EventPoster from '../components/EventPoster';

const GUARANTEES = [
  {
    code: 'G1',
    title: 'Zero Oversell Lock',
    desc: 'PostgreSQL row-level FOR UPDATE locks and conditional atomic seat updates prevent double-booking even under simultaneous rushes.',
  },
  {
    code: 'G2',
    title: '2-Min Self-Releasing Holds',
    desc: 'Unconfirmed holds automatically expire via lazy release-on-read and a 10s SKIP LOCKED sweeper, returning seats cleanly.',
  },
  {
    code: 'G3',
    title: 'Idempotent Mutations',
    desc: 'Every hold, confirmation, and cancel supports Idempotency-Key deduplication so network retries never charge or book twice.',
  },
  {
    code: 'G4',
    title: 'Server-Side Ownership',
    desc: 'JWT-backed user checks verify record ownership on the backend before allowing any confirm, cancel, or ticket lookup.',
  },
  {
    code: 'G5',
    title: 'Zero-Drift Reconciliation',
    desc: 'Available + Active Holds + Confirmed Bookings always equals Total Capacity across both event counters and seat rows.',
  },
];

const LAYOUT_SHOWCASE = [
  {
    type: 'CONCERT',
    title: 'Concert & Auditorium',
    badge: 'VIP • Premium • Standard',
    icon: Music,
    accent: 'from-indigo-500/20 to-violet-500/10 border-indigo-500/30',
    desc: 'Curved stage orientation with front-row VIP tiers, middle Premium blocks, and Standard gallery rows.',
    previewRows: [
      ['A1', 'A2', 'A3', 'A4', 'A5'],
      ['B1', 'B2', 'B3', 'B4', 'B5'],
    ],
  },
  {
    type: 'BUS',
    title: 'Bus & Express Coach',
    badge: 'Window • Aisle (2+2)',
    icon: Bus,
    accent: 'from-emerald-500/20 to-teal-500/10 border-emerald-500/30',
    desc: '2+2 coach deck with clear center aisle, driver orientation, and window vs aisle seat selection.',
    previewRows: [
      ['1A', '1B', '|', '1C', '1D'],
      ['2A', '2B', '|', '2C', '2D'],
    ],
  },
  {
    type: 'WORKSHOP',
    title: 'Workshops & Tech Pods',
    badge: 'Front Pods • Studio Tables',
    icon: Users,
    accent: 'from-amber-500/20 to-orange-500/10 border-amber-500/30',
    desc: 'Interactive table pods clustered around the speaker podium for summits, labs, and art sessions.',
    previewRows: [
      ['T1-1', 'T1-2', 'T1-3'],
      ['T2-1', 'T2-2', 'T2-3'],
    ],
  },
];

export default function LandingPage({ user, onOpenAuth, onOpenEvents, onSelectEvent }) {
  const [publicEvents, setPublicEvents] = useState([]);
  const [stats, setStats] = useState({
    totalEvents: 0,
    totalSeatsAvailable: 0,
    totalConfirmedBookings: 0,
    allReconciled: true,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .getPublicEvents()
      .then((res) => {
        if (!active) return;
        setPublicEvents(res.events || []);
        if (res.stats) setStats(res.stats);
      })
      .catch(() => {
        // Keep landing page usable even if API hasn't woken up yet
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const featuredEvents = publicEvents.slice(0, 6);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Sticky Navigation */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <a href="#top" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/30">
              <Ticket className="h-5 w-5" />
            </span>
            <div>
              <span className="block text-sm font-bold tracking-tight text-white">FairSeat</span>
              <span className="block text-[11px] text-slate-400">Transactional Seat Engine</span>
            </div>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-300">
            <a href="#trending" className="hover:text-white transition">
              Trending Events
            </a>
            <a href="#how-it-works" className="hover:text-white transition">
              How It Works
            </a>
            <a href="#layouts" className="hover:text-white transition">
              Seat Layouts
            </a>
            <a href="#guarantees" className="hover:text-white transition">
              Guarantees
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {user ? (
              <button
                type="button"
                onClick={onOpenEvents}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 transition shadow-lg shadow-indigo-600/20"
              >
                Open Dashboard
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="rounded-lg border border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 transition"
                >
                  Log In
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('signup')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 transition shadow-lg shadow-indigo-600/20"
                >
                  Get Started
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="relative overflow-hidden border-b border-slate-900">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-900/30 via-slate-950 to-slate-950" />
        <div className="relative mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-1 text-xs font-medium text-indigo-300">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              PostgreSQL Row-Locked Seat Engine • Zero Oversell Guarantee
            </div>

            <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-white sm:text-6xl leading-[1.08]">
              Pick your exact seat.
              <span className="block bg-gradient-to-r from-indigo-400 via-sky-300 to-emerald-300 bg-clip-text text-transparent">
                Lock it fairly under rush.
              </span>
            </h1>

            <p className="mt-5 text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
              FairSeat delivers real-time interactive seat maps for concerts, buses, and workshops
              backed by atomic PostgreSQL locks, self-releasing 2-minute TTL holds, and idempotent
              checkout.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={() => (user ? onOpenEvents() : onOpenAuth('signup'))}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white hover:bg-indigo-500 transition shadow-xl shadow-indigo-600/25"
              >
                <Sparkles className="w-4 h-4" />
                {user ? 'Browse Live Events' : 'Start Booking Now'}
              </button>
              <a
                href="#trending"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/70 px-5 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-800 transition"
              >
                Explore Featured Events
              </a>
            </div>
          </div>

          {/* Live Stats Bar */}
          <div className="mt-14 grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">Live Events</p>
              <p className="mt-1 text-2xl font-bold text-white">
                {loading ? '—' : stats.totalEvents}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">Available Seats Now</p>
              <p className="mt-1 text-2xl font-bold text-emerald-400">
                {loading ? '—' : stats.totalSeatsAvailable}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">Confirmed Tickets</p>
              <p className="mt-1 text-2xl font-bold text-indigo-300">
                {loading ? '—' : stats.totalConfirmedBookings}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">Inventory Integrity</p>
              <p className="mt-1 text-lg font-bold text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {stats.allReconciled ? '0 Drift (G5)' : 'Checking'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Featured / Trending Events */}
      <section id="trending" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              Live Inventory
            </span>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-white">
              Featured & Trending Events
            </h2>
          </div>
          <button
            type="button"
            onClick={() => (user ? onOpenEvents() : onOpenAuth('login'))}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-400 hover:text-indigo-300"
          >
            View all events & filters
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-56 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50"
              />
            ))}
          </div>
        ) : featuredEvents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
            <p className="text-base font-medium text-slate-200">
              Sign in to create events or load sample Hyderabad & Bangalore events
            </p>
            <button
              type="button"
              onClick={() => (user ? onOpenEvents() : onOpenAuth('signup'))}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              {user ? 'Go to Events Dashboard' : 'Sign Up & Seed Events'}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {featuredEvents.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 hover:border-slate-700 transition"
              >
                <div>
                  <div className="relative h-40 w-full overflow-hidden border-b border-slate-800 bg-slate-950">
                    <EventPoster event={ev} className="h-full w-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent" />
                    <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                      <span className="rounded-full bg-slate-950/80 backdrop-blur border border-indigo-500/40 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
                        {ev.category}
                      </span>
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-950/85 backdrop-blur border border-slate-700 px-2.5 py-0.5 text-xs font-semibold text-slate-100">
                        {Number(ev.ticket_price) === 0 ? (
                          'Free'
                        ) : (
                          <>
                            <IndianRupee className="w-3 h-3 text-emerald-400" />
                            {Number(ev.ticket_price).toLocaleString('en-IN')}
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="p-5 pb-0">
                    <h3 className="text-lg font-semibold text-white">{ev.title}</h3>
                    <div className="mt-2.5 space-y-1 text-xs text-slate-400">
                      <p className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" />
                        {ev.city} {ev.venue ? `• ${ev.venue}` : ''}
                      </p>
                      <p className="flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        {new Date(ev.event_date).toLocaleDateString(undefined, {
                          dateStyle: 'medium',
                        })}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="m-5 mt-5 pt-3 border-t border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-medium text-emerald-400">
                    {ev.available_seats} / {ev.total_capacity} seats left
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      user ? onSelectEvent(ev) : onOpenAuth('login')
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition"
                  >
                    Select Seats
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* How It Works (2-Minute Hold Flow) */}
      <section id="how-it-works" className="border-y border-slate-900 bg-slate-900/30">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="max-w-2xl mb-10">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              2-Minute Hold Flow
            </span>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-white">
              How FairSeat Keeps Every Seat Fair
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-2xl border border-slate-800 bg-slate-950/80 p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 border border-indigo-500/30 mb-4">
                <Ticket className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-white">1. Choose Exact Seats</h3>
              <p className="mt-2 text-sm text-slate-400">
                Inspect live availability on Concert, Bus, or Workshop seat maps and pick the exact
                seats you want.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/80 p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300 border border-amber-500/30 mb-4">
                <Clock className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-white">2. Atomic 2-Minute Hold</h3>
              <p className="mt-2 text-sm text-slate-400">
                PostgreSQL row locks reserve your seats for 120 seconds. If someone grabbed the same
                seat milliseconds earlier, you get an instant conflict alert instead of overselling.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/80 p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 mb-4">
                <RefreshCw className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-white">3. Idempotent Checkout</h3>
              <p className="mt-2 text-sm text-slate-400">
                Pay via simulated UPI, Card, or NetBanking using a persistent Idempotency-Key.
                Network retries return the exact same confirmation receipt with zero duplicate charges.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Event Layouts Showcase */}
      <section id="layouts" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="max-w-2xl mb-10">
          <span className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
            Tailored Seat Maps
          </span>
          <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-white">
            Purpose-Built Layouts for Every Venue
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {LAYOUT_SHOWCASE.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.type}
                className={`rounded-2xl border bg-gradient-to-br p-6 ${item.accent}`}
              >
                <div className="flex items-center justify-between">
                  <Icon className="w-6 h-6 text-white" />
                  <span className="rounded-full bg-slate-950/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                    {item.badge}
                  </span>
                </div>
                <h3 className="mt-4 text-lg font-semibold text-white">{item.title}</h3>
                <p className="mt-2 text-sm text-slate-300/90">{item.desc}</p>

                <div className="mt-5 rounded-xl bg-slate-950/80 border border-slate-800/80 p-3 space-y-2">
                  {item.previewRows.map((row, idx) => (
                    <div key={idx} className="flex items-center justify-center gap-1.5">
                      {row.map((cell, cIdx) =>
                        cell === '|' ? (
                          <span key={cIdx} className="w-3" />
                        ) : (
                          <span
                            key={cIdx}
                            className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[10px] font-mono text-emerald-300"
                          >
                            {cell}
                          </span>
                        )
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Trust & Concurrency Guarantees (G1-G5) */}
      <section id="guarantees" className="border-t border-slate-900 bg-slate-900/20">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="max-w-2xl mb-10">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Database Guarantees
            </span>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-white">
              Engineered for G1–G5 Correctness Under Load
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {GUARANTEES.map((g) => (
              <div
                key={g.code}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
              >
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 text-xs font-mono font-bold text-emerald-300">
                  <Lock className="w-3 h-3" />
                  {g.code}
                </span>
                <h3 className="mt-3 text-base font-semibold text-white">{g.title}</h3>
                <p className="mt-1.5 text-sm text-slate-400">{g.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-900 py-10">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-2 text-slate-300 font-medium">
            <Ticket className="w-4 h-4 text-indigo-400" />
            FairSeat — Limited-Capacity Event Booking Engine
          </div>
          <p>Node.js • Express • PostgreSQL • React • Tailwind CSS</p>
        </div>
      </footer>
    </div>
  );
}
