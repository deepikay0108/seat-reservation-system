import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, LogOut, Ticket } from 'lucide-react';
import { api, clearAuthSession, getAuthToken, getStoredUser } from './api/client';
import AuthPage from './pages/AuthPage';
import EventsPage from './pages/EventsPage';
import MyBookingsPage from './pages/MyBookingsPage';

export default function App() {
  const [user, setUser] = useState(() => (getAuthToken() ? getStoredUser() : null));
  const [activeTab, setActiveTab] = useState('events');
  const [activeHoldCount, setActiveHoldCount] = useState(0);

  const refreshActiveHoldCount = useCallback(async (explicitCount = null) => {
    if (typeof explicitCount === 'number') {
      setActiveHoldCount(explicitCount);
      return;
    }
    if (!getAuthToken()) return;
    try {
      const data = await api.getMyBookings();
      const count = (data.holds || []).filter((h) => h.status === 'ACTIVE').length;
      setActiveHoldCount(count);
    } catch {
      // Ignore silent badge refresh error
    }
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      setUser(null);
      setActiveHoldCount(0);
    };
    window.addEventListener('fsb:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('fsb:unauthorized', handleUnauthorized);
  }, []);

  useEffect(() => {
    if (user) {
      refreshActiveHoldCount();
    }
  }, [user, refreshActiveHoldCount]);

  const handleLogout = () => {
    clearAuthSession();
    setUser(null);
    setActiveHoldCount(0);
    setActiveTab('events');
  };

  if (!user) {
    return <AuthPage onAuthenticated={(loggedInUser) => setUser(loggedInUser)} />;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('events')}
              className="flex items-center gap-2.5 text-left"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow">
                <Ticket className="h-5 w-5" />
              </span>
              <div>
                <span className="block text-sm font-bold tracking-tight text-white">FairSeat</span>
                <span className="block text-[11px] text-slate-400">Seat Booking Engine</span>
              </div>
            </button>

            <nav className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('events')}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  activeTab === 'events'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <CalendarDays className="w-4 h-4" />
                Events
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('bookings')}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  activeTab === 'bookings'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Ticket className="w-4 h-4" />
                My Bookings
                {activeHoldCount > 0 && (
                  <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                    {activeHoldCount}
                  </span>
                )}
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:block text-right">
              <p className="text-xs font-medium text-white">{user.name}</p>
              <p className="text-[11px] text-slate-400">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="w-3.5 h-3.5" />
              Log Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {activeTab === 'events' ? (
          <EventsPage
            onNavigateBookings={() => setActiveTab('bookings')}
            onHoldChanged={() => refreshActiveHoldCount()}
          />
        ) : (
          <MyBookingsPage onHoldChanged={(cnt) => refreshActiveHoldCount(cnt)} />
        )}
      </main>
    </div>
  );
}
