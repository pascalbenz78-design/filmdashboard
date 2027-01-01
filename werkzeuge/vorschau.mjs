// Zeigt die App nur auf diesem PC (127.0.0.1), mit Anmeldung und echter Datenbank.
// «testdaten.json» dient nur Tests, liegt in «lokal» und nicht im Repository.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const TYP = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const wurzel = new URL('../', import.meta.url);

createServer(async (anfrage, antwort) => {
  const name = new URL(anfrage.url, 'http://x').pathname.slice(1) || 'index.html';
  try {
    if (!/^[a-z0-9.-]+$/i.test(name)) throw new Error('unzulässiger Pfad');
    const inhalt = await readFile(new URL(name === 'testdaten.json' ? 'lokal/testdaten.json' : `app/${name}`, wurzel));
    antwort.writeHead(200, { 'content-type': `${TYP[extname(name)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store' });
    antwort.end(inhalt);
  } catch {
    antwort.writeHead(404).end();
  }
}).listen(4173, '127.0.0.1', () => console.log('Vorschau: http://localhost:4173'));
