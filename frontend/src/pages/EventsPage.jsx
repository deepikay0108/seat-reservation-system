import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Plus, RefreshCw, RotateCcw, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import EventCard from '../components/EventCard';
import CreateEventModal from '../components/CreateEventModal';
import SeatMapModal from '../components/SeatMapModal';

const DEFAULT_CITIES = ['Hyderabad', 'Bangalore', 'Mumbai', 'Delhi NCR', 'Chennai'];
const DEFAULT_CATEGORIES = [
  'Tech',
  'Civic Tech',
  'Meetup',
  'Workshops',
  'Music',
  'Arts',
  'Comedy',
  'Sports',
  'Bus/Travel',
];

export default function EventsPage({
  initialSelectedEvent = null,
  onClearInitialEvent,
  onNavigateBookings,
  onHoldChanged,
}) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [reconciliation, setReconciliation] = useState(null);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [search, setSearch] = useState('');
  const [selectedCity, setSelectedCity] = useState('All');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [sortBy, setSortBy] = useState('date_asc');
  const [modalOpen, setModalOpen] = useState(false);
  const [seatMapEvent, setSeatMapEvent] = useState(initialSelectedEvent);

  useEffect(() => {
    if (initialSelectedEvent) {
      setSeatMapEvent(initialSelectedEvent);
      if (typeof onClearInitialEvent === 'function') {
        onClearInitialEvent();
      }
    }
  }, [initialSelectedEvent, onClearInitialEvent]);

  const fetchEvents = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);

    setError('');
    try {
      const [eventsData, reconData] = await Promise.all([
        api.getEvents(),
        api.getReconciliation().catch(() => null),
      ]);
      setEvents(eventsData.events || []);
      if (reconData) {
        setReconciliation(reconData);
      }
    } catch (err) {
      setError(err.message || 'Failed to load events.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchEvents(false);
    const interval = setInterval(() => fetchEvents(true), 15000);
    return () => clearInterval(interval);
  }, [fetchEvents]);

  const cities = useMemo(() => {
    const merged = new Set([...DEFAULT_CITIES, ...events.map((e) => e.city).filter(Boolean)]);
    return ['All', ...Array.from(merged).sort()];
  }, [events]);

  const categories = useMemo(() => {
    const merged = new Set([
      ...DEFAULT_CATEGORIES,
      ...events.map((e) => e.category).filter(Boolean),
    ]);
    return ['All', ...Array.from(merged).sort()];
  }, [events]);

  const filteredAndSortedEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = events.filter((ev) => {
      const matchesSearch =
        !q ||
        ev.title.toLowerCase().includes(q) ||
        (ev.description && ev.description.toLowerCase().includes(q)) ||
        (ev.venue && ev.venue.toLowerCase().includes(q));
      const matchesCity =
        selectedCity === 'All' || ev.city.toLowerCase() === selectedCity.toLowerCase();
      const matchesCategory =
        selectedCategory === 'All' || ev.category.toLowerCase() === selectedCategory.toLowerCase();
      return matchesSearch && matchesCity && matchesCategory;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'price_asc') return Number(a.ticket_price) - Number(b.ticket_price);
      if (sortBy === 'price_desc') return Number(b.ticket_price) - Number(a.ticket_price);
      if (sortBy === 'avail_desc') return Number(b.available_seats) - Number(a.available_seats);
      return new Date(a.event_date).getTime() - new Date(b.event_date).getTime();
    });
  }, [events, search, selectedCity, selectedCategory, sortBy]);

  const hasActiveFilters =
    search.trim() !== '' ||
    selectedCity !== 'All' ||
    selectedCategory !== 'All' ||
    sortBy !== 'date_asc';

  const handleResetFilters = () => {
    setSearch('');
    setSelectedCity('All');
    setSelectedCategory('All');
    setSortBy('date_asc');
  };

  const handleSeedSamples = async () => {
    setError('');
    setBanner('');
    setSeeding(true);
    try {
      const res = await api.seedEvents();
      setBanner(
        res.inserted_count > 0
          ? `Seeded ${res.inserted_count} project event(s) with dedicated posters across Hyderabad, Bangalore & Mumbai.`
          : 'All project sample events are already loaded.'
      );
      await fetchEvents(true);
    } catch (err) {
      setError(err.message || 'Failed to load sample events.');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreateEvent = async (payload) => {
    await api.createEvent(payload);
    await fetchEvents(true);
  };

  const handleQuickHold = async (eventId, seatsCount, idempotencyKey) => {
    const result = await api.createHold({ eventId, seatsCount, idempotencyKey });
    await fetchEvents(true);
    if (typeof onHoldChanged === 'function') {
      onHoldChanged();
    }
    return result;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-white">Live Events</h1>
            {reconciliation && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  reconciliation.all_reconciled
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {reconciliation.all_reconciled
                  ? `G5 Reconciled (${reconciliation.total_events} events • 0 drift)`
                  : `Drift detected (${reconciliation.total_drift})`}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-400">
            Select seats visually on each venue map and hold them atomically for 2 minutes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSeedSamples}
            disabled={seeding}
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2 text-sm font-medium text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4" />
            {seeding ? 'Seeding...' : 'Seed Project Events'}
          </button>

          <button
            type="button"
            onClick={() => fetchEvents(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="w-4 h-4" />
            Create Event
          </button>
        </div>
      </div>

      {/* Rich Search, Filter & Sort Toolbar */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="sm:col-span-4 relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search events, venues, or descriptions..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 pl-9 pr-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <select
          value={selectedCity}
          onChange={(e) => setSelectedCity(e.target.value)}
          aria-label="Filter by city"
          className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
        >
          {cities.map((c) => (
            <option key={c} value={c}>
              {c === 'All' ? 'All Cities' : c}
            </option>
          ))}
        </select>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          aria-label="Filter by category"
          className="sm:col-span-3 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === 'All' ? 'All Categories' : cat}
            </option>
          ))}
        </select>

        <div className="sm:col-span-2 relative">
          <ArrowUpDown className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-3 pointer-events-none" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort events"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-2 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
          >
            <option value="date_asc">Soonest Date</option>
            <option value="price_asc">Price: Low → High</option>
            <option value="price_desc">Price: High → Low</option>
            <option value="avail_desc">Most Available</option>
          </select>
        </div>

        <button
          type="button"
          disabled={!hasActiveFilters}
          onClick={handleResetFilters}
          title="Reset search, filters, and sort"
          className="sm:col-span-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="sm:hidden">Reset Filters</span>
        </button>
      </div>

      {banner && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-sm text-indigo-200">
          {banner}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-72 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50"
            />
          ))}
        </div>
      ) : filteredAndSortedEvents.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 py-14 px-4 text-center">
          <p className="text-base font-medium text-slate-300">
            {hasActiveFilters ? 'No events match your active filters' : 'No events created yet'}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {hasActiveFilters
              ? 'Reset your search/city/category filters or create a new event.'
              : 'Load sample events across Hyderabad, Bangalore & Mumbai, or create your own.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
              >
                <RotateCcw className="w-4 h-4" />
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={handleSeedSamples}
              disabled={seeding}
              className="inline-flex items-center gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-4 py-2 text-sm font-medium text-indigo-300 hover:bg-indigo-500/20"
            >
              <Sparkles className="w-4 h-4" />
              Seed Project Events
            </button>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              <Plus className="w-4 h-4" />
              Create Event
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredAndSortedEvents.map((ev) => (
            <EventCard
              key={ev.id}
              event={ev}
              onHoldCreated={handleQuickHold}
              onOpenSeatMap={(target) => setSeatMapEvent(target)}
              onNavigateBookings={onNavigateBookings}
            />
          ))}
        </div>
      )}

      <CreateEventModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreate={handleCreateEvent}
      />

      <SeatMapModal
        event={seatMapEvent}
        isOpen={Boolean(seatMapEvent)}
        onClose={() => setSeatMapEvent(null)}
        onHoldSuccess={() => {
          fetchEvents(true);
          if (typeof onHoldChanged === 'function') {
            onHoldChanged();
          }
        }}
        onNavigateBookings={onNavigateBookings}
      />
    </div>
  );
}
