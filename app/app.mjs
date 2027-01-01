import {
  abmelden, angemeldet, anmelden, AnmeldungAbgelehnt, eigeneEintraege, fskSpeichern, laden, markeSpeichern, NichtAngemeldet,
} from './daten.mjs';
import {
  dauerText, FSK_SICHTBAR, fskVon, istNeu, leererFilter, passt, sortiert, suchtext, sucheTrifft, vorschlag,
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
  e.append(...kinder.flat().filter((x) => x != null && x !== false));
  return e;
}

// ---------- Bausteine ----------

const titelVon = (f) => f.titel ?? f.originaltitel ?? UNBEKANNT;
const anbieterVon = (f) => [f.netflix && 'Netflix', f.disney && 'Disney+'].filter(Boolean);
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

function karte(f) {
  const marke = daten.marken.get(f.tmdb_id);
  return el('li', {},
    el('button', { type: 'button', class: 'karte', 'data-id': String(f.tmdb_id) },
      el('span', { class: 'bild' }, plakat(f, 'w342'), fskZeichen(fskVon(f, daten.fskHand)),
        (marke?.gesehen || marke?.merkliste) &&
          el('span', { class: 'zeichen' }, [marke.gesehen && 'Gesehen', marke.merkliste && 'Gemerkt'].filter(Boolean).join(' · '))),
      el('strong', { class: 'titel' }, titelVon(f)),
      el('span', { class: 'angaben' }, `${f.jahr ?? 'Jahr ' + UNBEKANNT} · ${dauerText(f.dauer) ?? 'Dauer ' + UNBEKANNT}`),
      el('span', { class: 'angaben' }, el('b', {}, f.imdb_note == null ? 'Ohne Bewertung' : `IMDb ${komma(f.imdb_note)}`), ` · ${anbieterVon(f).join(', ')}`)));
}

function fskZeile(f) {
  const hand = daten.fskHand.get(f.tmdb_id);
  return el('li', { class: 'fskzeile' },
    el('button', { type: 'button', class: 'mini', 'data-id': String(f.tmdb_id), 'aria-label': `${titelVon(f)}: Angaben öffnen` }, plakat(f, 'w154')),
    el('div', {},
      el('strong', { class: 'titel' }, titelVon(f)),
      el('p', { class: 'angaben' }, `${f.jahr ?? 'Jahr ' + UNBEKANNT} · ${anbieterVon(f).join(', ')}`),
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
    const mitSuche = daten.filme.filter((f) => sucheTrifft(f, filter.suche));
    const vonHand = sortiert(mitSuche.filter((f) => daten.fskHand.has(f.tmdb_id)), 'titel');
    liste = sortiert(mitSuche.filter((f) => fskVon(f, daten.fskHand) == null), 'bewertung');
    $('#treffer').textContent = `${ganz.format(liste.length)} ${liste.length === 1 ? 'Film' : 'Filme'} ohne FSK`;
    inhalt.append(el('p', { class: 'hinweis' },
      'Für diese Filme fehlt die deutsche Freigabe. Tippe auf den richtigen Wert. Mit 0, 6 oder 12 erscheint der Film in der Übersicht, mit 16 oder 18 bleibt er ausgeblendet.'));
    if (vonHand.length) {
      inhalt.append(el('details', { class: 'vonhand' },
        el('summary', {}, `Von Hand eingetragen (${vonHand.length})`),
        el('p', { class: 'hinweis' }, 'Ein zweiter Tipp auf den markierten Wert entfernt den Eintrag.'),
        el('ul', { class: 'fskliste' }, vonHand.map(fskZeile))));
    }
  } else {
    liste = sortiert(filmeDerAnsicht(), $('#sortierung').value);
    const text = `${ganz.format(liste.length)} ${liste.length === 1 ? 'Film' : 'Filme'}`;
    $('#treffer').textContent = ansicht === 'neu' ? `${text} neu in diesem Monat` : text;
    $('#filter-fertig').textContent = `${text} anzeigen`;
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
  const schalter = (feld, text) =>
    el('button', { type: 'button', class: 'schalter', 'aria-pressed': String(Boolean(marke[feld])), onclick: () => markeSetzen(f, feld, alsVorschlag) }, text);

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
          el('p', { class: 'marken' }, fskZeichen(fsk), anbieterVon(f).map((a) => el('span', { class: 'anbieter' }, a))))),
      el('div', { class: 'schalterreihe' }, schalter('merkliste', marke.merkliste ? 'Auf der Merkliste' : 'Merken'), schalter('gesehen', 'Gesehen')),
      el('section', {},
        el('h3', {}, 'Zusammenfassung'),
        el('p', {}, eigen?.text ?? f.inhalt_tmdb ?? UNBEKANNT),
        !eigen && el('p', { class: 'hinweis' }, f.inhalt_tmdb ? 'Kurzbeschrieb von TMDB. Zusammenfassung folgt.' : 'Zusammenfassung folgt.'),
        eigen?.pruefen && el('p', { class: 'hinweis' }, 'Dieser Text ist noch zu prüfen.')),
      el('dl', {},
        reihe('Genres', f.genres.join(', ')),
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
  const offen = auswahl.filter((f) => !daten.marken.get(f.tmdb_id)?.gesehen).length;
  const f = vorschlag(auswahl, daten.marken, gezeigt);
  if (!f) return melden('In dieser Auswahl gibt es keinen Film, den du noch nicht gesehen hast.');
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

async function markeSetzen(f, feld, alsVorschlag) {
  const alt = daten.marken.get(f.tmdb_id) ?? { gesehen: false, merkliste: false };
  const neu = { ...alt, [feld]: !alt[feld] };
  await speichern('marken', f.tmdb_id, neu, () => markeSpeichern(f.tmdb_id, feld, neu[feld]));
  if (!angemeldet()) return;
  neuZeichnenAnOrt();
  detailZeigen(f, alsVorschlag);
  [...document.querySelectorAll('.schalter')][feld === 'merkliste' ? 0 : 1].focus();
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
