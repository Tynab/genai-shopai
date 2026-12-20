# PostgreSQL / Supabase

Backend tự dùng PostgreSQL khi có `DB_HOST`, `DB_USER`, `DB_DATABASE`; để trống thì chạy bằng dữ liệu mẫu trong bộ nhớ (tài khoản, đơn hàng và lịch sử chat mất khi tắt server).

## Tạo database mới

Chạy lần lượt trong Supabase SQL Editor hoặc bất kỳ client PostgreSQL nào:

1. `schema.sql`: bảng, chỉ mục, sequence mã đơn, bật Row Level Security.
2. `seed.sql`: sản phẩm, FAQ và 3 đơn mẫu (`OD1001`-`OD1003`). Chạy lại nhiều lần được vì dùng `on conflict`, nhưng sẽ đặt lại tồn kho các sản phẩm mẫu.

Docker Compose ở thư mục gốc tự chạy hai file này ở lần khởi động đầu.

## Nâng cấp database cũ

- Từ bản 1.2 (bảng `conversations` chưa gắn tài khoản): chạy `update.sql` rồi chạy lại `schema.sql`.
- Từ bản 2.0: chạy lại `schema.sql`. File này chỉ thêm cột, chỉ mục và bật RLS, không xóa dữ liệu.

## Kết nối

Điền vào `genai-shopai-be/.env`:

```bash
DB_HOST=your-db-host
DB_PORT=5432
DB_USER=your-db-user
DB_PASSWORD=your-db-password
DB_DATABASE=postgres
DB_SSLMODE=require
```

Với Supabase, lấy các giá trị này ở `Project Settings` > `Database` > `Connection string`. Dùng được cả kết nối trực tiếp (cổng 5432) lẫn pooler Supavisor ở chế độ transaction (cổng 6543): backend không dùng prepared statement phía server nên chạy được qua pooler.

## Các bảng

| Bảng | Nội dung |
| --- | --- |
| `products`, `faqs` | Catalog và câu hỏi thường gặp |
| `orders`, `order_items` | Đơn hàng. `user_id` là tài khoản đã đặt; đơn mẫu để trống `user_id` |
| `users` | Tài khoản: email, tên hiển thị, mật khẩu băm PBKDF2-SHA256 |
| `conversations`, `messages` | Lịch sử chat theo tài khoản |

`schema.sql` bật Row Level Security cho mọi bảng và không tạo policy nào, để anon key của Supabase không đọc được mật khẩu đã băm, đơn hàng hay lịch sử chat qua REST API. Backend kết nối bằng chủ sở hữu bảng nên vẫn đọc ghi bình thường.
