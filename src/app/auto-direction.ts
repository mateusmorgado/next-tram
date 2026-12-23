/** Opt-in "Direction when you open: by location": near the destination the app starts on the trip back. */
import { renderRoute } from './components/route-bar.ts';
import { client } from './config.ts';
import { refresh, resetData } from './data.ts';
import { $ } from './dom.ts';
import { syncSetupForm } from './setup/sheet.ts';
import { activeRoute, saveState, session, state } from './store.ts';
import { t } from '../i18n/index.ts';
import { directionFor, sameStopName } from '../transit/index.ts';
import type { Place, Route } from '../transit/index.ts';

/** On open, the first request waits this long for the location, so the wrong direction doesn't flash up. */
const WAIT_MS = 800;

/** The position stays on the device: it is only compared with the route's own stops. */
function locate(): Promise<Place> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('no geolocation'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      reject,
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 2 * 60_000 },
    );
  });
}

/** Stops that were typed instead of picked have no coordinates yet: look them up once and keep them. */
async function fillCoordinates(route: Route): Promise<void> {
  const missing = [...route.stops.map((s) => s.stop), route.dest].filter((s) => s.lat == null || s.lon == null);
  if (!missing.length) return;
  await Promise.all(
    missing.map(async (stop) => {
      const found = await client.searchStops(route.city, stop.query || stop.name).catch(() => []);
      const match = found.find((s) => sameStopName(s.name, stop.name) && s.lat != null && s.lon != null);
      if (match) Object.assign(stop, { lat: match.lat, lon: match.lon });
    }),
  );
  saveState();
}

/** Turns the route to match where you are, unless you chose a direction or route yourself meanwhile. */
async function turnToLocation(): Promise<void> {
  const choice = session.directionChoice;
  const route = activeRoute();
  try {
    const [here] = await Promise.all([locate(), fillCoordinates(route)]);
    const direction = directionFor(route, here);
    if (!direction || choice !== session.directionChoice || route !== activeRoute()) return;
    if (session.reversed === (direction === 'back')) return;
    session.reversed = direction === 'back';
    renderRoute();
    if (session.lastAttempt) {
      // The other direction is already on screen or loading: replace it.
      resetData();
      void refresh();
    }
  } catch {} // no location: keep the direction as it is
}

/** App start. Resolves when the direction is known, or after a short wait (it can still turn later). */
export async function directionOnOpen(): Promise<void> {
  if (!state.autoDirection) return;
  await Promise.race([turnToLocation(), new Promise((r) => setTimeout(r, WAIT_MS))]);
}

/** Back in the app after a while: you may be at the other end of the route now. */
export function directionOnReturn(): void {
  if (state.autoDirection) void turnToLocation();
}

/** The setting. Turning it on asks for the location permission right away, not at the next open. */
export function setAutoDirection(on: boolean): void {
  state.autoDirection = on;
  saveState();
  syncSetupForm();
  const error = $('autoDirError');
  error.hidden = true;
  if (!on) return;
  locate().catch((err: Partial<GeolocationPositionError>) => {
    if (err.code === 2 || err.code === 3) return; // allowed, just no position right now
    state.autoDirection = false;
    saveState();
    syncSetupForm();
    error.textContent = t('setup.dirBlocked');
    error.hidden = false;
  });
}
