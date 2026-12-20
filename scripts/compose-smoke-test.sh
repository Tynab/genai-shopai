#!/usr/bin/env bash
# Kiểm tra cả hệ thống đang chạy bằng docker compose qua HTTP thật.
# Dùng trong CI và có thể chạy tay: docker compose up -d --build --wait && scripts/compose-smoke-test.sh
set -euo pipefail

API="${API:-http://127.0.0.1:8000}"
WEB="${WEB:-http://127.0.0.1:3000}"
JSON='Content-Type: application/json'

# Mật khẩu tài khoản thử sinh ngẫu nhiên mỗi lần chạy.
PASSWORD="pw-$(openssl rand -hex 8)"

fail() { echo "FAIL: $*" >&2; exit 1; }
field() { python3 -c "import json,sys; print(json.load(sys.stdin)$1)"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

echo "== health"
curl -fsS "$API/api/health" | tee /dev/stderr | grep -q '"data_source":"postgres"' || fail "backend chưa dùng PostgreSQL"

echo "== sản phẩm (tìm không dấu)"
curl -fsS "$API/api/products?search=tai%20nghe%20duoi%20500k" | grep -q AirBeat || fail "tìm sản phẩm"

echo "== đăng ký hai tài khoản"
register() {
  curl -fsS -X POST "$API/api/auth/register" -H "$JSON" \
    -d "{\"email\":\"$1@example.com\",\"password\":\"$PASSWORD\",\"display_name\":\"$1\"}" | field '["access_token"]'
}
TOKEN_A=$(register smoke-a)
TOKEN_B=$(register smoke-b)
test "$(code -X POST "$API/api/auth/register" -H "$JSON" \
  -d "{\"email\":\"SMOKE-A@example.com\",\"password\":\"$PASSWORD\",\"display_name\":\"Khac\"}")" = 409 || fail "email trùng phải 409"
curl -fsS "$API/api/auth/me" -H "Authorization: Bearer $TOKEN_A" | grep -q 'smoke-a@example.com' || fail "auth/me"

echo "== đặt hàng cần đăng nhập"
ORDER='{"customer_name":"Nguyen An","phone":"0901234567","address":"12 Le Loi, Da Nang","items":[{"product_id":"p001","quantity":1}]}'
test "$(code -X POST "$API/api/orders" -H "$JSON" -d "$ORDER")" = 401 || fail "đặt hàng không token phải 401"
curl -fsS -X POST "$API/api/orders" -H "$JSON" -H "Authorization: Bearer $TOKEN_A" \
  -H 'Idempotency-Key: smoke-0001' -d "$ORDER" | grep -q '"id":"OD1004"' || fail "tạo đơn OD1004"
# Gửi lại cùng Idempotency-Key: nhận lại đơn cũ, không tạo đơn mới.
test "$(code -X POST "$API/api/orders" -H "$JSON" -H "Authorization: Bearer $TOKEN_A" \
  -H 'Idempotency-Key: smoke-0001' -d "$ORDER")" = 200 || fail "gửi lại cùng Idempotency-Key"
test "$(curl -fsS "$API/api/products/p001" | field '["stock"]')" = 85 || fail "tồn kho phải còn 85"

echo "== chỉ chủ đơn xem được thông tin"
curl -fsS "$API/api/orders/OD1004" -H "Authorization: Bearer $TOKEN_A" | grep -q '0901234567' || fail "chủ đơn xem đơn"
test "$(code "$API/api/orders/OD1004" -H "Authorization: Bearer $TOKEN_B")" = 404 || fail "người khác phải 404"
curl -fsS "$API/api/orders/OD1001" -H "Authorization: Bearer $TOKEN_B" | grep -vq '0901001001' || fail "đơn mẫu lộ SĐT"

echo "== đặt lại cùng Idempotency-Key cùng lúc vẫn chỉ một đơn"
TMP=$(mktemp -d)
for i in 1 2 3; do
  code -X POST "$API/api/orders" -H "$JSON" -H "Authorization: Bearer $TOKEN_B" \
    -H 'Idempotency-Key: smoke-0002' -d "$ORDER" > "$TMP/$i" &
done
wait
CODES=$(for i in 1 2 3; do cat "$TMP/$i"; echo; done | sort | tr '\n' ' ')
rm -rf "$TMP"
test "$CODES" = "200 200 201 " || fail "bấm đặt nhiều lần cùng lúc: $CODES"

echo "== ký tự lạ không làm backend báo lỗi database"
test "$(code "$API/api/products?search=%00")" -lt 500 || fail "ký tự NUL"

echo "== bot và lịch sử chat"
curl -fsS -X POST "$API/api/chat" -H "$JSON" -H "Authorization: Bearer $TOKEN_A" \
  -d '{"message":"Kiểm tra đơn OD1004"}' | grep -q 'OD1004' || fail "bot tra đơn của mình"
curl -fsS -X POST "$API/api/chat" -H "$JSON" -H "Authorization: Bearer $TOKEN_B" \
  -d '{"message":"Kiểm tra đơn OD1004"}' | grep -q 'chưa tìm thấy' || fail "bot lộ đơn người khác"
test "$(curl -fsS "$API/api/conversations" -H "Authorization: Bearer $TOKEN_A" \
  | field '["conversations"].__len__()')" = 1 || fail "lịch sử chat"

echo "== đăng xuất mọi thiết bị"
test "$(code -X POST "$API/api/auth/logout-all" -H "Authorization: Bearer $TOKEN_B")" = 204 || fail "logout-all"
test "$(code "$API/api/auth/me" -H "Authorization: Bearer $TOKEN_B")" = 401 || fail "token cũ phải hết hiệu lực"

echo "== CORS: mở web bằng localhost hay 127.0.0.1 đều gọi được API"
for origin in "${WEB/127.0.0.1/localhost}" "$WEB"; do
  curl -fsS -o /dev/null -X OPTIONS "$API/api/chat" -H "Origin: $origin" \
    -H 'Access-Control-Request-Method: POST' \
    -H 'Access-Control-Request-Headers: authorization,content-type' || fail "CORS $origin"
done

echo "== giao diện"
curl -fsS "$WEB/" | grep -q '<title>GenAI ShopAI</title>' || fail "trang chủ"
curl -fsSI "$WEB/" | grep -qi '^content-security-policy:.*connect-src' || fail "thiếu CSP"

echo "OK"
