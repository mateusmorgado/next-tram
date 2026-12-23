/** Which way you're probably going: near the destination means the trip back home. */
import { distanceKm } from './geo.ts';
import type { Place, Route } from './types.ts';

/** "Near" a stop: about a 12 minute walk. */
export const NEAR_KM = 1;

/**
 * 'back' near the destination, 'out' near a home stop, whichever is closer.
 * null when you're near neither, or the stops have no coordinates: then nothing should change.
 */
export function directionFor(route: Route, here: Place): 'out' | 'back' | null {
  const home = Math.min(...route.stops.map((s) => distanceKm(here, s.stop)));
  const dest = distanceKm(here, route.dest);
  if (Math.min(home, dest) > NEAR_KM) return null;
  return dest < home ? 'back' : 'out';
}
