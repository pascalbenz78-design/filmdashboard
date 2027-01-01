// Liest die offiziellen IMDb-Datensätze als Datenstrom und behält nur die gesuchten Filme.
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

const BASIS = 'https://datasets.imdbws.com/';

async function lies(datei, spalten, proZeile) {
  const antwort = await fetch(BASIS + datei);
  if (!antwort.ok) throw new Error(`IMDb-Datensatz nicht erreichbar (${antwort.status})`);
  const quelle = Readable.fromWeb(antwort.body);
  const entpackt = createGunzip();
  quelle.on('error', (e) => entpackt.destroy(e));
  quelle.pipe(entpackt);
  let index = null;
  for await (const text of createInterface({ input: entpackt, crlfDelay: Infinity })) {
    const felder = text.split('\t');
    if (!index) {
      index = spalten.map((s) => felder.indexOf(s));
      if (index.includes(-1)) throw new Error('IMDb-Datensatz hat unerwartete Spalten');
      continue;
    }
    proZeile(index.map((i) => (felder[i] === '\\N' ? null : felder[i])));
  }
  if (!index) throw new Error('IMDb-Datensatz ist leer');
}

/** Liefert eine Map: IMDb-Kennung -> { note, stimmen, typ, dauer, jahr }. */
export async function imdbAngaben(kennungen) {
  const daten = new Map();
  await lies('title.ratings.tsv.gz', ['tconst', 'averageRating', 'numVotes'], ([id, note, stimmen]) => {
    if (kennungen.has(id)) daten.set(id, { note: Number(note), stimmen: Number(stimmen) });
  });
  await lies('title.basics.tsv.gz', ['tconst', 'titleType', 'startYear', 'runtimeMinutes'], ([id, typ, jahr, dauer]) => {
    const eintrag = daten.get(id);
    if (eintrag) Object.assign(eintrag, { typ, jahr: jahr && Number(jahr), dauer: dauer && Number(dauer) });
  });
  return daten;
}
