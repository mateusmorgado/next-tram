/** Live map helpers: polyline decoding, where a tram is at a moment, stop grouping, departures. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePolyline, groupStops, parseMapTrips, parseStopTimes, positionAt } from '../src/transit/live-map.ts';

const T0 = Date.parse('2026-12-23T13:49:00Z');
const hop = (dep: string, arr: string, from: [number, number], to: [number, number], extra: object = {}) => ({
  trips: [{ tripId: 'trip-16', routeShortName: '16' }],
  routeColor: 'e1001e',
  mode: 'TRAM',
  from: { name: 'Leipzig, A', stopId: 'a', lat: from[0], lon: from[1] },
  to: { name: 'Leipzig, B', stopId: 'b', lat: to[0], lon: to[1] },
  departure: dep,
  arrival: arr,
  scheduledDeparture: '2026-12-23T13:48:00Z',
  realTime: true,
  ...extra,
});

test('decodes a Google polyline (precision 5)', () => {
  const pts = decodePolyline('w{gxHctrjAIJ');
  assert.deepEqual(pts[0], [51.32748, 12.38866]);
  assert.deepEqual(pts[1], [51.32753, 12.3886]);
});

test('a tram halfway through its hop sits halfway along the track, with its delay', () => {
  const hops = parseMapTrips([hop('2026-12-23T13:49:00Z', '2026-12-23T13:51:00Z', [51.3, 12.3], [51.31, 12.3])]);
  assert.equal(hops[0].line, '16');
  assert.equal(hops[0].delayMin, 1);
  const [v] = positionAt(hops, T0 + 60000);
  assert.ok(Math.abs(v.lat - 51.305) < 1e-6);
  assert.equal(v.waiting, false);
  assert.equal(v.nextStop, 'B');
  assert.ok(v.heading < 1 || v.heading > 359, 'heading north');
});

test('between two hops the tram waits at the stop; far-future trams are hidden', () => {
  const hops = parseMapTrips([
    hop('2026-12-23T13:47:00Z', '2026-12-23T13:48:30Z', [51.29, 12.3], [51.3, 12.3]),
    hop('2026-12-23T13:49:00Z', '2026-12-23T13:51:00Z', [51.3, 12.3], [51.31, 12.3]),
  ]);
  const [v] = positionAt(hops, T0 - 15000);
  assert.equal(v.waiting, true);
  assert.equal(v.nextStop, 'A');
  assert.equal(positionAt(parseMapTrips([hop('2026-12-23T14:00:00Z', '2026-12-23T14:02:00Z', [51.3, 12.3], [51.31, 12.3])]), T0).length, 0);
});

test('platforms with the same name merge into one stop; bus-only stops drop out for trams', () => {
  const stops = groupStops(
    [
      { name: 'Leipzig, Edlichstr.', stopId: 'e1', lat: 51.3447, lon: 12.4149, modes: ['TRAM'] },
      { name: 'Leipzig, Edlichstr.', stopId: 'e2', lat: 51.3449, lon: 12.4151, modes: ['TRAM'] },
      { name: 'Leipzig, Hbf Ostseite', stopId: 'h', lat: 51.34, lon: 12.38, modes: ['BUS'] },
    ],
    ['TRAM'],
  );
  assert.equal(stops.length, 1);
  assert.deepEqual(stops[0].ids, ['e1', 'e2']);
  assert.equal(stops[0].name, 'Edlichstr.');
});

test('stop departures are sorted, with delay and cancellations', () => {
  const list = parseStopTimes(
    {
      stopTimes: [
        { mode: 'TRAM', routeShortName: '7', headsign: 'Sommerfeld', realTime: true, place: { departure: '2026-12-23T13:56:00Z', scheduledDeparture: '2026-12-23T13:56:00Z' } },
        { mode: 'TRAM', routeShortName: '7', headsign: 'Böhlitz-Ehrenberg', realTime: true, cancelled: true, place: { departure: '2026-12-23T13:52:00Z', scheduledDeparture: '2026-12-23T13:46:00Z' } },
        { mode: 'TRAM', routeShortName: '7', headsign: 'Old', place: { departure: '2026-12-23T13:40:00Z' } },
      ],
    },
    T0,
  );
  assert.equal(list.length, 2);
  assert.equal(list[0].headsign, 'Böhlitz-Ehrenberg');
  assert.equal(list[0].delayMin, 6);
  assert.equal(list[0].cancelled, true);
});
