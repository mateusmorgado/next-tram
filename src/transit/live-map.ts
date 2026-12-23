/**
 * Data for the live map: trams moving between stops, stops in view, next departures at a stop.
 *
 * Where the positions come from: Transitous (MOTIS 2) /map/trips returns, for a map area and a
 * time window, every stop-to-stop hop of every vehicle with its track (polyline) and its
 * departure and arrival times. Those times already include the live delays the operators send.
 * We place each vehicle along the track by how much of the hop's time has passed. So a position
 * is an estimate from timetable + live delays, not a GPS fix: no free source sends GPS for LVB or BVG.
 *
 * Pure helpers (decodePolyline, positionAt, groupStops, …) take `now` as an argument so the tests
 * need no network or clock.
 */
import { TRANSITOUS_BASE } from './constants.ts';
import { shortStopName } from './names.ts';
import { lineLabel, productFromMotisMode } from './products.ts';
import type { Product } from './types.ts';

export type LatLon = [number, number];

/** One stop-to-stop hop of one vehicle. */
export interface MapHop {
  tripId: string;
  line: string;
  product: Product;
  /** GTFS route colour from the feed, without '#', if any. */
  apiColor?: string;
  fromName: string;
  toName: string;
  depMs: number;
  arrMs: number;
  /** Minutes behind the timetable at departure (negative = early). */
  delayMin: number;
  realTime: boolean;
  path: LatLon[];
  /** Running length along `path` in km, same length as `path`. */
  cum: number[];
}

/** A vehicle drawn on the map at one moment. */
export interface MapVehicle {
  tripId: string;
  line: string;
  product: Product;
  apiColor?: string;
  lat: number;
  lon: number;
  /** Direction of travel in degrees (0 = north, clockwise). */
  heading: number;
  /** Standing at `fromName` waiting to leave. */
  waiting: boolean;
  nextStop: string;
  delayMin: number;
  realTime: boolean;
}

/** A stop as drawn on the map: all platforms with the same name merged into one dot. */
export interface MapStop {
  name: string;
  lat: number;
  lon: number;
  /** Platform ids (for departures). */
  ids: string[];
  modes: string[];
}

/** One departure in a stop's popup. */
export interface MapDeparture {
  line: string;
  product: Product;
  apiColor?: string;
  headsign: string;
  depMs: number;
  delayMin: number;
  realTime: boolean;
  cancelled: boolean;
}

type Json = any; // API replies are untrusted: read defensively.

// ── Geometry ──

/** Google encoded polyline (precision 5, what Transitous sends) → [lat, lon] points. */
export function decodePolyline(str: string, precision = 5): LatLon[] {
  const out: LatLon[] = [];
  const f = 10 ** precision;
  let i = 0;
  let lat = 0;
  let lon = 0;
  while (i < str.length) {
    for (let k = 0; k < 2; k++) {
      let result = 0;
      let shift = 0;
      let b: number;
      do {
        b = str.charCodeAt(i++) - 63;
        result |= (b & 31) << shift;
        shift += 5;
      } while (b >= 32 && i < str.length);
      const v = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += v;
      else lon += v;
    }
    out.push([lat / f, lon / f]);
  }
  return out;
}

function km(a: LatLon, b: LatLon): number {
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = (((b[1] - a[1]) * Math.PI) / 180) * Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180);
  return 6371 * Math.hypot(dLat, dLon);
}

function bearing(a: LatLon, b: LatLon): number {
  const dLon = (((b[1] - a[1]) * Math.PI) / 180) * Math.cos((a[0] * Math.PI) / 180);
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  return ((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360;
}

export function cumulative(path: LatLon[]): number[] {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + km(path[i - 1], path[i]));
  return cum;
}

/** The point `share` (0…1) of the way along a path, and the heading there. */
export function pointAlong(path: LatLon[], cum: number[], share: number): { lat: number; lon: number; heading: number } {
  if (path.length === 0) return { lat: 0, lon: 0, heading: 0 };
  if (path.length === 1) return { lat: path[0][0], lon: path[0][1], heading: 0 };
  const total = cum[cum.length - 1];
  const target = Math.min(Math.max(share, 0), 1) * total;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < target) i++;
  const a = path[i - 1];
  const b = path[i];
  const seg = cum[i] - cum[i - 1];
  const f = seg > 0 ? (target - cum[i - 1]) / seg : 0;
  return { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f, heading: bearing(a, b) };
}

// ── Parsing ──

const ms = (v: unknown): number => {
  const n = Date.parse(String(v ?? ''));
  return Number.isFinite(n) ? n : NaN;
};

/** /api/v1/map/trips reply → hops. Hops without times or track are dropped. */
export function parseMapTrips(items: unknown): MapHop[] {
  const out: MapHop[] = [];
  for (const it of (Array.isArray(items) ? items : []) as Json[]) {
    const depMs = ms(it?.departure);
    const arrMs = ms(it?.arrival);
    if (!Number.isFinite(depMs) || !Number.isFinite(arrMs) || arrMs < depMs) continue;
    const path = typeof it.polyline === 'string' ? decodePolyline(it.polyline) : [];
    if (path.length === 0 && Number.isFinite(it?.from?.lat) && Number.isFinite(it?.to?.lat)) {
      path.push([it.from.lat, it.from.lon], [it.to.lat, it.to.lon]);
    }
    if (path.length === 0) continue;
    const trip = Array.isArray(it.trips) ? it.trips[0] : null;
    const product = productFromMotisMode(it.mode);
    const sched = ms(it.scheduledDeparture);
    out.push({
      tripId: String(trip?.tripId ?? `${it.from?.stopId}-${depMs}`),
      line: lineLabel(trip?.routeShortName ?? '', product),
      product,
      apiColor: typeof it.routeColor === 'string' ? it.routeColor : undefined,
      fromName: shortStopName(it.from?.name ?? ''),
      toName: shortStopName(it.to?.name ?? ''),
      depMs,
      arrMs,
      delayMin: Number.isFinite(sched) ? Math.round((depMs - sched) / 60000) : 0,
      realTime: it.realTime === true,
      path,
      cum: cumulative(path),
    });
  }
  return out;
}

/**
 * Where every vehicle is at `now`. A vehicle has several hops in the reply (one per stop pair);
 * we take the one it is on now, or else the next one it starts (it is then waiting at that stop).
 */
export function positionAt(hops: MapHop[], now: number): MapVehicle[] {
  const byTrip = new Map<string, MapHop[]>();
  for (const h of hops) {
    const list = byTrip.get(h.tripId);
    if (list) list.push(h);
    else byTrip.set(h.tripId, [h]);
  }
  const out: MapVehicle[] = [];
  for (const list of byTrip.values()) {
    list.sort((a, b) => a.depMs - b.depMs);
    let hop = list.find((h) => h.depMs <= now && now <= h.arrMs);
    let waiting = false;
    if (!hop) {
      const next = list.find((h) => h.depMs > now);
      const prev = [...list].reverse().find((h) => h.arrMs < now);
      // Between two hops (dwell at a stop), or before the first hop we know: stand at the stop.
      // Show a waiting vehicle only up to 2 minutes ahead, so trams at the depot don't pile up.
      if (next && (prev || next.depMs - now <= 120000)) {
        hop = next;
        waiting = true;
      }
    }
    if (!hop) continue;
    const share = waiting ? 0 : hop.arrMs === hop.depMs ? 1 : (now - hop.depMs) / (hop.arrMs - hop.depMs);
    const p = pointAlong(hop.path, hop.cum, share);
    out.push({
      tripId: hop.tripId,
      line: hop.line,
      product: hop.product,
      apiColor: hop.apiColor,
      lat: p.lat,
      lon: p.lon,
      heading: p.heading,
      waiting,
      nextStop: waiting ? hop.fromName : hop.toName,
      delayMin: hop.delayMin,
      realTime: hop.realTime,
    });
  }
  return out;
}

/** /api/v1/map/stops reply → one dot per stop name, only stops served by `modes`. */
export function groupStops(items: unknown, modes: string[]): MapStop[] {
  const byName = new Map<string, MapStop & { n: number }>();
  for (const s of (Array.isArray(items) ? items : []) as Json[]) {
    const sm: string[] = Array.isArray(s?.modes) ? s.modes : [];
    if (!sm.some((m) => modes.includes(m))) continue;
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon) || !s.stopId) continue;
    const name = shortStopName(String(s.name ?? ''));
    const g = byName.get(name);
    if (g && Math.abs(g.lat - s.lat) < 0.004 && Math.abs(g.lon - s.lon) < 0.006) {
      g.lat = (g.lat * g.n + s.lat) / (g.n + 1);
      g.lon = (g.lon * g.n + s.lon) / (g.n + 1);
      g.n++;
      g.ids.push(String(s.stopId));
      for (const m of sm) if (!g.modes.includes(m)) g.modes.push(m);
    } else if (!g) {
      byName.set(name, { name, lat: s.lat, lon: s.lon, ids: [String(s.stopId)], modes: [...sm], n: 1 });
    }
  }
  return [...byName.values()].map(({ n: _n, ...s }) => s);
}

/** /api/v1/stoptimes reply → departures, soonest first, without trips that end here. */
export function parseStopTimes(reply: unknown, now: number): MapDeparture[] {
  const list: Json[] = Array.isArray((reply as Json)?.stopTimes) ? (reply as Json).stopTimes : [];
  const out: MapDeparture[] = [];
  for (const s of list) {
    const depMs = ms(s?.place?.departure);
    if (!Number.isFinite(depMs) || depMs < now - 30000) continue;
    const sched = ms(s.place.scheduledDeparture);
    const product = productFromMotisMode(s.mode, s.routeType);
    out.push({
      line: lineLabel(s.routeShortName ?? s.displayName ?? '', product),
      product,
      apiColor: typeof s.routeColor === 'string' ? s.routeColor : undefined,
      headsign: shortStopName(String(s.headsign ?? s.tripTo?.name ?? '')),
      depMs,
      delayMin: Number.isFinite(sched) ? Math.round((depMs - sched) / 60000) : 0,
      realTime: s.realTime === true,
      cancelled: s.cancelled === true || s.tripCancelled === true,
    });
  }
  return out.sort((a, b) => a.depMs - b.depMs);
}

// ── Network ──

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

const box = (b: Bounds) => ({ min: `${b.south.toFixed(5)},${b.west.toFixed(5)}`, max: `${b.north.toFixed(5)},${b.east.toFixed(5)}` });

export function createMapClient(fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a)) {
  async function getJson(url: string, signal?: AbortSignal): Promise<Json> {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  return {
    /** Every hop in the area between `from` and `to` (ms). */
    async trips(b: Bounds, from: number, to: number, zoom: number, signal?: AbortSignal): Promise<MapHop[]> {
      const p = new URLSearchParams({
        ...box(b),
        startTime: new Date(from).toISOString(),
        endTime: new Date(to).toISOString(),
        zoom: String(Math.round(zoom)),
      });
      return parseMapTrips(await getJson(`${TRANSITOUS_BASE}/api/v1/map/trips?${p}`, signal));
    },

    async stops(b: Bounds, modes: string[], signal?: AbortSignal): Promise<MapStop[]> {
      const p = new URLSearchParams(box(b));
      return groupStops(await getJson(`${TRANSITOUS_BASE}/api/v1/map/stops?${p}`, signal), modes);
    },

    /** Next departures at a stop: all its platforms (radius around the first one). */
    async departures(stop: MapStop, modes: string[], now: number, n = 8): Promise<MapDeparture[]> {
      const p = new URLSearchParams({ stopId: stop.ids[0], radius: '120', n: String(n + 4), mode: modes.join(',') });
      return parseStopTimes(await getJson(`${TRANSITOUS_BASE}/api/v1/stoptimes?${p}`), now).slice(0, n);
    },
  };
}
