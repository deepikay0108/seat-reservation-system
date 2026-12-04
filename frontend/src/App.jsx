import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Home, LogOut, Ticket } from 'lucide-react';
import { api, clearAuthSession, getAuthToken, getStoredUser } from './api/client';
import AuthPage from './pages/AuthPage';
import EventsPage from './pages/EventsPage';
import LandingPage from './pages/LandingPage';
import MyBookingsPage from './pages/MyBookingsPage';

export default function App() {
  const [user, setUser] = useState(() => (getAuthToken() ? getStoredUser() : null));
  const [view, setView] = useState(() => (getAuthToken() && getStoredUser() ? 'events' : 'landing'));
  const [authMode, setAuthMode] = useState('login');
  const [activeHoldCount, setActiveHoldCount] = useState(0);
  const [selectedLandingEvent, setSelectedLandingEvent] = useState(null);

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
      setView('auth');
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
    setSelectedLandingEvent(null);
    setView('landing');
  };

  if (view === 'landing') {
    return (
      <LandingPage
        user={user}
        onOpenAuth={(mode = 'login') => {
          setAuthMode(mode);
          setView('auth');
        }}
        onOpenEvents={() => setView('events')}
        onSelectEvent={(ev) => {
          setSelectedLandingEvent(ev);
          setView('events');
        }}
      />
    );
  }

  if (!user || view === 'auth') {
    return (
      <AuthPage
        initialMode={authMode}
        onAuthenticated={(loggedInUser) => {
          setUser(loggedInUser);
          setView('events');
        }}
        onBackToLanding={() => setView('landing')}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-4 sm:gap-6">
            <button
              type="button"
              onClick={() => setView('landing')}
              className="flex items-center gap-2.5 text-left"
              title="Back to FairSeat Landing Page"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow">
                <Ticket className="h-5 w-5" />
              </span>
              <div className="hidden sm:block">
                <span className="block text-sm font-bold tracking-tight text-white">FairSeat</span>
                <span className="block text-[11px] text-slate-400">Seat Booking Engine</span>
              </div>
            </button>

            <nav className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setView('landing')}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-400 hover:text-white transition"
              >
                <Home className="w-4 h-4" />
                <span className="hidden sm:inline">Home</span>
              </button>

              <button
                type="button"
                onClick={() => setView('events')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  view === 'events' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <CalendarDays className="w-4 h-4" />
                Events
              </button>

              <button
                type="button"
                onClick={() => setView('bookings')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  view === 'bookings'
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
            <div className="hidden md:block text-right">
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
        {view === 'events' ? (
          <EventsPage
            initialSelectedEvent={selectedLandingEvent}
            onClearInitialEvent={() => setSelectedLandingEvent(null)}
            onNavigateBookings={() => setView('bookings')}
            onHoldChanged={() => refreshActiveHoldCount()}
          />
        ) : (
          <MyBookingsPage onHoldChanged={(cnt) => refreshActiveHoldCount(cnt)} />
        )}
      </main>
    </div>
  );
}
