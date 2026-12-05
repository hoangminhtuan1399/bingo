// Chạy backend ở máy (npm start). Bản production chạy trên Vercel (api/index.mjs), logic chung ở server/app.mjs
// DB: Turso khi có TURSO_DATABASE_URL, không thì file local crawl/bingo18.db (cùng một code, libSQL = SQLite)
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { createApp } from './app.mjs';

const PORT = Number(process.env.PORT) || 8787;
const LOCAL_DB = process.env.BINGO_DB || fileURLToPath(new URL('../crawl/bingo18.db', import.meta.url));
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || pathToFileURL(LOCAL_DB).href,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const app = createApp({ db });

createServer(async (req, res) => {
  const request = new Request(new URL(req.url, `http://${req.headers.host || 'localhost'}`), {
    method: req.method,
    headers: Object.entries(req.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]])),
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req),
    duplex: 'half',
  });
  const response = await app.handle(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body) Readable.fromWeb(response.body).pipe(res);
  else res.end();
}).listen(PORT, () => console.log(`bingo backend: http://localhost:${PORT}  (db: ${process.env.TURSO_DATABASE_URL || LOCAL_DB})`));
