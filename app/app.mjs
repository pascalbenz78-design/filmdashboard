import {
  abmelden, angemeldet, anmelden, AnmeldungAbgelehnt, eigeneEintraege, fskSpeichern, laden, markeSpeichern, NichtAngemeldet,
} from './daten.mjs';
import {
  dauerText, FSK_SICHTBAR, fskVon, istNeu, leererFilter, passt, sortiert, suchtext, sucheTrifft, umschalten, verfuegbar, vorschlag, vorschlagbar,
} from './filter.mjs';

const $ = (s) => document.querySelector(s);
const UNBEKANNT = 'nicht bekannt';
const PAKET = 48; // So viele Filme werden auf einmal gezeichnet.
const ganz = new Intl.NumberFormat('de-CH');
const komma = (n) => n.toFixed(1).replace('.', ',');
const handy = matchMedia('(max-width: 859px)');

let daten; // { filme, marken, fskHand, texte, stand }
let filter = leererFilter();
let ansicht = 'filme';
let liste = [];
let gezeichnet = 0;
const gezeigt = new Set();

/** Baut ein Element. Texte werden immer als Text eingesetzt, nie als HTML. */
function el(art, eigenschaften = {}, ...kinder) {
  const e = document.createElement(art);
  for (const [k, v] of Object.entries(eigenschaften)) {
    if (v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kinder.flat(2).filter((x) => x != null && x !== false));
  return e;
}

// ---------- Bausteine ----------

const titelVon = (f) => f.titel ?? f.originaltitel ?? UNBEKANNT;
const anbieterVon = (f) => [f.netflix && 'Netflix', f.disney && 'Disney+'].filter(Boolean);
const anbieterText = (f) => anbieterVon(f).join(', ') || 'nicht mehr verfügbar';
const landName = new Intl.DisplayNames(['de-CH'], { type: 'region', fallback: 'code' });
const landNamen = (f) => (f.laender ?? []).map((l) => landName.of(l)).join(', ');
/** Kurzform für die Übersicht, zum Beispiel «US, GB +2». */
const landKurz = (f) => {
  const l = f.laender ?? [];
  return l.length > 2 ? `${l.slice(0, 2).join(', ')} +${l.length - 2}` : l.join(', ');
};
const landZeichen = (f) =>
  f.laender?.length > 0 && [' · ', el('span', { title: landNamen(f), 'aria-label': landNamen(f), role: 'img' }, landKurz(f))];
const fskZeichen = (fsk) =>
  el('span', { class: `fsk fsk-${fsk ?? 'offen'}`, 'aria-label': `FSK ${fsk ?? UNBEKANNT}` }, String(fsk ?? '?'));

function plakat(f, groesse) {
  if (!f.plakat) return el('span', { class: 'plakat leer' }, titelVon(f));
  return el('img', {
    class: 'plakat', src: `https://image.tmdb.org/t/p/${groesse}${f.plakat}`, alt: '',
    loading: 'lazy', decoding: 'async', width: '342', height: '513',
    onerror: (e) => e.target.replaceWith(el('span', { class: 'plakat leer' }, titelVon(f))),
  });
}

// Die drei Markierungen mit Beschriftung und Zeichen (Pfade auf einem Raster von 24 × 24).
const MARKEN = [
  { feld: 'merkliste', text: 'Merken', pfad: 'M6 3h12v18l-6-4.5L6 21z' },
  { feld: 'gesehen', text: 'Gesehen', pfad: 'M4 12.5l5.5 5.5L20 6.5' },
  { feld: 'uninteressant', text: 'Nicht interessiert', pfad: 'M6 6l12 12M18 6L6 18' },
];

function symbol(pfad) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', pfad);
  svg.append(p);
  return svg;
}

const schnellwahl = (f) =>
  el('div', { class: 'schnell', role: 'group', 'aria-label': `Markieren: ${titelVon(f)}` },
    MARKEN.map(({ feld, text, pfad }) =>
      el('button', {
        type: 'button', title: text, 'aria-label': text, 'data-feld': feld,
        'aria-pressed': String(Boolean(daten.marken.get(f.tmdb_id)?.[feld])),
        onclick: () => schnellSetzen(f, feld),
      }, symbol(pfad))));

function karte(f) {
  return el('li', { 'data-film': String(f.tmdb_id) },
    el('div', { class: 'karte' },
      el('div', { class: 'bild' }, plakat(f, 'w342'), fskZeichen(fskVon(f, daten.fskHand)), schnellwahl(f)),
      // Der Titelknopf deckt per CSS die ganze Karte ab, die drei Knöpfe liegen darüber.
      el('button', { type: 'button', class: 'oeffnen', 'data-id': String(f.tmdb_id) }, el('span', { class: 'titel' }, titelVon(f))),
      el('span', { class: 'angaben' }, `${f.jahr ?? 'Jahr ' + UNBEKANNT} · ${dauerText(f.dauer) ?? 'Dauer ' + UNBEKANNT}`),
      el('span', { class: 'angaben' }, el('b', {}, f.imdb_note == null ? 'Ohne Bewertung' : `IMDb ${komma(f.imdb_note)}`), ` · ${anbieterText(f)}`, landZeichen(f))));
}

function fskZeile(f) {
  const hand = daten.fskHand.get(f.tmdb_id);
  return el('li', { class: 'fskzeile' },
    el('button', { type: 'button', class: 'mini', 'data-id': String(f.tmdb_id), 'aria-label': `${titelVon(f)}: Angaben öffnen` }, plakat(f, 'w154')),
    el('div', {},
      el('strong', { class: 'titel' }, titelVon(f)),
      el('p', { class: 'angaben' }, `${f.jahr ?? 'Jahr ' + UNBEKANNT} · ${anbieterVon(f).join(', ')}`, landZeichen(f)),
      el('p', { class: 'angaben' },
        f.imdb_note == null ? 'Ohne IMDb-Bewertung' : [el('b', {}, `IMDb ${komma(f.imdb_note)}`), ` · ${ganz.format(f.imdb_stimmen)} Stimmen`]),
      fskKnoepfe(f, hand)));
}

const fskKnoepfe = (f, hand) =>
  el('div', { class: 'fskwahl', role: 'group', 'aria-label': `FSK für ${titelVon(f)}` },
    [0, 6, 12, 16, 18].map((w) =>
      el('button', {
        type: 'button', class: `fsk fsk-${w}`, 'aria-pressed': String(hand === w), 'aria-label': `FSK ${w}`,
        onclick: () => fskSetzen(f, hand === w ? null : w),
      }, String(w))));

// ---------- Liste ----------

const aktivAnzahl = () => {
  const f = filter;
  return [
    f.status !== 'alle', f.bewertung !== 'mit', f.anbieter !== 'beide', f.fsk.size !== FSK_SICHTBAR.length, f.genres.size > 0,
    f.dauerVon != null || f.dauerBis != null, f.jahrVon != null || f.jahrBis != null,
  ].filter(Boolean).length;
};

const filmeDerAnsicht = () =>
  daten.filme.filter((f) => (ansicht !== 'neu' || istNeu(f)) && passt(f, filter, daten));

function trefferZeigen() {
  const text = `${ganz.format(liste.length)} ${liste.length === 1 ? 'Film' : 'Filme'}`;
  $('#treffer').textContent = ansicht === 'neu' ? `${text} neu in diesem Monat` : text;
  $('#filter-fertig').textContent = `${text} anzeigen`;
}

function zeichnen() {
  const fsk = ansicht === 'fsk';
  const inhalt = $('#inhalt');
  inhalt.replaceChildren();
  gezeichnet = 0;
  document.body.dataset.ansicht = ansicht;
  for (const k of document.querySelectorAll('[data-ansicht]')) {
    if (k !== document.body) k.setAttribute('aria-current', String(k.dataset.ansicht === ansicht));
  }
  const n = aktivAnzahl();
  $('#filterzahl').hidden = !n;
  $('#filterzahl').textContent = n;

  if (fsk) {
    const mitSuche = daten.filme.filter((f) => f.aktiv !== false && sucheTrifft(f, filter.suche));
    const vonHand = sortiert(mitSuche.filter((f) => daten.fskHand.has(f.tmdb_id)), 'titel');
    liste = sortiert(mitSuche.filter((f) => fskVon(f, daten.fskHand) == null), 'bewertung');
    $('#treffer').textContent = `${ganz.format(liste.length)} ${liste.length === 1 ? 'Film' : 'Filme'} ohne FSK`;
    inhalt.append(el('p', { class: 'hinweis' },
      'Für diese Filme fehlt die deutsche Freigabe. Tippe auf den richtigen Wert. Mit 0, 6, 12 oder 16 erscheint der Film in der Übersicht, mit 18 bleibt er ausgeblendet.'));
    if (vonHand.length) {
      inhalt.append(el('details', { class: 'vonhand' },
        el('summary', {}, `Von Hand eingetragen (${vonHand.length})`),
        el('p', { class: 'hinweis' }, 'Ein zweiter Tipp auf den markierten Wert entfernt den Eintrag.'),
        el('ul', { class: 'fskliste' }, vonHand.map(fskZeile))));
    }
  } else {
    liste = sortiert(filmeDerAnsicht(), $('#sortierung').value);
    trefferZeigen();
  }

  if (!liste.length) {
    const neuLeer = ansicht === 'neu' && !daten.filme.some((f) => istNeu(f));
    inhalt.append(el('div', { class: 'leermeldung' },
      el('p', {}, fsk ? 'Hier ist nichts offen.' : neuLeer ? 'Diesen Monat ist noch nichts dazugekommen.' : 'Kein Film passt zu dieser Auswahl.'),
      !fsk && !neuLeer && el('button', { type: 'button', class: 'hauptknopf', onclick: zuruecksetzen }, 'Filter zurücksetzen')));
    return;
  }
  inhalt.append(el('ul', { id: 'liste', class: fsk ? 'fskliste' : 'raster' }));
  mehrZeichnen();
}

function mehrZeichnen() {
  if (!liste.length || gezeichnet >= liste.length) return;
  const paket = liste.slice(gezeichnet, gezeichnet + PAKET);
  $('#liste').append(...paket.map(ansicht === 'fsk' ? fskZeile : karte));
  gezeichnet += paket.length;
  // Ist das Ende noch sichtbar, meldet sich der Beobachter erst nach erneutem Anmelden wieder.
  beobachter.unobserve($('#ende'));
  beobachter.observe($('#ende'));
}
const beobachter = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && mehrZeichnen(), { rootMargin: '800px' });

// ---------- Ebenen: Die Zurück-Taste des Handys schliesst sie ----------

let offeneEbene = null;
function ebeneAuf(name) {
  if (offeneEbene === name) return;
  if (offeneEbene) history.replaceState({ ebene: name }, '');
  else history.pushState({ ebene: name }, '');
  offeneEbene = name;
}
const ebeneZu = () => offeneEbene && history.back();
addEventListener('popstate', () => {
  offeneEbene = null;
  if ($('#detail').open) $('#detail').close();
  filterZeigen(false);
});

function filterZeigen(auf) {
  document.body.classList.toggle('filter-offen', auf);
  $('#filter-auf').setAttribute('aria-expanded', String(auf));
  $('.kopf').inert = auf;
  $('main').inert = auf;
  if (auf) $('#filter').scrollTop = 0;
}

// ---------- Einzelansicht ----------

function detailZeigen(f, alsVorschlag = false) {
  const marke = daten.marken.get(f.tmdb_id) ?? {};
  const fsk = fskVon(f, daten.fskHand);
  const eigen = daten.texte.get(f.tmdb_id);
  const reihe = (name, wert) => [el('dt', {}, name), el('dd', {}, wert || UNBEKANNT)];
  const schalter = ({ feld, text }) =>
    el('button', { type: 'button', class: 'schalter', 'data-feld': feld, 'aria-pressed': String(Boolean(marke[feld])), onclick: () => markeSetzen(f, feld, alsVorschlag) }, text);

  const d = $('#detail');
  d.replaceChildren(
    el('div', { class: 'detail-inhalt' },
      el('div', { class: 'detail-kopf' },
        plakat(f, 'w342'),
        el('div', {},
          alsVorschlag && el('p', { class: 'vorschlagzeile' }, 'Vorschlag für heute'),
          el('h2', { id: 'detail-titel' }, titelVon(f)),
          f.originaltitel && f.originaltitel !== f.titel && el('p', { class: 'original' }, f.originaltitel),
          el('p', { class: 'angaben' }, `${f.jahr ?? 'Jahr ' + UNBEKANNT} · ${dauerText(f.dauer) ?? 'Dauer ' + UNBEKANNT}`),
          f.imdb_note == null
            ? el('p', { class: 'note' }, `IMDb-Bewertung ${UNBEKANNT}`)
            : el('p', { class: 'note' }, el('b', {}, komma(f.imdb_note)), ` IMDb, ${ganz.format(f.imdb_stimmen)} Stimmen`),
          el('p', { class: 'marken' }, fskZeichen(fsk), (verfuegbar(f) ? anbieterVon(f) : ['Nicht mehr verfügbar']).map((a) => el('span', { class: 'anbieter' }, a))))),
      el('div', { class: 'schalterreihe' }, MARKEN.map(schalter)),
      el('section', {},
        el('h3', {}, 'Zusammenfassung'),
        el('p', {}, eigen?.text ?? f.inhalt_tmdb ?? UNBEKANNT),
        !eigen && el('p', { class: 'hinweis' }, f.inhalt_tmdb ? 'Kurzbeschrieb von TMDB. Zusammenfassung folgt.' : 'Zusammenfassung folgt.'),
        eigen?.pruefen && el('p', { class: 'hinweis' }, 'Dieser Text ist noch zu prüfen.'),
        eigen?.hinweis_kinder && el('h3', {}, 'Für Kinder'),
        eigen?.hinweis_kinder && el('p', {}, eigen.hinweis_kinder)),
      el('dl', {},
        reihe('Genres', f.genres.join(', ')),
        reihe('Land', landNamen(f)),
        reihe('Regie', f.regie.join(', ')),
        reihe('Mit', f.darsteller.join(', ')),
        reihe('FSK', fsk == null ? null : daten.fskHand.has(f.tmdb_id) ? `${fsk} (von Hand eingetragen)` : String(fsk))),
      f.imdb_id && el('p', {}, el('a', { href: `https://www.imdb.com/title/${encodeURIComponent(f.imdb_id)}/`, target: '_blank', rel: 'noopener' }, 'Auf IMDb ansehen'))),
    el('div', { class: 'detail-fuss' },
      el('button', { type: 'button', class: 'nebenknopf', onclick: ebeneZu }, 'Schliessen'),
      alsVorschlag && el('button', { type: 'button', class: 'hauptknopf', onclick: vorschlagen }, 'Anderer Film')),
    // Eine gerade sichtbare Meldung bleibt beim Neuzeichnen stehen.
    ...(d.contains(meldung) ? [meldung] : []));
  if (!d.open) d.showModal();
  ebeneAuf('detail');
}

function vorschlagen() {
  if (!daten) return;
  const auswahl = ansicht === 'fsk' ? daten.filme.filter((f) => passt(f, filter, daten)) : filmeDerAnsicht();
  const offen = auswahl.filter((f) => vorschlagbar(f, daten.marken.get(f.tmdb_id))).length;
  const f = vorschlag(auswahl, daten.marken, gezeigt);
  if (!f) return melden('In dieser Auswahl gibt es keinen Film zum Vorschlagen. Gesehene und uninteressante lasse ich weg.');
  const schonOffen = $('#detail').open;
  detailZeigen(f, true);
  $('.detail-inhalt').scrollTop = 0;
  if (schonOffen && offen === 1) melden('Das ist der einzige passende Film.');
}

// ---------- Änderungen ----------

let aenderungen = 0;
async function speichern(karteName, id, neu, aufgabe) {
  aenderungen++;
  const alt = daten[karteName].get(id);
  const setze = (w) => (w == null ? daten[karteName].delete(id) : daten[karteName].set(id, w));
  setze(neu);
  try {
    await aufgabe();
    return true;
  } catch (fehler) {
    setze(alt);
    if (fehler instanceof NichtAngemeldet) return anmeldungZeigen(ABGELAUFEN);
    melden('Das liess sich nicht speichern. Prüfe die Verbindung und versuch es nochmals.');
    return false;
  }
}

/** Speichert geänderte Felder einer Markierung, die übrigen bleiben, wie sie sind. */
const markeAendern = (f, felder) =>
  speichern('marken', f.tmdb_id, { ...daten.marken.get(f.tmdb_id), ...felder }, () => markeSpeichern(f.tmdb_id, felder));

const GEMELDET = {
  merkliste: ['auf der Merkliste', 'nicht mehr auf der Merkliste'],
  gesehen: ['gesehen', 'nicht mehr als gesehen markiert'],
  uninteressant: ['nicht interessiert, ausgeblendet', 'wieder eingeblendet'],
};

/** Markiert direkt auf dem Plakat. Passt der Film nicht mehr zur Auswahl, verschwindet nur seine Karte. */
async function schnellSetzen(f, feld) {
  const alt = daten.marken.get(f.tmdb_id);
  const felder = umschalten(alt, feld);
  const zurueck = Object.fromEntries(Object.keys(felder).map((k) => [k, Boolean(alt?.[k])]));
  const fertig = markeAendern(f, felder); // Die Anzeige wechselt sofort, gespeichert wird im Hintergrund.
  karteNachfuehren(f, feld);
  const weg = !passt(f, filter, daten);
  const ok = await fertig;
  if (!angemeldet()) return;
  if (!ok) return neuZeichnenAnOrt();
  if (weg) {
    melden(`«${titelVon(f)}»: ${GEMELDET[feld][felder[feld] ? 0 : 1]}.`, async () => {
      await markeAendern(f, zurueck);
      if (angemeldet()) neuZeichnenAnOrt();
    });
  }
}

function karteNachfuehren(f, feld) {
  const li = document.querySelector(`#liste > [data-film="${f.tmdb_id}"]`);
  if (!li) return;
  if (passt(f, filter, daten)) {
    const marke = daten.marken.get(f.tmdb_id);
    for (const k of li.querySelectorAll('.schnell button')) k.setAttribute('aria-pressed', String(Boolean(marke?.[k.dataset.feld])));
    return;
  }
  const nachbar = li.nextElementSibling ?? li.previousElementSibling;
  li.remove();
  liste = liste.filter((x) => x !== f);
  gezeichnet--;
  if (!liste.length) return zeichnen();
  trefferZeigen();
  nachbar?.querySelector(`[data-feld="${feld}"]`)?.focus({ preventScroll: true });
}

async function markeSetzen(f, feld, alsVorschlag) {
  await markeAendern(f, umschalten(daten.marken.get(f.tmdb_id), feld));
  if (!angemeldet()) return;
  neuZeichnenAnOrt();
  detailZeigen(f, alsVorschlag);
  $(`.schalter[data-feld="${feld}"]`).focus();
}

async function fskSetzen(f, wert) {
  const vorher = daten.fskHand.get(f.tmdb_id) ?? null;
  const ok = await speichern('fskHand', f.tmdb_id, wert, () => fskSpeichern(f.tmdb_id, wert));
  if (!angemeldet()) return;
  neuZeichnenAnOrt();
  if (ok) {
    melden(wert == null ? `«${titelVon(f)}»: Eintrag entfernt.` : `«${titelVon(f)}»: FSK ${wert} eingetragen.`, () => fskSetzen(f, vorher));
  }
}

/** Zeichnet die Liste neu, ohne die Leseposition zu verlieren. */
function neuZeichnenAnOrt() {
  const hoehe = scrollY;
  const bisher = gezeichnet;
  const aufgeklappt = $('.vonhand')?.open;
  zeichnen();
  while (gezeichnet < Math.min(bisher, liste.length)) mehrZeichnen();
  if (aufgeklappt && $('.vonhand')) $('.vonhand').open = true;
  scrollTo(0, hoehe);
}

const meldung = $('#meldung');
let meldungszeit;
function melden(text, rueckgaengig) {
  const m = meldung;
  m.replaceChildren(el('span', {}, text),
    ...(rueckgaengig ? [el('button', { type: 'button', onclick: () => { m.hidden = true; rueckgaengig(); } }, 'Rückgängig')] : []));
  // In der Einzelansicht muss die Meldung innerhalb des Dialogs liegen, sonst wäre sie verdeckt.
  ($('#detail').open ? $('#detail') : document.body).append(m);
  m.hidden = false;
  clearTimeout(meldungszeit);
  meldungszeit = setTimeout(() => { m.hidden = true; }, 6000);
}

// ---------- Bedienung ----------

const zahl = (w) => (w === '' || w == null || !Number.isFinite(Number(w)) ? null : Number(w));

function filterLesen() {
  const form = new FormData($('#filterform'));
  filter = {
    suche: $('#suche').value,
    genres: new Set(form.getAll('genre')),
    genreModus: form.get('genreModus'),
    fsk: new Set(form.getAll('fsk').map(Number)),
    bewertung: form.get('bewertung'),
    anbieter: form.get('anbieter'),
    status: form.get('status'),
    dauerVon: zahl(form.get('dauerVon')), dauerBis: zahl(form.get('dauerBis')),
    jahrVon: zahl(form.get('jahrVon')), jahrBis: zahl(form.get('jahrBis')),
  };
  gezeigt.clear();
  zeichnen();
}

function zuruecksetzen() {
  $('#filterform').reset();
  $('#suche').value = '';
  filterLesen();
}

function bedienungEinrichten() {
  const genres = [...new Set(daten.filme.flatMap((f) => f.genres))].sort((a, b) => a.localeCompare(b, 'de-CH'));
  $('#genres').append(...genres.map((g) => el('label', {}, el('input', { type: 'checkbox', name: 'genre', value: g }), el('span', {}, g))));
  $('#filterform').addEventListener('input', filterLesen);
  $('#filterform').addEventListener('submit', (e) => e.preventDefault());
  $('#suche').addEventListener('input', filterLesen);
  $('#suche').addEventListener('keydown', (e) => e.key === 'Enter' && e.target.blur());
  $('#sortierung').addEventListener('change', zeichnen);
  $('#zuruecksetzen').addEventListener('click', zuruecksetzen);
  $('#vorschlag').addEventListener('click', () => { vorschlagen(); if ($('#detail').open) filterZeigen(false); });
  $('#filter-auf').addEventListener('click', () => {
    if (offeneEbene === 'filter') return ebeneZu();
    if (ansicht === 'fsk') { ansicht = 'filme'; zeichnen(); }
    filterZeigen(true);
    ebeneAuf('filter');
  });
  $('#filter-fertig').addEventListener('click', () => { ebeneZu(); scrollTo(0, 0); });
  for (const k of document.querySelectorAll('.leiste [data-ansicht]')) {
    k.addEventListener('click', () => {
      ebeneZu();
      ansicht = k.dataset.ansicht;
      gezeigt.clear();
      zeichnen();
      scrollTo(0, 0);
    });
  }
  $('#inhalt').addEventListener('click', (e) => {
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (id) detailZeigen(daten.filme.find((f) => f.tmdb_id === Number(id)));
  });
  $('#detail').addEventListener('cancel', (e) => { e.preventDefault(); ebeneZu(); });
  $('#detail').addEventListener('click', (e) => e.target === e.currentTarget && ebeneZu());
  addEventListener('keydown', (e) => e.key === 'Escape' && offeneEbene === 'filter' && ebeneZu());
  document.addEventListener('visibilitychange', abgleichen);
  handy.addEventListener('change', () => offeneEbene === 'filter' && ebeneZu());
}

/** Holt beim Zurückkehren in die App, was auf anderen Geräten geändert wurde. */
let abgeglichen = Date.now();
async function abgleichen() {
  if (document.hidden || !angemeldet() || Date.now() - abgeglichen < 15_000) return;
  abgeglichen = Date.now();
  // Seit dem letzten vollständigen Laden ist mehr als ein Tag vergangen: alles neu holen.
  if (abgeglichen - geladen > 86_400_000 && !offeneEbene) return location.reload();
  const vorher = aenderungen;
  try {
    const neu = await eigeneEintraege();
    // Wurde unterdessen hier etwas geändert, gilt das und der Abgleich wartet bis zum nächsten Mal.
    if (vorher !== aenderungen) return;
    Object.assign(daten, neu);
    neuZeichnenAnOrt();
  } catch {
    // Ohne Verbindung bleibt der bisherige Stand sichtbar.
  }
}

// ---------- Start und Anmeldung ----------

const ABGELAUFEN = 'Die Anmeldung ist abgelaufen. Melde dich bitte nochmals an.';
let geladen = 0;

function appZeigen(ja) {
  for (const e of document.querySelectorAll('[data-app]')) e.hidden = !ja;
  $('#anmeldung').hidden = ja;
}

function anmeldungZeigen(grund) {
  if ($('#detail').open) $('#detail').close();
  filterZeigen(false);
  appZeigen(false);
  fehlerZeigen(grund);
}

function fehlerZeigen(text) {
  $('#anmeldefehler').hidden = !text;
  $('#anmeldefehler').textContent = text ?? '';
}

$('#anmeldung').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const knopf = form.querySelector('button');
  knopf.disabled = true;
  fehlerZeigen();
  try {
    await anmelden(form.elements.email.value.trim(), form.elements.passwort.value);
    form.reset();
    // Nach einer abgelaufenen Anmeldung ist die Bedienung schon eingerichtet.
    if (daten) location.reload();
    else await start();
  } catch (fehler) {
    fehlerZeigen(fehler instanceof AnmeldungAbgelehnt ? fehler.message : 'Die Anmeldung ist gerade nicht erreichbar. Prüfe die Internetverbindung und versuch es nochmals.');
  } finally {
    knopf.disabled = false;
  }
});

$('#abmelden').addEventListener('click', async () => {
  await abmelden();
  location.reload();
});

function stoerungZeigen(...inhalt) {
  $('#treffer').textContent = '';
  $('.leiste').hidden = true;
  $('#inhalt').replaceChildren(el('div', { class: 'leermeldung' }, ...inhalt,
    el('button', { type: 'button', class: 'hauptknopf', onclick: start }, 'Nochmals versuchen')));
}

async function start() {
  if (!angemeldet()) return anmeldungZeigen();
  appZeigen(true);
  $('#inhalt').replaceChildren();
  $('#treffer').textContent = 'Filme werden geladen …';
  let neu;
  try {
    neu = await laden();
  } catch (fehler) {
    if (fehler instanceof NichtAngemeldet) return anmeldungZeigen(ABGELAUFEN);
    return stoerungZeigen(
      el('p', {}, 'Die Filmdatenbank ist gerade nicht erreichbar. Prüfe zuerst die Internetverbindung.'),
      el('p', { class: 'hinweis' }, 'Geht es mit Internet trotzdem nicht, ist die Datenbank vermutlich pausiert. Melde dich dann auf supabase.com an, öffne das Projekt «filmdashboard» und klick auf «Resume project». Nach ein paar Minuten läuft die App wieder.'));
  }
  if (!neu.filme.length) {
    return stoerungZeigen(el('p', {}, 'Du bist angemeldet, aber dieses Konto ist noch nicht freigeschaltet.'));
  }
  daten = neu;
  geladen = abgeglichen = Date.now();
  for (const f of daten.filme) f.suchtext = suchtext(f);
  $('#stand').textContent = `Letzte Aktualisierung: ${daten.stand ? new Date(daten.stand).toLocaleDateString('de-CH', { day: 'numeric', month: 'long', year: 'numeric' }) : UNBEKANNT}`;
  if (history.state?.ebene) history.replaceState(null, '');
  bedienungEinrichten();
  filterLesen();
}
start();
