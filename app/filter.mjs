// Filtern, Sortieren und Vorschlagen. Reine Funktionen ohne Bezug zur Oberfläche.

export const FSK_SICHTBAR = [0, 6, 12, 16];

export const leererFilter = () => ({
  suche: '',
  genres: new Set(),
  genreModus: 'eines', // oder 'alle'
  fsk: new Set(FSK_SICHTBAR),
  bewertung: 'mit', // 'ohne' | 'beides'
  anbieter: 'beide', // 'netflix' | 'disney'
  dauerVon: null,
  dauerBis: null,
  jahrVon: null,
  jahrBis: null,
  status: 'alle', // 'ungesehen' | 'gesehen' | 'merkliste' | 'uninteressant'
});

/** Der Eintrag von Hand hat immer Vorrang vor der Quelle. */
export const fskVon = (film, fskHand) => fskHand.get(film.tmdb_id) ?? film.fsk_quelle ?? null;

/** Kleinbuchstaben ohne Akzente, damit «Amelie» auch «Amélie» findet. */
export const einfach = (text) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('ß', 'ss');

export const suchtext = (film) =>
  einfach([film.titel, film.originaltitel, ...film.darsteller, ...film.regie].join(' '));

const imBereich = (wert, von, bis) => {
  if (von == null && bis == null) return true;
  if (wert == null) return false;
  return (von == null || wert >= von) && (bis == null || wert <= bis);
};

export function passt(film, f, { marken, fskHand }) {
  if (!f.fsk.has(fskVon(film, fskHand))) return false;
  if (f.bewertung !== 'beides' && (film.imdb_note != null) !== (f.bewertung === 'mit')) return false;
  if (f.anbieter !== 'beide' && !film[f.anbieter]) return false;
  if (f.genres.size) {
    const gewaehlt = [...f.genres];
    const hat = (g) => film.genres.includes(g);
    if (!(f.genreModus === 'alle' ? gewaehlt.every(hat) : gewaehlt.some(hat))) return false;
  }
  if (!imBereich(film.dauer, f.dauerVon, f.dauerBis)) return false;
  if (!imBereich(film.jahr, f.jahrVon, f.jahrBis)) return false;
  const marke = marken.get(film.tmdb_id);
  // Aus der Auswahl gefallene Filme bleiben nur, wenn sie gesehen oder gemerkt sind.
  if (film.aktiv === false && !marke?.gesehen && !marke?.merkliste) return false;
  // «Nicht interessiert» erscheint nur unter dem eigenen Filter.
  if (Boolean(marke?.uninteressant) !== (f.status === 'uninteressant')) return false;
  if (f.status === 'gesehen' && !marke?.gesehen) return false;
  if (f.status === 'ungesehen' && marke?.gesehen) return false;
  if (f.status === 'merkliste' && !marke?.merkliste) return false;
  return sucheTrifft(film, f.suche);
}

export function sucheTrifft(film, suche) {
  const worte = einfach(suche).split(/\s+/).filter(Boolean);
  if (!worte.length) return true;
  const text = film.suchtext ?? suchtext(film);
  return worte.every((w) => text.includes(w));
}

const abc = new Intl.Collator('de-CH', { numeric: true });
const nachTitel = (a, b) => abc.compare(a.titel ?? '', b.titel ?? '');
const SORTIERUNGEN = {
  // Filme ohne Bewertung stehen am Schluss.
  bewertung: (a, b) =>
    (b.imdb_note ?? 0) - (a.imdb_note ?? 0) || (b.imdb_stimmen ?? 0) - (a.imdb_stimmen ?? 0) || nachTitel(a, b),
  neuste: (a, b) => (b.jahr ?? 0) - (a.jahr ?? 0) || nachTitel(a, b),
  aelteste: (a, b) => (a.jahr ?? 9999) - (b.jahr ?? 9999) || nachTitel(a, b),
  kuerzeste: (a, b) => (a.dauer ?? 9999) - (b.dauer ?? 9999) || nachTitel(a, b),
  laengste: (a, b) => (b.dauer ?? 0) - (a.dauer ?? 0) || nachTitel(a, b),
  titel: nachTitel,
};
export const sortiert = (filme, art) => [...filme].sort(SORTIERUNGEN[art] ?? SORTIERUNGEN.bewertung);

export const verfuegbar = (film) => Boolean(film.netflix || film.disney);

export const vorschlagbar = (film, marke) => verfuegbar(film) && !marke?.gesehen && !marke?.uninteressant;

/** Was sich ändert, wenn eine Markierung umgeschaltet wird. Merken und «nicht interessiert» schliessen sich aus. */
export function umschalten(marke, feld) {
  const neu = { [feld]: !marke?.[feld] };
  if (neu.uninteressant && marke?.merkliste) neu.merkliste = false;
  if (neu.merkliste && marke?.uninteressant) neu.uninteressant = false;
  return neu;
}

/**
 * Zufälliger, noch nicht gesehener Film aus der Auswahl. `gezeigt` merkt sich die
 * bisherigen Vorschläge, damit jeder Druck einen anderen Film bringt.
 */
export function vorschlag(filme, marken, gezeigt, zufall = Math.random) {
  const ungesehen = filme.filter((f) => vorschlagbar(f, marken.get(f.tmdb_id)));
  if (!ungesehen.length) return null;
  let offen = ungesehen.filter((f) => !gezeigt.has(f.tmdb_id));
  if (!offen.length) {
    const letzter = [...gezeigt].at(-1);
    gezeigt.clear();
    offen = ungesehen.length > 1 ? ungesehen.filter((f) => f.tmdb_id !== letzter) : ungesehen;
  }
  const film = offen[Math.floor(zufall() * offen.length)];
  gezeigt.add(film.tmdb_id);
  return film;
}

export function dauerText(minuten) {
  if (!minuten) return null;
  const std = Math.floor(minuten / 60);
  const min = minuten % 60;
  return [std && `${std} Std.`, min && `${min} Min.`].filter(Boolean).join(' ');
}

/** Ist der Film im Monat von `heute` dazugekommen? */
export const istNeu = (film, heute = new Date()) => {
  const monat = `${heute.getFullYear()}-${String(heute.getMonth() + 1).padStart(2, '0')}`;
  return film.aktiv !== false && Boolean(film.neu_seit?.startsWith(monat));
};
