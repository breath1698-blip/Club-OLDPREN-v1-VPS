import assert from 'node:assert/strict';
import { test } from 'node:test';

test('host can see and cancel a queued match on an idle court while fun games are paused', async t => {
  const control = { addEventListener() {}, setAttribute() {} };
  const root = { querySelector: selector => ['#theme-toggle', '.skip', '#logout'].includes(selector) ? control : null,
    querySelectorAll: () => [] };
  const globals = {
    document: { querySelector: selector => selector === '#app' ? root : null,
      documentElement: { dataset: {} }, getElementById: () => null },
    location: { hash: '#sesi' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {}, setInterval() {},
    fetch: async () => ({ ok: true, json: async () => ({
      players: [], signup: { date: '2026-12-08', playerIds: [] },
      sessions: [{ id: 's', date: '2026-12-08', activeCourts: [1, 2, 3], tournamentCourts: [3],
        registered: [], attendance: {}, regularPaused: true, matches: [
          { id: 'queued', court: 2, status: 'queued', teams: [[{ id: 'p', display: 'Queued player' }], []],
            replacementRequests: ['p'], confirmedReplacements: [] },
        ] }],
    }) }),
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const { host } = await import('../public/host.js');
  await host();
  assert.match(root.innerHTML, /<h3>Lapangan 2<\/h3>/);
  assert.match(root.innerHTML, /Antrean 1.*Dijeda.*Queued player.*cancelMatch.*Batalkan/);
  assert.doesNotMatch(root.innerHTML, /startMatch|data-edit-queue|data-move-queue|confirmReplacement|dismissReplacement|Susun laga/);
});
