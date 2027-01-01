// Anmeldung und Daten bei Supabase.
// Adresse und «publishable key» sind zur Veröffentlichung vorgesehen. Den Schutz besorgt
// die Datenbank: Sie gibt nur dem einen freigeschalteten Konto etwas heraus.
const BASIS = 'https://kkyahwueumowueveggum.supabase.co';
const SCHLUESSEL = 'sb_publishable_JMPybUirCL_b7h-YvPqlbw_0TQtbRn9';
const SPEICHER = 'filmdashboard-sitzung';
const SEITE = 500;

export class NichtAngemeldet extends Error {}
export class NichtErreichbar extends Error {}
export class AnmeldungAbgelehnt extends Error {}

// ---------- Anmeldung ----------

const sitzung = () => JSON.parse(localStorage.getItem(SPEICHER) ?? 'null');
export const angemeldet = () => sitzung() != null;

function merken(antwort) {
  const s = {
    zugang: antwort.access_token,
    erneuerung: antwort.refresh_token,
    ablauf: Date.now() + antwort.expires_in * 1000,
  };
  localStorage.setItem(SPEICHER, JSON.stringify(s));
  return s;
}

async function hole(pfad, optionen = {}) {
  try {
    return await fetch(BASIS + pfad, {
      ...optionen,
      headers: { apikey: SCHLUESSEL, 'content-type': 'application/json', ...optionen.headers },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new NichtErreichbar();
  }
}

const tokenAnfrage = (art, inhalt) =>
  hole(`/auth/v1/token?grant_type=${art}`, { method: 'POST', body: JSON.stringify(inhalt) });

export async function anmelden(email, password) {
  const antwort = await tokenAnfrage('password', { email, password });
  if (antwort.ok) return void merken(await antwort.json());
  if (antwort.status === 429) throw new AnmeldungAbgelehnt('Zu viele Versuche. Warte ein paar Minuten und versuch es nochmals.');
  if (antwort.status >= 400 && antwort.status < 500) throw new AnmeldungAbgelehnt('E-Mail oder Passwort stimmt nicht.');
  throw new NichtErreichbar();
}

export async function abmelden() {
  const s = sitzung();
  localStorage.removeItem(SPEICHER);
  // Nur dieses Gerät abmelden, die anderen bleiben angemeldet.
  if (s) {
    await hole('/auth/v1/logout?scope=local', { method: 'POST', headers: { authorization: `Bearer ${s.zugang}` } }).catch(() => {});
  }
}

/** Gültiger Zugang. `abgelehnt` ist ein Zugang, den der Server nicht mehr annimmt. */
async function zugang(abgelehnt) {
  const brauchbar = (s) => s && s.zugang !== abgelehnt && s.ablauf > Date.now() + 60_000;
  if (brauchbar(sitzung())) return sitzung().zugang;
  // Die Sperre verhindert, dass zwei Anfragen oder Fenster gleichzeitig erneuern.
  return navigator.locks.request(SPEICHER, async () => {
    const s = sitzung();
    if (!s) throw new NichtAngemeldet();
    if (brauchbar(s)) return s.zugang;
    const antwort = await tokenAnfrage('refresh_token', { refresh_token: s.erneuerung });
    if (antwort.ok) return merken(await antwort.json()).zugang;
    if ([400, 401, 403].includes(antwort.status)) {
      localStorage.removeItem(SPEICHER);
      throw new NichtAngemeldet();
    }
    throw new NichtErreichbar();
  });
}

// ---------- Datenbank ----------

async function tabelle(pfad, { headers, ...optionen } = {}) {
  let schein = await zugang();
  for (let versuch = 1; ; versuch++) {
    const antwort = await hole(`/rest/v1/${pfad}`, { ...optionen, headers: { ...headers, authorization: `Bearer ${schein}` } });
    if (antwort.ok) return antwort;
    if (antwort.status !== 401 || versuch === 2) throw new NichtErreichbar();
    schein = await zugang(schein);
  }
}

const lesen = async (pfad) => (await tabelle(pfad)).json();

/** Liest eine Tabelle vollständig. Supabase liefert höchstens 1000 Zeilen pro Anfrage. */
async function alles(name, felder, bedingung = '') {
  const zeilen = [];
  for (let start = 0; ; start += 4 * SEITE) {
    const seiten = await Promise.all(
      [0, 1, 2, 3].map((i) =>
        lesen(`${name}?select=${felder}${bedingung}&order=tmdb_id&limit=${SEITE}&offset=${start + i * SEITE}`)),
    );
    zeilen.push(...seiten.flat());
    if (seiten.at(-1).length < SEITE) return zeilen;
  }
}

/** Nur das, was sich auf einem anderen Gerät geändert haben kann. */
export async function eigeneEintraege() {
  const [marken, hand] = await Promise.all([
    alles('markierungen', 'tmdb_id,gesehen,merkliste,uninteressant'),
    alles('fsk_von_hand', 'tmdb_id,fsk'),
  ]);
  return {
    marken: new Map(marken.map(({ tmdb_id, ...m }) => [tmdb_id, m])),
    fskHand: new Map(hand.map((z) => [z.tmdb_id, z.fsk])),
  };
}

export async function laden() {
  const [filme, texte, laeufe, eigene] = await Promise.all([
    alles(
      'filme',
      'tmdb_id,imdb_id,titel,originaltitel,jahr,dauer,genres,laender,fsk_quelle,imdb_note,imdb_stimmen,darsteller,regie,plakat,inhalt_tmdb,netflix,disney,neu_seit',
      '&aktiv=is.true',
    ),
    alles('zusammenfassungen', 'tmdb_id,text,pruefen,hinweis_kinder'),
    lesen('laeufe?select=beendet_am&erfolgreich=is.true&order=id.desc&limit=1'),
    eigeneEintraege(),
  ]);
  return { filme, texte: new Map(texte.map((t) => [t.tmdb_id, t])), stand: laeufe[0]?.beendet_am ?? null, ...eigene };
}

const eintragen = (name, zeile) =>
  tabelle(`${name}?on_conflict=tmdb_id`, {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...zeile, geaendert_am: new Date().toISOString() }),
  });

/** Schreibt nur die geänderten Felder, damit zwei Geräte sich nicht gegenseitig überschreiben. */
export const markeSpeichern = (id, felder) => eintragen('markierungen', { tmdb_id: id, ...felder });

/** `fsk` null entfernt den Eintrag von Hand. */
export const fskSpeichern = (id, fsk) =>
  fsk == null
    ? tabelle(`fsk_von_hand?tmdb_id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } })
    : eintragen('fsk_von_hand', { tmdb_id: id, fsk });
