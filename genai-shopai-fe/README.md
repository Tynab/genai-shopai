# genai-shopai-fe

Giao diện Next.js 16 + React 19 + TypeScript + Tailwind CSS cho GenAI ShopAI: đăng nhập, danh sách sản phẩm, giỏ hàng, đặt hàng và khung chat lưu lịch sử theo tài khoản.

## Chạy

```bash
npm install
cp .env.example .env.local
npm run dev
```

Mở `http://localhost:3000`. Backend (`../genai-shopai-be`) cần chạy ở địa chỉ trong `NEXT_PUBLIC_API_BASE_URL`.

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8000` | Địa chỉ backend mà trình duyệt gọi tới. Được nhúng lúc build, đổi thì phải build lại. |

## Lệnh

| Lệnh | Việc |
| --- | --- |
| `npm run dev` | Chạy dev server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Sinh type route và kiểm tra TypeScript |
| `npm test` | Vitest + Testing Library |
| `npm run build` / `npm start` | Build và chạy bản production |

## Cấu trúc

```txt
app/          trang chính (đăng nhập hoặc cửa hàng), layout, trang lỗi
components/   form đăng nhập, cửa hàng, thẻ và hộp chi tiết sản phẩm, giỏ hàng, khung chat
lib/          gọi API, phiên đăng nhập, logic giỏ hàng, định dạng tiền, hook modal
tests/        test Vitest
```

## Ghi chú

- Token đăng nhập lưu trong `localStorage` (`shopai_token`). Khi API trả 401 (token hết hạn, khóa ký đổi), trang tự xóa token và quay về màn đăng nhập; mất mạng thì giữ token để thử lại.
- Mỗi tài khoản một giỏ hàng riêng trong `localStorage`, đồng bộ giữa các tab, được kiểm tra lại từng trường khi đọc và cập nhật giá, tồn kho mỗi lần tải danh sách sản phẩm. Khi backend báo hết hàng (409) hoặc sản phẩm không còn (404), giỏ tự lấy lại tồn kho mới.
- Mỗi lần bấm "Đặt hàng" gửi kèm `Idempotency-Key`; bấm lại sau lỗi mạng với cùng giỏ và thông tin sẽ nhận lại đơn cũ thay vì tạo đơn trùng.
- Khung chat: chọn lại cuộc trò chuyện cũ, tạo mới, xóa (có hỏi xác nhận), đổi chế độ nhớ/không nhớ ngữ cảnh. Dòng "bot dự phòng" hiện khi backend trả lời bằng bộ luật thay vì mô hình.
- Giỏ hàng và hộp chi tiết sản phẩm là modal đúng chuẩn: nhận focus khi mở, giữ phím Tab bên trong, Esc để đóng, trả focus về chỗ cũ.
- Bản production gửi Content-Security-Policy chỉ cho phép gọi tới chính trang và `NEXT_PUBLIC_API_BASE_URL`; đổi địa chỉ backend thì phải build lại.
