import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anbieterId, ausschlussgrund, fremdeSchrift, fskAus, istIndisch, istStandup, laenderVon, mitLateinischenNamen, zeile } from './regeln.mjs';

// Alle Angaben in dieser Datei sind erfunden.
const frei = (land, ...werte) => ({
  iso_3166_1: land,
  release_dates: werte.map((certification) => ({ certification })),
});

test('FSK: höchste deutsche Freigabe gilt', () => {
  assert.equal(fskAus({ results: [frei('DE', '6', '', '12')] }), 12);
  assert.equal(fskAus({ results: [frei('DE', '0')] }), 0);
});

test('FSK: andere Länder und unbekannte Werte ergeben keine Freigabe', () => {
  assert.equal(fskAus({ results: [frei('AT', '12'), frei('CH', '6')] }), null);
  assert.equal(fskAus({ results: [frei('DE', '', 'PG-13', '14')] }), null);
  assert.equal(fskAus(undefined), null);
});

test('Grenzwerte der Auswahl', () => {
  const gut = { imdb_id: 'tt1', typ: 'movie', dauer: 40, note: 7.0, stimmen: 100 };
  assert.equal(ausschlussgrund(gut), null);
  assert.equal(ausschlussgrund({ ...gut, note: 6.9 }), 'bewertung_zu_tief');
  assert.equal(ausschlussgrund({ ...gut, stimmen: 99 }), 'bewertung_zu_tief');
  assert.equal(ausschlussgrund({ ...gut, dauer: 39 }), 'kurzfilm');
  assert.equal(ausschlussgrund({ ...gut, dauer: null }), 'ohne_dauer');
  assert.equal(ausschlussgrund({ ...gut, typ: 'tvSpecial' }), 'kein_film');
  assert.equal(ausschlussgrund({ ...gut, typ: undefined }), 'ohne_imdb_typ');
  const ohne = { ...gut, note: undefined, stimmen: undefined };
  assert.equal(ausschlussgrund(ohne), null);
  assert.equal(ausschlussgrund({ ...ohne, typ: 'tvSpecial' }), 'kein_film');
  assert.equal(ausschlussgrund({ imdb_id: null, dauer: 90 }), null);
  assert.equal(ausschlussgrund({ imdb_id: null, dauer: 30 }), 'kurzfilm');
});

test('Stand-up wird erkannt, Spielfilme über Komiker bleiben', () => {
  const s = {
    genres: [{ name: 'Komödie' }], keywords: { keywords: [{ name: 'stand-up comedy' }] }, credits: { cast: [{}] },
  };
  assert.equal(istStandup(s), true);
  assert.equal(istStandup({ ...s, credits: { cast: [{}, {}, {}, {}] } }), false);
  assert.equal(istStandup({ ...s, genres: [{ name: 'Komödie' }, { name: 'Drama' }] }), false);
  const ohneWort = { ...s, keywords: { keywords: [] } };
  assert.equal(istStandup(ohneWort), true); // Soloauftritt
  const zwei = { ...ohneWort, credits: { cast: [{ name: 'Eva Muster' }, { name: 'Max Beispiel' }] } };
  assert.equal(istStandup({ ...zwei, title: 'Ein Sommer' }), false);
  assert.equal(istStandup({ ...zwei, title: 'Eva Muster - Live' }), true);
  assert.equal(istStandup({ genres: [], credits: { cast: [{ name: 'Eva Muster' }] }, title: 'Ein Film' }), false);
});

test('Namen in fremder Schrift werden nur mit lateinischer Form ersetzt', () => {
  assert.equal(fremdeSchrift('Zoë Müller-O’Neil Jr. 2'), false);
  assert.equal(fremdeSchrift('山田'), true);
  const d = { title: '映画', credits: { cast: [{ id: 1, name: '山田' }, { id: 2, name: 'Иван' }, { id: 3, name: 'Zoë' }], crew: [] } };
  const neu = mitLateinischenNamen(d, { title: 'Film', credits: { cast: [{ id: 1, name: 'Yamada' }, { id: 3, name: 'Zoe' }] } });
  assert.equal(neu.title, 'Film');
  assert.equal(mitLateinischenNamen({ title: 'Größe' }, { title: 'Size' }).title, 'Größe');
  assert.equal(mitLateinischenNamen(d, null).title, '映画');
  assert.deepEqual(neu.credits.cast.map((p) => p.name), ['Yamada', 'Иван', 'Zoë']);
});

test('Länder: Ursprungsland zuerst, nichts erfunden', () => {
  const p = (...l) => l.map((iso_3166_1) => ({ iso_3166_1 }));
  assert.deepEqual(laenderVon({ production_countries: p('GB', 'US'), origin_country: ['US'] }), ['US', 'GB']);
  assert.deepEqual(laenderVon({ production_countries: p('GB'), origin_country: ['US'] }), ['GB']);
  assert.deepEqual(laenderVon({}), []);
});

test('indische Filme: nur das Hauptland zählt', () => {
  const d = (haupt, ...l) => ({ origin_country: haupt, production_countries: l.map((iso_3166_1) => ({ iso_3166_1 })) });
  assert.equal(istIndisch(d(['IN'], 'GB', 'IN')), true);
  assert.equal(istIndisch(d(['US'], 'IN', 'US')), false);
  assert.equal(istIndisch({}), false);
});

test('Anbieter muss eindeutig gefunden werden', () => {
  const liste = [{ provider_name: 'A', provider_id: 1 }, { provider_name: 'A mit Werbung', provider_id: 2 }];
  assert.equal(anbieterId(liste, ['A']), 1);
  assert.throws(() => anbieterId(liste, ['B']));
});

test('Zeile: leere Angaben bleiben leer, Bewertung kommt von IMDb', () => {
  const z = zeile(
    { id: 1, imdb_id: 'tt1', title: 'T', original_title: 'T', overview: '', runtime: 0, vote_average: 9.9 },
    { note: 7.5, stimmen: 2000, dauer: 90, jahr: 2001 },
    new Set(['disney']),
  );
  assert.equal(z.inhalt_tmdb, null);
  assert.equal(z.plakat, null);
  assert.equal(z.dauer, 90);
  assert.equal(z.jahr, 2001);
  assert.equal(z.imdb_note, 7.5);
  assert.deepEqual([z.netflix, z.disney, z.regie], [false, true, []]);
});
