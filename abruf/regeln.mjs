// Auswahlregeln für die Filme. Reine Funktionen, damit sie prüfbar sind.

export const MIN_NOTE = 7.0;
export const MIN_STIMMEN = 100;
export const MIN_DAUER = 40;
// IMDb-Typen, die als Film gelten. TV-Specials (z. B. Stand-up) und Kurzfilme fehlen bewusst.
const FILMTYPEN = new Set(['movie', 'tvMovie', 'video']);

/** Höchste deutsche Freigabe oder null. Andere Länder und Werte werden nie umgerechnet. */
export function fskAus(releaseDates) {
  const de = (releaseDates?.results ?? []).filter((r) => r.iso_3166_1 === 'DE');
  const werte = de
    .flatMap((r) => r.release_dates ?? [])
    .map((e) => /^(?:FSK\s*)?(0|6|12|16|18)$/i.exec((e.certification ?? '').trim()))
    .filter(Boolean)
    .map((m) => Number(m[1]));
  return werte.length ? Math.max(...werte) : null;
}

/** Findet die Kennnummer eines Anbieters anhand des genauen Namens. */
export function anbieterId(liste, namen) {
  const treffer = liste.filter((a) => namen.includes(a.provider_name));
  if (treffer.length !== 1) throw new Error('Anbieter in der TMDB-Liste nicht eindeutig gefunden');
  return treffer[0].provider_id;
}

/** Grund, weshalb ein Film wegfällt, oder null, wenn er passt. Die FSK wird hier nicht beurteilt. */
export function ausschlussgrund({ imdb_id, typ, dauer, note, stimmen }) {
  // Filme ganz ohne Bewertung bleiben drin und sind in der App über einen Filter sichtbar.
  if (note != null && (note < MIN_NOTE || stimmen < MIN_STIMMEN)) return 'bewertung_zu_tief';
  // Ohne IMDb-Kennung ist der Typ nicht bekannt. Dann gilt der Eintrag bei TMDB als Film.
  if (imdb_id && !typ) return 'ohne_imdb_typ';
  if (typ && !FILMTYPEN.has(typ)) return 'kein_film';
  if (!dauer) return 'ohne_dauer';
  if (dauer < MIN_DAUER) return 'kurzfilm';
  return null;
}

/**
 * Stand-up-Programme, die IMDb als Film oder gar nicht führt. Bewusst eng gefasst, damit
 * Spielfilme über Komiker drin bleiben: nur Komödie und höchstens drei Mitwirkende, dazu
 * das Stichwort, ein Titel mit dem Namen des Komikers am Anfang oder ein Soloauftritt.
 */
export function istStandup(d) {
  const genres = (d.genres ?? []).map((g) => g.name);
  const besetzung = d.credits?.cast ?? [];
  if (besetzung.length > 3 || !genres.every((g) => g === 'Komödie' || g === 'TV-Film')) return false;
  const titel = [d.title, d.original_title].map((t) => (t ?? '').toLowerCase());
  return (
    (d.keywords?.keywords ?? []).some((k) => /^stand-?up comedy$/i.test(k.name)) ||
    besetzung.some((p) => p.name && titel.some((t) => t.startsWith(p.name.toLowerCase()))) ||
    (genres.includes('Komödie') && besetzung.length === 1)
  );
}

/** Enthält der Name andere als lateinische Buchstaben? */
export const fremdeSchrift = (name) => /\p{L}/u.test(name.replace(/\p{Script=Latin}/gu, ''));

/** Ersetzt Titel und Namen in fremder Schrift durch die lateinische Form aus den englischen Angaben. */
export function mitLateinischenNamen(d, englisch) {
  const namen = new Map([...(englisch?.credits?.cast ?? []), ...(englisch?.credits?.crew ?? [])].map((p) => [p.id, p.name]));
  const ersetze = (l) =>
    (l ?? []).map((p) => {
      const neu = namen.get(p.id);
      return fremdeSchrift(p.name) && neu && !fremdeSchrift(neu) ? { ...p, name: neu } : p;
    });
  const titel = englisch?.title;
  const title = d.title && fremdeSchrift(d.title) && titel && !fremdeSchrift(titel) ? titel : d.title;
  return { ...d, title, credits: { cast: ersetze(d.credits?.cast), crew: ersetze(d.credits?.crew) } };
}

/** Kürzel der Produktionsländer, das Ursprungsland zuerst. */
export function laenderVon(d) {
  const laender = (d.production_countries ?? []).map((l) => l.iso_3166_1);
  const haupt = (d.origin_country ?? []).filter((l) => laender.includes(l));
  return [...new Set([...haupt, ...laender])];
}

/** Indische Filme sind nicht erwünscht. Koproduktionen zählen zum Land, das an erster Stelle steht. */
export const istIndisch = (d) => laenderVon(d)[0] === 'IN';

/** Baut aus den TMDB- und IMDb-Angaben eine Zeile für die Datenbank. */
export function zeile(d, imdb, anbieter) {
  const leer = (t) => (t && t.trim() ? t.trim() : null);
  const eindeutig = (l) => [...new Set(l)];
  return {
    tmdb_id: d.id,
    imdb_id: d.imdb_id || null,
    titel: leer(d.title),
    originaltitel: leer(d.original_title),
    jahr: d.release_date ? Number(d.release_date.slice(0, 4)) : imdb.jahr ?? null,
    dauer: d.runtime || imdb.dauer || null,
    genres: (d.genres ?? []).map((g) => g.name),
    laender: laenderVon(d),
    fsk_quelle: fskAus(d.release_dates),
    imdb_note: imdb.note ?? null,
    imdb_stimmen: imdb.stimmen ?? null,
    darsteller: eindeutig(
      [...(d.credits?.cast ?? [])].sort((a, b) => a.order - b.order).map((p) => p.name),
    ).slice(0, 5),
    regie: eindeutig((d.credits?.crew ?? []).filter((p) => p.job === 'Director').map((p) => p.name)),
    plakat: d.poster_path ?? null,
    inhalt_tmdb: leer(d.overview),
    netflix: anbieter.has('netflix'),
    disney: anbieter.has('disney'),
  };
}
