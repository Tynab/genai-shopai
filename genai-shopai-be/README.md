# genai-shopai-be

Backend FastAPI cho GenAI ShopAI: tài khoản, sản phẩm, đơn hàng và bot chăm sóc khách hàng dùng LangChain, lưu lịch sử chat riêng cho từng tài khoản.

- Có `DB_HOST`: đọc/ghi PostgreSQL (Supabase hoặc server bất kỳ), xem [supabase/README.md](supabase/README.md).
- Không có `DB_HOST`: dùng dữ liệu mẫu trong bộ nhớ (`app/services/mock_data.py`, cùng nội dung với `supabase/seed.sql`). Tài khoản, đơn và lịch sử chat mất khi tắt server.
- Có `OPENAI_API_KEY` (hoặc `GROQ_API_KEY` với `LLM_PROVIDER=groq`): bot trả lời qua LangChain. Không có key, mô hình lỗi, quá thời gian hoặc quá tải: bot luật dự phòng trả lời (trường `source` trong response là `llm` hoặc `fallback`).

## Chạy

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000
```

Tài liệu API: `http://127.0.0.1:8000/docs`.

## Biến môi trường

Xem đầy đủ trong [.env.example](.env.example). Các biến chính:

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `APP_ENV` | `development` | `production` thì bắt buộc `AUTH_SECRET_KEY` mạnh, không thì không khởi động |
| `AUTH_SECRET_KEY` | trống | Khóa ký token. Trống (chỉ khi development): khóa ngẫu nhiên mỗi lần khởi động. Giá trị mẫu cũ `change-this-dev-secret` bị từ chối |
| `AUTH_TOKEN_TTL_SECONDS` | `604800` | Thời hạn đăng nhập (7 ngày) |
| `AUTH_LOGIN_RATE_LIMIT_PER_MINUTE` | `10` | Số lần đăng nhập sai mỗi IP mỗi phút (đăng nhập đúng không bị tính) |
| `AUTH_LOGIN_FAILURES_PER_EMAIL_PER_MINUTE` | `5` | Số lần sai mỗi email từ cùng một IP mỗi phút. Tính theo cặp email + IP nên người khác không thể khóa tài khoản của bạn |
| `AUTH_REGISTER_RATE_LIMIT_PER_HOUR` | `10` | Số tài khoản tạo mỗi IP mỗi giờ |
| `LLM_PROVIDER` | `openai` | `openai` hoặc `groq` |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | trống, `gpt-5-mini` | Key và model OpenAI |
| `GROQ_API_KEY`, `GROQ_MODEL` | trống, `openai/gpt-oss-20b` | Key và model Groq |
| `LLM_TIMEOUT_SECONDS` | `20` | Quá thời gian thì bot dự phòng trả lời |
| `LLM_MAX_CONCURRENT`, `LLM_MAX_CALLS_PER_MINUTE` | `8`, `60` | Trần số cuộc gọi mô hình cùng lúc và mỗi phút; vượt thì bot dự phòng trả lời ngay |
| `LLM_MAX_CALLS_PER_USER_PER_MINUTE` | `10` | Số cuộc gọi mô hình mỗi tài khoản mỗi phút, để một người không dùng hết trần chung |
| `LLM_REASONING_EFFORT` | trống | Mức suy luận cho model có hỗ trợ (`minimal`, `low`, `medium`, `high`). Trống thì dùng mặc định của model |
| `MAX_HISTORY_MESSAGES` | `16` | Số tin nhắn gần nhất gửi kèm cho mô hình ở chế độ nhớ ngữ cảnh |
| `MAX_CONVERSATIONS_PER_USER` | `200` | Giữ tối đa bấy nhiêu cuộc trò chuyện gần nhất mỗi tài khoản (0 = không giới hạn) |
| `MAX_MESSAGES_PER_CONVERSATION` | `200` | Số tin nhắn tối đa một cuộc trò chuyện; đầy thì trả 409 và giao diện tự mở cuộc mới |
| `CHAT_RATE_LIMIT_PER_MINUTE` | `20` | Số tin nhắn mỗi tài khoản mỗi phút (0 = tắt) |
| `FRONTEND_ORIGIN` | `http://localhost:3000,http://127.0.0.1:3000` | Origin được gọi API (CORS), cách nhau bằng dấu phẩy |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE` | trống, `5432` | Kết nối PostgreSQL. Mật khẩu có thể trống nếu server không đòi |
| `DB_SSLMODE`, `DB_SSLROOTCERT` | `require`, trống | `disable` cho PostgreSQL local/Docker; `verify-full` + file CA để kiểm tra chứng chỉ |
| `DB_AUTO_MIGRATE` | `false` | `true` thì chạy `supabase/schema.sql` (không xóa dữ liệu) mỗi lần khởi động, để database cũ có cột mới khi nâng cấp. Docker Compose bật sẵn |
| `ORDER_MAX_QUANTITY_PER_PRODUCT`, `ORDER_MAX_TOTAL_QUANTITY` | `10`, `30` | Số lượng tối đa mỗi sản phẩm và cả đơn |
| `ORDER_HOLD_HOURS` | `2` | Đơn "Chờ xác nhận" quá hạn tự hủy và trả tồn kho (0 = tắt) |
| `ORDER_RATE_LIMIT_PER_HOUR` | `10` | Số đơn tạo thành công mỗi tài khoản và mỗi IP mỗi giờ (gửi lại cùng `Idempotency-Key` hay đơn bị từ chối không bị tính) |
| `ORDER_MAX_PENDING_PER_USER` | `3` | Số đơn "Chờ xác nhận" tối đa mỗi tài khoản, để một tài khoản không giữ hết hàng (0 = không giới hạn) |

## API

Các đường dẫn có dấu 🔒 cần header `Authorization: Bearer <access_token>` lấy từ đăng ký hoặc đăng nhập.

| Method | Đường dẫn | Việc |
| --- | --- | --- |
| GET | `/api/live` | Tiến trình còn sống (không chạm database) |
| GET | `/api/health` | Trạng thái, nguồn dữ liệu, bot đang dùng, `client_ip` (IP backend thấy, để kiểm tra cấu hình reverse proxy). 503 nếu mất kết nối database |
| GET | `/api/meta` | Giới hạn số lượng mỗi đơn, để giao diện khớp cấu hình |
| POST | `/api/auth/register` | `{"email", "password", "display_name"}`: tạo tài khoản, trả token. Mật khẩu 8-128 ký tự |
| POST | `/api/auth/login` | `{"email", "password"}`: trả token |
| GET | `/api/auth/me` 🔒 | Tài khoản đang đăng nhập |
| POST | `/api/auth/logout-all` 🔒 | Đăng xuất mọi thiết bị: mọi token đã cấp cho tài khoản hết hiệu lực |
| GET | `/api/products?search=&category=&max_price=&sort=` | Danh sách sản phẩm. `search` không phân biệt dấu; `sort`: `popular`, `price_asc`, `price_desc`, `rating` |
| GET | `/api/products/{id hoặc slug}` | Chi tiết sản phẩm |
| POST | `/api/orders` 🔒 | Tạo đơn cho tài khoản: kiểm tra và trừ tồn kho trong một transaction, 409 nếu không đủ hàng. Header `Idempotency-Key` (tùy chọn): gửi lại cùng mã thì nhận lại đơn cũ (200) thay vì tạo đơn mới, kể cả hai lần bấm cùng lúc |
| GET | `/api/orders` 🔒 | Các đơn gần nhất của tài khoản |
| GET | `/api/orders/{id}` 🔒 | Đơn của chính tài khoản: đầy đủ. Đơn mẫu `OD1001`-`OD1003` (cột `is_sample`): trạng thái và sản phẩm, không có tên, số điện thoại, địa chỉ. Đơn của tài khoản khác: 404 |
| GET | `/api/conversations` 🔒 | Danh sách cuộc trò chuyện |
| GET, PATCH, DELETE | `/api/conversations/{id}` 🔒 | Xem (kèm tin nhắn), đổi `title`/`mode`, xóa |
| POST | `/api/chat` 🔒 | `{"message", "mode"?, "conversation_id"?}`. `mode`: `with_context` (nhớ lịch sử) hoặc `without_context`; bỏ trống thì giữ chế độ của cuộc trò chuyện. Không có `conversation_id` thì tạo cuộc trò chuyện mới; cuộc trò chuyện đã bị xóa thì 404 |

Lỗi trả về dạng `{"detail": "thông báo tiếng Việt"}`; lỗi dữ liệu đầu vào (422) có thêm `errors` theo từng trường.

## Kiểm tra

```bash
ruff check . && ruff format --check .
pytest
```

Mặc định test chạy với dữ liệu mẫu. Để chạy cùng bộ test trên PostgreSQL thật (schema và seed được nạp lại trước mỗi test, nên dùng database riêng):

```bash
TEST_DATABASE_HOST=127.0.0.1 TEST_DATABASE_PORT=5432 TEST_DATABASE_USER=postgres \
TEST_DATABASE_PASSWORD=... TEST_DATABASE_NAME=genai_shopai_test pytest
```

Test bot dùng mô hình giả của LangChain, không gọi OpenAI hay Groq thật.

## Ghi chú vận hành

- Bot chỉ thấy đơn của chính tài khoản đang chat và 3 đơn mẫu; prompt không chứa tên, số điện thoại, địa chỉ của ai.
- Mật khẩu băm PBKDF2-SHA256 600.000 vòng. Mật khẩu băm từ bản cũ (210.000 vòng) vẫn đăng nhập được.
- Token đăng nhập ký bằng `AUTH_SECRET_KEY`; đổi khóa này thì mọi người phải đăng nhập lại.
- Các giới hạn tốc độ (đăng nhập, đăng ký, chat, đặt đơn, số cuộc gọi mô hình) nằm trong bộ nhớ từng tiến trình: chạy N worker/replica thì giới hạn thực tế gấp N. Môi trường thật nên giới hạn thêm ở reverse proxy.
- Chạy sau reverse proxy thì đặt `FORWARDED_ALLOW_IPS` bằng đúng IP mà backend thấy khi proxy gọi tới (nhận cả dải CIDR) để uvicorn lấy IP thật của khách. Gọi `/api/health` qua proxy và xem `client_ip`: nếu đó là IP của proxy chứ không phải IP của bạn thì cấu hình chưa đúng, và mọi khách sẽ dùng chung một giới hạn tốc độ. Đừng đặt `*` khi cổng backend mở ra ngoài.
- Đổi mật khẩu hay nghi lộ token: gọi `/api/auth/logout-all` (nút "Đăng xuất mọi thiết bị" trên giao diện).
- Chế độ dữ liệu mẫu chỉ dùng với 1 worker: mỗi worker có kho riêng trong bộ nhớ.
- Đơn mới giữ hàng `ORDER_HOLD_HOURS` giờ; chưa có trang quản trị để xác nhận đơn nên đơn quá hạn tự chuyển "Đã hủy" và trả tồn kho.
- Lịch sử chat lưu đến khi người dùng xóa (hoặc bị đẩy ra khi vượt `MAX_CONVERSATIONS_PER_USER`); cần chính sách xóa định kỳ nếu chạy thật.
