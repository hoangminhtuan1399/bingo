# bingo backend (Vercel + Turso)

Phục vụ kết quả offline từ bảng `draws` và nhận kì mới từ nút "Sync onl → DB" của app.
Logic ở `server/app.mjs`, dùng chung cho Vercel Function `api/index.mjs` (production, DB Turso) và `server/server.mjs` (chạy ở máy).
Ở máy: `npm start`, cổng 8787; không có `TURSO_DATABASE_URL` thì đọc/ghi thẳng file SQLite `BINGO_DB` (mặc định `crawl/bingo18.db`).

## API
- `GET /data.json` — `{ gbingoDraws: [{ drawAt, winningResult }] }` cùng định dạng `fetchOffUrl` cũ. Tham số: `from`, `to` (YYYY-MM-DD), `limit` (N kì mới nhất)
- `GET /draws` — như trên kèm `id`
- `GET /latest`, `GET /health`
- `POST /sync` — body `{ gbingoDraws }` lấy từ API online; chỉ thêm kì mới hơn kì cuối trong DB

## Biến môi trường
| Biến | Ý nghĩa |
|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Database trên Turso (bắt buộc trên Vercel); ở máy bỏ trống để dùng file SQLite |
| `BINGO_DB` | Đường dẫn file SQLite khi chạy ở máy không dùng Turso |
| `SYNC_TOKEN` | Nếu đặt, `POST /sync` phải gửi header `X-Sync-Token` đúng |
| `ALLOWED_ORIGINS` | Origin trang web được gọi `POST /sync` (mặc định GitHub Pages; localhost luôn được) |
| `PORT` | Cổng server khi chạy ở máy (mặc định 8787) |

## Triển khai trên Vercel
`vercel.json` rewrite mọi đường dẫn về `api/index.mjs` và đặt region `sin1` (Singapore).

1. Vercel → Add New → Project, import repo này từ GitHub. Framework Preset: Other, Root Directory để mặc định (gốc repo), không cần Build Command.
2. Environment Variables: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `SYNC_TOKEN` (giữ giá trị cũ thì trình duyệt không phải nhập lại token).
3. Deploy, rồi mở `https://<project>.vercel.app/health` phải thấy `{"ok":true}`, và `/latest` phải trả kì mới nhất từ Turso.
4. Sửa `BACKEND_URL` trong `config.js` thành `https://<project>.vercel.app` rồi push.

Mỗi lần push lên nhánh chính Vercel tự deploy lại.
Mỗi instance đọc toàn bộ bảng từ Turso ở request đầu tiên, sau đó mỗi request chỉ đọc các kì mới hơn kì cuối. Sửa tay kì có giờ cũ hơn kì cuối thì phải Redeploy để instance đọc lại từ đầu.
Nếu database Turso không ở gần Singapore, đổi `regions` trong `vercel.json` sang region gần database cho nhanh.

## Script
- `import-to-turso.mjs`: nạp `crawl/bingo18.db` lên Turso (cần Node ≥ 22.13, đặt `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`).
