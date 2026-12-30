import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline } from '../src/app/screens/intro/helpers.ts';

function mockRaf() {
  let nextId = 1;
  let now = 1000;
  const callbacks = new Map<number, (t: number) => void>();
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const origNow = performance.now.bind(performance);

  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    callbacks.delete(id);
  };
  performance.now = () => now;

  return {
    step(ms: number) {
      now += ms;
      const batch = [...callbacks.values()];
      callbacks.clear();
      batch.forEach((cb) => cb(now));
    },
    pending() {
      return callbacks.size;
    },
    restore() {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
      performance.now = origNow;
    },
  };
}

test('timeline pauses in place and resumes from paused timestamp', () => {
  const raf = mockRaf();
  try {
    const listeners = new Set<(p: boolean) => void>();
    const ticks: number[] = [];
    const stop = timeline(
      10,
      (s) => ticks.push(Math.round(s * 1000)),
      {
        reduced: false,
        paused: false,
        onPauseChange(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      },
    );

    raf.step(500);
    assert.deepEqual(ticks, [500]);

    // Pause: cancels pending RAF and does not advance while paused
    listeners.forEach((fn) => fn(true));
    assert.equal(raf.pending(), 0);
    raf.step(2000);
    assert.deepEqual(ticks, [500]);

    // Resume: continues from 500ms rather than jumping by 2000ms
    listeners.forEach((fn) => fn(false));
    raf.step(300);
    assert.deepEqual(ticks, [500, 800]);

    stop();
    assert.equal(raf.pending(), 0);
    assert.equal(listeners.size, 0);
  } finally {
    raf.restore();
  }
});

test('timeline renders frozenAt immediately when initially paused and can be resumed', () => {
  const raf = mockRaf();
  try {
    const listeners = new Set<(p: boolean) => void>();
    const ticks: number[] = [];
    const stop = timeline(
      10,
      (s) => ticks.push(Math.round(s * 1000)),
      {
        reduced: true,
        paused: true,
        onPauseChange(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      },
      4,
    );

    assert.deepEqual(ticks, [4000]);
    assert.equal(raf.pending(), 0);

    listeners.forEach((fn) => fn(false));
    raf.step(250);
    assert.deepEqual(ticks, [4000, 4250]);

    stop();
  } finally {
    raf.restore();
  }
});
