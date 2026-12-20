# GenAI ShopAI

Demo sàn thương mại điện tử mini có trợ lý AI chăm sóc khách hàng. Người dùng đăng ký, đăng nhập, mua hàng và trò chuyện với bot: tư vấn sản phẩm theo nhu cầu và ngân sách, tra đơn hàng của chính mình, trả lời chính sách giao hàng, đổi trả, bảo hành. Lịch sử chat lưu riêng cho từng tài khoản; bot có hai chế độ để so sánh: **nhớ ngữ cảnh** (hỏi nối tiếp được như "cái màu đen còn không?") và **không nhớ ngữ cảnh**.

| Thư mục | Nội dung |
| --- | --- |
| [`genai-shopai-fe`](genai-shopai-fe) | Giao diện Next.js 16, React 19, TypeScript, Tailwind CSS |
| [`genai-shopai-be`](genai-shopai-be) | API FastAPI, LangChain (OpenAI hoặc Groq), PostgreSQL (Supabase hoặc server bất kỳ) hoặc dữ liệu mẫu |

```txt
Trình duyệt ──► genai-shopai-fe (Next.js :3000)
     │
     └────────► genai-shopai-be (FastAPI :8000) ──► PostgreSQL / dữ liệu mẫu
                                                └─► OpenAI hoặc Groq qua LangChain (tùy chọn, có bot dự phòng)
```

## Chạy nhanh bằng Docker Compose

```bash
cp .env.example .env
# điền POSTGRES_PASSWORD (openssl rand -hex 16) và AUTH_SECRET_KEY (openssl rand -base64 48),
# tùy chọn OPENAI_API_KEY
docker compose up --build
```

- Web: http://localhost:3000
- API và tài liệu: http://localhost:8000/docs

Database được tạo từ `genai-shopai-be/supabase/schema.sql` và `seed.sql` ở lần chạy đầu. Muốn làm lại từ đầu: `docker compose down -v`.

Mở web bằng `localhost` hay `127.0.0.1` đều được. Đổi `WEB_PORT`/`API_PORT` thì địa chỉ API và CORS tự đổi theo; chạy trên máy chủ thật thì đặt `PUBLIC_WEB_URL` và `PUBLIC_API_URL` rồi build lại.

Không có API key thì bot vẫn chạy bằng bộ luật dự phòng (không tốn phí), khung chat ghi "bot dự phòng".

## Chạy từng phần khi phát triển

```bash
# Backend: không cần database, tự dùng dữ liệu mẫu nếu để trống DB_HOST
cd genai-shopai-be
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000

# Frontend
cd genai-shopai-fe
npm install
cp .env.example .env.local
npm run dev
```

Chi tiết cấu hình, API và cách chạy test: [genai-shopai-be/README.md](genai-shopai-be/README.md), [genai-shopai-fe/README.md](genai-shopai-fe/README.md), [genai-shopai-be/supabase/README.md](genai-shopai-be/supabase/README.md).

## Thử bot

- "Tôi muốn mua tai nghe dưới 500k", rồi "Cái màu đen còn hàng không?" (đổi sang "Không nhớ" để thấy bot không biết "cái đó" là gì)
- "Kiểm tra đơn OD1001" (đơn mẫu, ai đăng nhập cũng tra được trạng thái), hoặc đặt một đơn rồi hỏi "Đơn hàng của tôi đâu?"
- "Chính sách đổi trả thế nào?", "Giao hàng mấy ngày?"

## Kiểm tra

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) chạy trên mỗi pull request:

- Backend: `ruff`, `pytest` trên cả dữ liệu mẫu và PostgreSQL 16, `pip-audit`
- Frontend: ESLint, TypeScript, Vitest, `next build`, `npm audit`
- Docker Compose: dựng cả hệ thống rồi chạy [scripts/compose-smoke-test.sh](scripts/compose-smoke-test.sh): đăng ký, đặt đơn (kể cả gửi lại hay bấm nhiều lần cùng `Idempotency-Key`), đăng xuất mọi thiết bị, kiểm tra người khác không xem được đơn, hỏi bot, CORS và header bảo mật qua HTTP thật

## Bảo mật và giới hạn nên biết

- Token đăng nhập ký bằng `AUTH_SECRET_KEY`. Docker Compose chạy backend với `APP_ENV=production` nên bắt buộc khóa này dài ít nhất 32 ký tự; giá trị mẫu cũ trong repo bị từ chối.
- Đơn hàng gắn với tài khoản đã đặt: chỉ chủ đơn xem được tên, số điện thoại, địa chỉ; bot cũng chỉ đọc đơn của chính tài khoản đang chat và 3 đơn mẫu.
- Đơn mới giữ hàng 2 giờ (`ORDER_HOLD_HOURS`); chưa có trang quản trị xác nhận đơn nên đơn quá hạn tự chuyển "Đã hủy" và trả tồn kho. Mỗi tài khoản có tối đa 3 đơn đang chờ (`ORDER_MAX_PENDING_PER_USER`), để một tài khoản không giữ hết hàng.
- Mỗi đơn tối đa 10 sản phẩm cho mỗi loại và 30 sản phẩm tất cả; đăng nhập, đăng ký, chat và đặt đơn đều có giới hạn tốc độ. Các giới hạn này nằm trong bộ nhớ từng tiến trình backend, chạy nhiều replica thì nên giới hạn thêm ở reverse proxy.
- Đặt reverse proxy (nginx, Caddy) trên máy trước Docker Compose: giữ `BIND_ADDRESS=127.0.0.1`, đặt `FORWARDED_ALLOW_IPS` bằng `DOCKER_GATEWAY` (mặc định `172.30.240.1`) trong `.env`, rồi gọi `/api/health` qua proxy để chắc `client_ip` là IP của khách. Sai chỗ này thì mọi khách dùng chung một giới hạn tốc độ.
- Nâng cấp từ bản cũ: Docker Compose tự cập nhật schema khi backend khởi động (`DB_AUTO_MIGRATE=true`), dữ liệu cũ giữ nguyên. Chạy Supabase thì chạy lại `supabase/schema.sql` trong SQL Editor.
- Token lưu trong `localStorage` của trình duyệt cho đơn giản; sản phẩm thật nên cân nhắc cookie `HttpOnly`.
