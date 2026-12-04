import distributedSystemsPoster from '../assets/posters/distributed-systems.svg';
import civicHackathonPoster from '../assets/posters/civic-hackathon.svg';
import cloudEdgePoster from '../assets/posters/cloud-edge.svg';
import indieMeetupPoster from '../assets/posters/indie-meetup.svg';
import incidentSimPoster from '../assets/posters/incident-sim.svg';
import techShuttlePoster from '../assets/posters/tech-shuttle.svg';
import liveStagePoster from '../assets/posters/live-stage.svg';

export const POSTER_OPTIONS = [
  {
    key: 'distributed-systems',
    label: 'Distributed Systems',
    src: distributedSystemsPoster,
  },
  {
    key: 'civic-hackathon',
    label: 'Civic Tech Expo',
    src: civicHackathonPoster,
  },
  {
    key: 'cloud-edge',
    label: 'Cloud & Edge Lab',
    src: cloudEdgePoster,
  },
  {
    key: 'indie-meetup',
    label: 'Builder Meetup',
    src: indieMeetupPoster,
  },
  {
    key: 'incident-sim',
    label: 'Incident War-Room',
    src: incidentSimPoster,
  },
  {
    key: 'tech-shuttle',
    label: 'Express Coach',
    src: techShuttlePoster,
  },
  {
    key: 'live-stage',
    label: 'Live Arena Stage',
    src: liveStagePoster,
  },
];

const POSTER_MAP = Object.fromEntries(POSTER_OPTIONS.map((p) => [p.key, p.src]));

export function resolveFallbackPoster(event) {
  if (event?.poster_key && POSTER_MAP[event.poster_key]) {
    return POSTER_MAP[event.poster_key];
  }
  const cat = String(event?.category || event?.event_category || '').toLowerCase();
  const layout = String(event?.layout_type || event?.event_layout_type || '').toUpperCase();
  if (layout === 'BUS' || cat.includes('bus') || cat.includes('travel')) {
    return techShuttlePoster;
  }
  if (cat.includes('civic')) return civicHackathonPoster;
  if (cat.includes('meetup')) return indieMeetupPoster;
  if (cat.includes('workshop')) return cloudEdgePoster;
  if (cat.includes('music') || cat.includes('comedy') || cat.includes('arts') || cat.includes('sports')) {
    return liveStagePoster;
  }
  return distributedSystemsPoster;
}
