# bingo-push (Cloudflare Worker)

Chạy cron mỗi phút, đọc kết quả từ bingo18.top (API Vietlott chặn IP ngoài Việt Nam, cron chạy ở Singapore). Mỗi kì mới chỉ gửi Web Push tới máy có quy tắc subscribe khớp kết quả (vd. `t4 t5 t16 t17 h*`: tổng 4, 5, 16, 17 hoặc mọi hoa; `h2`: hoa 2), kèm số kì chưa ra tổng/hoa đó trước đó. Subscription cũ chưa có quy tắc thì mặc định `h*`. Không gửi push khi không khớp vì iOS hiện noti cho mọi push.
Kiểm tra Worker đọc được dữ liệu không: mở `https://bingo-push.bingo-net.workers.dev/latest`.

## Triển khai

```sh
cd worker
npx wrangler login
npx wrangler kv namespace create SUBS        # lấy id dán vào wrangler.toml
node generate-vapid.mjs                       # sinh cặp khoá VAPID
```

1. Sửa `wrangler.toml`: `id` của KV, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` (mailto của bạn), `ALLOWED_ORIGIN` (origin GitHub Pages, không có path).
2. Đặt secret:
   ```sh
   npx wrangler secret put VAPID_PRIVATE_JWK     # dán chuỗi JSON từ generate-vapid.mjs
   npx wrangler deploy
   ```
3. Dán URL của Worker (in ra sau `deploy`) vào `../config.js`.
4. Xem log cron: `npx wrangler tail`.
