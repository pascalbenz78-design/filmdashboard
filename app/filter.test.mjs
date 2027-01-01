import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dauerText, istNeu, leererFilter, passt, sortiert, umschalten, vorschlag } from './filter.mjs';

// Erfundene Filme.
const film = (tmdb_id, mehr = {}) => ({
  tmdb_id, titel: `Film ${tmdb_id}`, originaltitel: null, jahr: 2000, dauer: 90, genres: ['Drama'],
  fsk_quelle: 6, imdb_note: 7.5, imdb_stimmen: 500, darsteller: [], regie: [], netflix: true, disney: false, ...mehr,
});
const filme = [
  film(1, { genres: ['Drama', 'Komödie'], titel: 'Améthyste' }),
  film(2, { genres: ['Komödie'], netflix: false, disney: true, fsk_quelle: 12, jahr: 1990 }),
  film(3, { fsk_quelle: null, dauer: 130 }),
  film(4, { fsk_quelle: 18, regie: ['Zoë Muster'] }),
  film(5, { fsk_quelle: 0, dauer: null, netflix: true, disney: true }),
];
const stand = { marken: new Map([[1, { gesehen: true }], [2, { merkliste: true }]]), fskHand: new Map() };
const ids = (aenderung, s = stand) =>
  filme.filter((f) => passt(f, { ...leererFilter(), ...aenderung }, s)).map((f) => f.tmdb_id);

test('ohne Filter: nur FSK 0, 6 und 12', () => assert.deepEqual(ids({}), [1, 2, 5]));
test('FSK von Hand hat Vorrang', () => {
  assert.deepEqual(ids({}, { ...stand, fskHand: new Map([[1, 18], [3, 12], [4, 16]]) }), [2, 3, 4, 5]);
});
test('mit und ohne Bewertung', () => {
  const ohne = film(6, { imdb_note: null, imdb_stimmen: null, imdb_id: null });
  const pruefe = (bewertung) => passt(ohne, { ...leererFilter(), bewertung }, stand);
  assert.deepEqual([pruefe('mit'), pruefe('ohne'), pruefe('beides')], [false, true, true]);
  assert.deepEqual(ids({ bewertung: 'ohne' }), []);
  assert.equal(sortiert([ohne, ...filme], 'bewertung').at(-1).tmdb_id, 6);
});
test('FSK einzeln', () => {
  assert.deepEqual(ids({ fsk: new Set([12]) }), [2]);
  assert.deepEqual(ids({ fsk: new Set() }), []);
});
test('Genres: eines oder alle', () => {
  const genres = new Set(['Drama', 'Komödie']);
  assert.deepEqual(ids({ genres }), [1, 2, 5]);
  assert.deepEqual(ids({ genres, genreModus: 'alle' }), [1]);
});
test('Anbieter', () => {
  assert.deepEqual(ids({ anbieter: 'netflix' }), [1, 5]);
  assert.deepEqual(ids({ anbieter: 'disney' }), [2, 5]);
});
test('Bereiche schliessen Grenzen ein und Unbekanntes aus', () => {
  assert.deepEqual(ids({ dauerVon: 90, dauerBis: 90 }), [1, 2]);
  assert.deepEqual(ids({ jahrBis: 1990 }), [2]);
  assert.deepEqual(ids({ jahrVon: 1991 }), [1, 5]);
});
test('Status', () => {
  assert.deepEqual(ids({ status: 'gesehen' }), [1]);
  assert.deepEqual(ids({ status: 'ungesehen' }), [2, 5]);
  assert.deepEqual(ids({ status: 'merkliste' }), [2]);
});
test('Nicht interessiert: ausgeblendet, nie vorgeschlagen, über eigenen Filter sichtbar', () => {
  const s = { ...stand, marken: new Map([[1, { uninteressant: true }], [2, { uninteressant: true, gesehen: true }]]) };
  assert.deepEqual(ids({}, s), [5]);
  assert.deepEqual(ids({ status: 'gesehen' }, s), []);
  assert.deepEqual(ids({ status: 'uninteressant' }, s), [1, 2]);
  assert.equal(vorschlag([filme[0]], s.marken, new Set()), null);
});
test('Merken und «nicht interessiert» schliessen sich aus', () => {
  assert.deepEqual(umschalten({ merkliste: true }, 'uninteressant'), { uninteressant: true, merkliste: false });
  assert.deepEqual(umschalten({ uninteressant: true }, 'merkliste'), { merkliste: true, uninteressant: false });
  assert.deepEqual(umschalten({ merkliste: true }, 'gesehen'), { gesehen: true });
  assert.deepEqual(umschalten(undefined, 'merkliste'), { merkliste: true });
  assert.deepEqual(umschalten({ uninteressant: true }, 'uninteressant'), { uninteressant: false });
});
test('Suche ohne Akzente, auch nach Regie', () => {
  assert.deepEqual(ids({ suche: 'amethyste' }), [1]);
  assert.deepEqual(ids({ suche: 'muster zoe' }, { ...stand, fskHand: new Map([[4, 12]]) }), [4]);
});
test('kombiniert', () => {
  assert.deepEqual(ids({ genres: new Set(['Komödie']), anbieter: 'disney', status: 'merkliste', jahrBis: 1995 }), [2]);
});
test('Sortierung', () => {
  assert.deepEqual(sortiert(filme, 'kuerzeste').at(-1).tmdb_id, 5);
  assert.deepEqual(sortiert(filme, 'aelteste')[0].tmdb_id, 2);
  assert.deepEqual(sortiert(filme, 'titel')[0].tmdb_id, 1);
});
test('Vorschlag: nie gesehen, nie zweimal derselbe hintereinander', () => {
  const gezeigt = new Set();
  let letzter = null;
  for (let i = 0; i < 60; i++) {
    const v = vorschlag(filme, stand.marken, gezeigt);
    assert.notEqual(v.tmdb_id, 1);
    assert.notEqual(v.tmdb_id, letzter);
    letzter = v.tmdb_id;
  }
  assert.equal(vorschlag([filme[0]], stand.marken, new Set()), null);
  assert.equal(vorschlag([filme[1]], stand.marken, new Set([2])).tmdb_id, 2);
});
test('Dauer und Neu', () => {
  assert.equal(dauerText(125), '2 Std. 5 Min.');
  assert.equal(dauerText(120), '2 Std.');
  assert.equal(dauerText(45), '45 Min.');
  assert.equal(dauerText(null), null);
  assert.equal(istNeu({ neu_seit: '2027-01-15' }, new Date(2027, 0, 31)), true);
  assert.equal(istNeu({ neu_seit: '2026-12-31' }, new Date(2027, 0, 1)), false);
});

test('nicht mehr verfügbare Filme bleiben nur, wenn sie gesehen oder gemerkt sind', () => {
  const weg = [1, 2, 3].map((id) => film(id, { aktiv: false, netflix: false }));
  const marken = new Map([[1, { gesehen: true }], [2, { merkliste: true }]]);
  const sichtbar = weg.filter((f) => passt(f, leererFilter(), { marken, fskHand: new Map() }));
  assert.deepEqual(sichtbar.map((f) => f.tmdb_id), [1, 2]);
  assert.equal(vorschlag(sichtbar, marken, new Set()), null);
});
