// Holt Katalog, Bewertungen und FSK und übergibt sie in einem Zug an Supabase.
// Wichtig: Die Protokolle bei GitHub sind öffentlich. Hier nie Filmdaten, Adressen
// mit Schlüsseln oder Antworten der Dienste ausgeben.
import { imdbAngaben } from './imdb.mjs';
import { anbieterId, ausschlussgrund, fremdeSchrift, istIndisch, istStandup, mitLateinischenNamen, zeile } from './regeln.mjs';

const { TMDB_SCHLUESSEL, SUPABASE_URL, SUPABASE_SECRET_KEY, ERZWINGEN } = process.env;
const TMDB = 'https://api.themoviedb.org/3';
const MAX_SEITEN = 500;
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

async function tmdb(pfad, parameter = {}) {
  const url = new URL(TMDB + pfad);
  for (const [k, v] of Object.entries(parameter)) url.searchParams.set(k, v);
  const schluessel = TMDB_SCHLUESSEL.trim();
  const kopf = { accept: 'application/json' };
  // TMDB gibt zwei Arten von Schlüsseln aus, beide funktionieren.
  if (schluessel.startsWith('eyJ')) kopf.authorization = `Bearer ${schluessel}`;
  else url.searchParams.set('api_key', schluessel);

  for (let versuch = 1; ; versuch++) {
    let status = 0;
    try {
      const antwort = await fetch(url, { headers: kopf, signal: AbortSignal.timeout(30_000) });
      if (antwort.ok) return await antwort.json();
      status = antwort.status;
    } catch {
      // Netzwerkfehler: unten erneut versuchen.
    }
    if (status === 401) throw new Error('TMDB lehnt den Schlüssel ab');
    if (status === 404) return null;
    const erneut = status === 0 || status === 429 || status >= 500;
    if (!erneut || versuch === 6) throw new Error(`TMDB-Abfrage fehlgeschlagen (${status})`);
    await warte(1000 * 2 ** versuch);
  }
}

/** Arbeitet eine Liste mit begrenzter Anzahl gleichzeitiger Abfragen ab. */
async function parallel(liste, anzahl, aufgabe) {
  const ergebnis = new Array(liste.length);
  let naechste = 0;
  await Promise.all(
    Array.from({ length: anzahl }, async () => {
      while (naechste < liste.length) {
        const i = naechste++;
        ergebnis[i] = await aufgabe(liste[i]);
      }
    }),
  );
  return ergebnis;
}

// Von TMDB gemeldete Treffer, zum Vergleich mit den tatsächlich erhaltenen.
let gemeldet = 0;

async function suche(filter) {
  const seite = async (page) => {
    const antwort = await tmdb('/discover/movie', { ...filter, page });
    if (!antwort) throw new Error('TMDB-Katalogseite fehlt');
    return antwort;
  };
  const erste = await seite(1);
  if (erste.total_pages > MAX_SEITEN) return null;
  const nummern = Array.from({ length: Math.max(0, erste.total_pages - 1) }, (_, i) => i + 2);
  const weitere = await parallel(nummern, 8, seite);
  const ids = new Set([erste, ...weitere].flatMap((s) => s.results.map((f) => f.id)));
  gemeldet += erste.total_results;
  if (ids.size < erste.total_results * 0.97) throw new Error('TMDB-Katalog ist unvollständig');
  return ids;
}

async function katalog(anbieter) {
  const filter = {
    language: 'de-DE',
    watch_region: 'CH',
    with_watch_providers: anbieter,
    with_watch_monetization_types: 'flatrate',
    include_adult: 'false',
    include_video: 'true',
    sort_by: 'primary_release_date.asc',
  };
  const alle = await suche(filter);
  if (alle) return alle;
  // Zu viele Treffer für eine Abfrage: nach Jahren aufteilen.
  const ids = new Set();
  const bisJahr = new Date().getFullYear() + 1;
  for (const [von, bis] of [[1870, 1979], ...Array.from({ length: bisJahr - 1979 }, (_, i) => [1980 + i, 1980 + i])]) {
    const teil = await suche({
      ...filter,
      'primary_release_date.gte': `${von}-01-01`,
      'primary_release_date.lte': `${bis}-12-31`,
    });
    if (!teil) throw new Error('TMDB-Katalog ist zu gross für die Aufteilung nach Jahren');
    teil.forEach((id) => ids.add(id));
  }
  return ids;
}

async function supabase(pfad, inhalt) {
  const antwort = await fetch(`${SUPABASE_URL.trim().replace(/\/+$/, '')}/rest/v1/${pfad}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_SECRET_KEY.trim(), 'content-type': 'application/json', prefer: 'return=minimal' },
    body: JSON.stringify(inhalt),
  });
  if (antwort.ok) return;
  // Nur die eigenen, unverfänglichen Meldungen der Datenbankfunktion weitergeben.
  const text = await antwort.text();
  const bekannt = ['Ein Anbieter liefert keine Filme', 'Auffaellig wenige Filme'].find((m) => text.includes(m));
  throw new Error(bekannt ?? `Supabase hat die Daten nicht angenommen (${antwort.status})`);
}

/** Gesehene und gemerkte Filme. Sie bleiben in der App, auch wenn kein Anbieter sie mehr führt. */
async function zuBehalten() {
  const ids = [];
  for (let start = 0; ; start += 1000) {
    const antwort = await fetch(
      `${SUPABASE_URL.trim().replace(/\/+$/, '')}/rest/v1/markierungen?select=tmdb_id&or=(gesehen.is.true,merkliste.is.true)&order=tmdb_id&limit=1000&offset=${start}`,
      { headers: { apikey: SUPABASE_SECRET_KEY.trim() }, signal: AbortSignal.timeout(30_000) },
    );
    if (!antwort.ok) throw new Error(`Supabase gibt die Markierungen nicht heraus (${antwort.status})`);
    const zeilen = await antwort.json();
    ids.push(...zeilen.map((z) => z.tmdb_id));
    if (zeilen.length < 1000) return ids;
  }
}

const filmangaben = (id) =>
  tmdb(`/movie/${id}`, { language: 'de-DE', append_to_response: 'credits,release_dates,keywords' });

async function hauptlauf() {
  const liste = (await tmdb('/watch/providers/movie', { watch_region: 'CH', language: 'de-DE' }))?.results ?? [];
  const nummern = {
    netflix: anbieterId(liste, ['Netflix']),
    disney: anbieterId(liste, ['Disney Plus', 'Disney+']),
  };

  const anbieterJeFilm = new Map();
  const zahlen = {
    anbieter_gefunden: liste
      .filter((a) => /netflix|disney/i.test(a.provider_name))
      .map((a) => `${a.provider_name} (${a.provider_id})`),
    katalog: {},
    ausgeschlossen: {},
  };
  for (const [name, nummer] of Object.entries(nummern)) {
    gemeldet = 0;
    const ids = await katalog(nummer);
    zahlen.katalog[name] = ids.size;
    zahlen.katalog[`${name}_gemeldet`] = gemeldet;
    for (const id of ids) {
      if (!anbieterJeFilm.has(id)) anbieterJeFilm.set(id, new Set());
      anbieterJeFilm.get(id).add(name);
    }
  }
  console.log('Katalog geladen');

  const details = (
    await parallel([...anbieterJeFilm.keys()], 15, filmangaben)
  ).filter(Boolean);
  zahlen.verschiedene_filme = anbieterJeFilm.size;
  zahlen.bei_beiden = [...anbieterJeFilm.values()].filter((a) => a.size === 2).length;
  zahlen.ohne_filmangaben = anbieterJeFilm.size - details.length;
  if (zahlen.ohne_filmangaben > anbieterJeFilm.size * 0.02) throw new Error('TMDB liefert zu viele Filme ohne Angaben');
  const behalten = new Set(await zuBehalten());
  const fehlende = [...behalten].filter((id) => !anbieterJeFilm.has(id));
  details.push(...(await parallel(fehlende, 15, filmangaben)).filter(Boolean));
  console.log('Filmangaben geladen');

  const imdb = await imdbAngaben(new Set(details.map((d) => d.imdb_id).filter(Boolean)));
  console.log('IMDb-Datensätze gelesen');

  const filme = [];
  for (const d of details) {
    const i = imdb.get(d.imdb_id) ?? {};
    const grund =
      ausschlussgrund({ ...i, imdb_id: d.imdb_id, dauer: d.runtime || i.dauer }) ?? (istStandup(d) ? 'standup' : istIndisch(d) ? 'indisch' : null);
    const angeboten = anbieterJeFilm.has(d.id);
    if (grund && angeboten) zahlen.ausgeschlossen[grund] = (zahlen.ausgeschlossen[grund] ?? 0) + 1;
    const aktiv = angeboten && !grund;
    if (aktiv || behalten.has(d.id)) filme.push({ ...zeile(d, i, anbieterJeFilm.get(d.id) ?? new Set()), aktiv });
  }
  // Titel und Namen in fremder Schrift durch die lateinische Form ersetzen, soweit TMDB sie kennt.
  const detailsJeId = new Map(details.map((d) => [d.id, d]));
  const fertig = await parallel(filme, 15, async (z) => {
    if (![z.titel ?? '', ...z.darsteller, ...z.regie].some(fremdeSchrift)) return z;
    const d = detailsJeId.get(z.tmdb_id);
    const englisch = await tmdb(`/movie/${z.tmdb_id}`, { language: 'en-US', append_to_response: 'credits' });
    return { ...zeile(mitLateinischenNamen(d, englisch), imdb.get(d.imdb_id) ?? {}, anbieterJeFilm.get(d.id) ?? new Set()), aktiv: z.aktiv };
  });

  await supabase('rpc/filme_uebernehmen', {
    p_filme: fertig,
    p_zahlen: zahlen,
    p_erzwingen: ERZWINGEN === 'true',
  });
  console.log('Daten übernommen');
}

const fehlend = Object.entries({ TMDB_SCHLUESSEL, SUPABASE_URL, SUPABASE_SECRET_KEY })
  .filter(([, wert]) => !wert?.trim())
  .map(([name]) => name);
if (fehlend.length) {
  console.error(`Diese Angaben fehlen in den GitHub-Secrets: ${fehlend.join(', ')}`);
  process.exit(1);
}
try {
  await hauptlauf();
} catch (fehler) {
  // Nur selbst formulierte Meldungen ausgeben, nie Rohdaten.
  const meldung = fehler?.constructor === Error && !fehler.code ? fehler.message : 'Unerwarteter Fehler';
  console.error(`Abbruch, der alte Stand bleibt: ${meldung}`);
  await supabase('laeufe', { erfolgreich: false, meldung }).catch(() => {});
  process.exitCode = 1;
}
