import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ROUTES } from '../src/data/stops.ts';
import { directionFor } from '../src/transit/index.ts';
import type { Route } from '../src/transit/index.ts';

const route = DEFAULT_ROUTES[0]; // Edlichstraße / Torgauer Platz → Leipzig Hbf

test('near the destination it is the trip back, near either home stop the way there', () => {
  assert.equal(directionFor(route, { lat: 51.3452, lon: 12.3805 }), 'back');
  assert.equal(directionFor(route, { lat: 51.3446, lon: 12.4155 }), 'out');
  assert.equal(directionFor(route, { lat: 51.348, lon: 12.413 }), 'out');
});

test('near neither end nothing changes', () => {
  assert.equal(directionFor(route, { lat: 52.52, lon: 13.405 }), null); // Berlin
  assert.equal(directionFor(route, { lat: 51.3455, lon: 12.398 }), null); // halfway, over 1 km from both
});

test('on a short route the closer end wins', () => {
  const short: Route = { ...route, stops: [{ stop: { name: 'A', lat: 51.34, lon: 12.38 }, walk: 2 }], dest: { name: 'B', lat: 51.34, lon: 12.39 } };
  assert.equal(directionFor(short, { lat: 51.34, lon: 12.383 }), 'out');
  assert.equal(directionFor(short, { lat: 51.34, lon: 12.387 }), 'back');
});

test('stops without coordinates are never guessed', () => {
  const typed: Route = { ...route, stops: [{ stop: { name: 'A' }, walk: 2 }], dest: { name: 'B' } };
  assert.equal(directionFor(typed, { lat: 51.34, lon: 12.38 }), null);
});
