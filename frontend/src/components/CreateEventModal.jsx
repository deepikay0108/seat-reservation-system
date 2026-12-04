import { useState } from 'react';
import { X } from 'lucide-react';
import { POSTER_OPTIONS } from '../utils/eventPosters';

const CATEGORIES = [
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
const SUGGESTED_CITIES = ['Hyderabad', 'Bangalore', 'Mumbai', 'Delhi NCR', 'Chennai', 'Pune'];
const LAYOUTS = [
  { value: 'CONCERT', label: 'Concert / Auditorium (VIP, Premium, Standard)' },
  { value: 'BUS', label: 'Bus / Travel (2+2 Coach Window & Aisle)' },
  { value: 'WORKSHOP', label: 'Workshop / Tech Summit (Table Pods)' },
];

export default function CreateEventModal({ isOpen, onClose, onCreate }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [city, setCity] = useState('Hyderabad');
  const [category, setCategory] = useState('Tech');
  const [layoutType, setLayoutType] = useState('CONCERT');
  const [posterKey, setPosterKey] = useState('distributed-systems');
  const [imageUrl, setImageUrl] = useState('');
  const [venue, setVenue] = useState('');
  const [ticketPrice, setTicketPrice] = useState('499');
  const [eventDate, setEventDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    tomorrow.setMinutes(tomorrow.getMinutes() - tomorrow.getTimezoneOffset());
    return tomorrow.toISOString().slice(0, 16);
  });
  const [totalCapacity, setTotalCapacity] = useState('40');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleCategoryChange = (nextCat) => {
    setCategory(nextCat);
    if (nextCat === 'Bus/Travel') {
      setLayoutType('BUS');
      setPosterKey('tech-shuttle');
    } else if (nextCat === 'Workshops') {
      setLayoutType('WORKSHOP');
      setPosterKey('cloud-edge');
    } else if (nextCat === 'Civic Tech') {
      setLayoutType('CONCERT');
      setPosterKey('civic-hackathon');
    } else if (nextCat === 'Meetup') {
      setLayoutType('CONCERT');
      setPosterKey('indie-meetup');
    } else if (nextCat === 'Tech') {
      setLayoutType('CONCERT');
      setPosterKey('distributed-systems');
    } else {
      setLayoutType('CONCERT');
      setPosterKey('live-stage');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const cap = Number(totalCapacity);
    if (!Number.isInteger(cap) || cap <= 0 || cap > 2000) {
      setError('Total seats must be a whole number between 1 and 2000.');
      return;
    }

    const price = Number(ticketPrice);
    if (!Number.isFinite(price) || price < 0) {
      setError('Ticket price must be 0 or greater.');
      return;
    }

    setLoading(true);
    try {
      await onCreate({
        title: title.trim(),
        description: description.trim(),
        city: city.trim(),
        category,
        layout_type: layoutType,
        poster_key: posterKey,
        image_url: imageUrl.trim() || null,
        venue: venue.trim() || 'Main Venue',
        ticket_price: Number(price.toFixed(2)),
        event_date: new Date(eventDate).toISOString(),
        total_capacity: cap,
      });
      setTitle('');
      setDescription('');
      setVenue('');
      setImageUrl('');
      setTicketPrice('499');
      setTotalCapacity('40');
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to create event.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Create Limited-Capacity Event</h2>
            <p className="text-xs text-slate-400">
              Automatically generates a seat map enforced inside PostgreSQL.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Event Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Deccan Indie & Synth Night"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short details about the lineup, route, or session..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">City</label>
              <input
                type="text"
                required
                list="fairseat-city-suggestions"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g., Hyderabad"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <datalist id="fairseat-city-suggestions">
                {SUGGESTED_CITIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Seating Layout Style
            </label>
            <select
              value={layoutType}
              onChange={(e) => setLayoutType(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            >
              {LAYOUTS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Poster Artwork Preset
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {POSTER_OPTIONS.map((opt) => {
                const selected = posterKey === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setPosterKey(opt.key)}
                    className={`overflow-hidden rounded-lg border text-left transition ${
                      selected
                        ? 'border-indigo-400 ring-2 ring-indigo-500/40'
                        : 'border-slate-700 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <img src={opt.src} alt={opt.label} className="h-12 w-full object-cover" />
                    <span className="block truncate bg-slate-950 px-1.5 py-1 text-[10px] font-medium text-slate-200">
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Custom Poster URL (Optional)
            </label>
            <input
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://... (falls back automatically to selected preset if unreachable)"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Venue</label>
            <input
              type="text"
              required
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="e.g., Hitex Open Air Arena, Madhapur"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Base Price (₹)
              </label>
              <input
                type="number"
                required
                min={0}
                step="0.01"
                value={ticketPrice}
                onChange={(e) => setTicketPrice(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Total Seats</label>
              <input
                type="number"
                required
                min={1}
                max={2000}
                step={1}
                value={totalCapacity}
                onChange={(e) => setTotalCapacity(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Date & Time</label>
              <input
                type="datetime-local"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {loading ? 'Creating...' : 'Create Event'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
