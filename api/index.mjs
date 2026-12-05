// Vercel Function: mọi đường dẫn được rewrite về đây (vercel.json), logic ở server/app.mjs.
// Instance được dùng lại giữa các request nên bộ nhớ đệm các kì trong app vẫn có tác dụng
import { createClient } from '@libsql/client/web';
import { createApp } from '../server/app.mjs';

const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
const app = createApp({ db });

export default {
  fetch(request) {
    return app.handle(request);
  },
};
