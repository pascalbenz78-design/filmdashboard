// Datenquelle der Vorschau: eine Datei, die nur auf dem PC liegt und nie ins Repository kommt.
// In Schritt 3 tritt hier die Supabase-Anbindung mit Anmeldung an ihre Stelle.
const SPEICHER = 'filmdashboard-vorschau';
const gespeichert = () => JSON.parse(localStorage.getItem(SPEICHER) ?? '{"marken":[],"fskHand":[]}');

/** Liefert Filme, Markierungen, FSK-Einträge, Zusammenfassungen und das Datum des Datenstands. */
export async function laden() {
  const antwort = await fetch('testdaten.json', { cache: 'no-store' });
  if (!antwort.ok) throw new Error('Testdaten fehlen');
  const { filme, stand } = await antwort.json();
  const { marken, fskHand } = gespeichert();
  return { filme, stand, marken: new Map(marken), fskHand: new Map(fskHand), texte: new Map() };
}

function aendern(name, id, wert) {
  const alles = gespeichert();
  const karte = new Map(alles[name]);
  if (wert == null) karte.delete(id);
  else karte.set(id, wert);
  localStorage.setItem(SPEICHER, JSON.stringify({ ...alles, [name]: [...karte] }));
}

export const markeSpeichern = async (id, marke) => aendern('marken', id, marke);
/** `fsk` null entfernt den Eintrag von Hand. */
export const fskSpeichern = async (id, fsk) => aendern('fskHand', id, fsk);
