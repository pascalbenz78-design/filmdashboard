import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  abmelden, angemeldet, anmelden, AnmeldungAbgelehnt, fskSpeichern, laden, markeSpeichern, NichtAngemeldet, NichtErreichbar,
} from './daten.mjs';

// Nachgestellter Server mit erfundenen Daten.
let speicher, anfragen, server;
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k) => speicher.get(k) ?? null,
    setItem: (k, v) => speicher.set(k, v),
    removeItem: (k) => speicher.delete(k),
  },
});
const json = (inhalt, status = 200) => new Response(JSON.stringify(inhalt), { status });
const schein = (n, expires_in = 3600) => json({ access_token: `zugang${n}`, refresh_token: `neu${n}`, expires_in });

beforeEach(() => {
  speicher = new Map();
  anfragen = [];
  server = () => json([]);
  globalThis.fetch = async (url, o) => {
    const a = { pfad: url.replace(/^https:\/\/[^/]+/, ''), ...o };
    anfragen.push(a);
    return server(a);
  };
});
const erneuerungen = () => anfragen.filter((a) => a.pfad.includes('refresh_token')).length;

test('falsches Passwort, zu viele Versuche und Ausfall werden unterschieden', async () => {
  server = () => json({}, 400);
  await assert.rejects(anmelden('a', 'b'), { message: 'E-Mail oder Passwort stimmt nicht.' });
  server = () => json({}, 429);
  await assert.rejects(anmelden('a', 'b'), AnmeldungAbgelehnt);
  server = () => json({}, 503);
  await assert.rejects(anmelden('a', 'b'), NichtErreichbar);
  server = () => { throw new TypeError('Netz'); };
  await assert.rejects(anmelden('a', 'b'), NichtErreichbar);
  assert.equal(angemeldet(), false);
});

test('liest auch mehr als 2000 Filme vollständig', async () => {
  server = ({ pfad }) => {
    if (pfad.startsWith('/auth')) return schein(1);
    const q = new URL(pfad, 'http://x').searchParams;
    if (pfad.includes('/laeufe')) return json([{ beendet_am: '2027-01-01T00:00:00Z' }]);
    if (!pfad.includes('/filme')) return json([]);
    const von = Number(q.get('offset'));
    return json(Array.from({ length: Math.max(0, Math.min(500, 2345 - von)) }, (_, i) => ({ tmdb_id: von + i })));
  };
  await anmelden('a', 'b');
  const d = await laden();
  assert.equal(new Set(d.filme.map((f) => f.tmdb_id)).size, 2345);
  assert.equal(d.stand, '2027-01-01T00:00:00Z');
});

test('abgelaufener Zugang wird genau einmal erneuert', async () => {
  let n = 1;
  server = ({ pfad }) => (pfad.startsWith('/auth') ? schein(n++, n === 2 ? 10 : 3600) : json([]));
  await anmelden('a', 'b');
  await laden();
  assert.equal(erneuerungen(), 1);
  assert.equal(anfragen.at(-1).headers.authorization, 'Bearer zugang2');
});

test('vom Server abgelehnter Zugang wird erneuert', async () => {
  let n = 1;
  server = ({ pfad, headers }) =>
    pfad.startsWith('/auth') ? schein(n++) : headers.authorization === 'Bearer zugang1' ? json({}, 401) : json([]);
  await anmelden('a', 'b');
  await laden();
  assert.equal(erneuerungen(), 1);
});

test('Ausfall beim Erneuern meldet nicht ab, eine ungültige Sitzung schon', async () => {
  server = () => schein(1, 10);
  await anmelden('a', 'b');
  server = () => json({}, 503);
  await assert.rejects(laden(), NichtErreichbar);
  assert.equal(angemeldet(), true);
  server = () => json({}, 400);
  await assert.rejects(laden(), NichtAngemeldet);
  assert.equal(angemeldet(), false);
});

test('Markierung schreibt nur das geänderte Feld, FSK lässt sich entfernen', async () => {
  server = ({ pfad }) => (pfad.startsWith('/auth') ? schein(1) : new Response(null, { status: 204 }));
  await anmelden('a', 'b');
  await markeSpeichern(7, { merkliste: true });
  const gesendet = JSON.parse(anfragen.at(-1).body);
  assert.deepEqual([gesendet.tmdb_id, gesendet.merkliste, 'gesehen' in gesendet], [7, true, false]);
  await fskSpeichern(7, null);
  assert.equal(anfragen.at(-1).method, 'DELETE');
  assert.match(anfragen.at(-1).pfad, /tmdb_id=eq\.7$/);
  await abmelden();
  assert.equal(angemeldet(), false);
});
