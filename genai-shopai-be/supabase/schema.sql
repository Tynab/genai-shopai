create extension if not exists pgcrypto;

create table if not exists public.products (
  id text primary key,
  name text not null,
  slug text not null unique,
  description text not null,
  price integer not null check (price >= 0),
  original_price integer check (original_price is null or original_price >= price),
  category text not null,
  rating numeric(2, 1) not null default 0 check (rating >= 0 and rating <= 5),
  sold_count integer not null default 0 check (sold_count >= 0),
  stock integer not null default 0 check (stock >= 0),
  image_url text not null,
  variants text[] not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.faqs (
  id text primary key,
  category text not null,
  question text not null,
  answer text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id text primary key,
  customer_name text not null,
  phone text not null,
  address text not null,
  status text not null check (status in ('Chờ xác nhận', 'Đang xử lý', 'Đang giao', 'Đã giao', 'Đã hủy')),
  total_amount integer not null default 0 check (total_amount >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id bigserial primary key,
  order_id text not null references public.orders(id) on delete cascade,
  product_id text not null references public.products(id),
  quantity integer not null check (quantity > 0),
  price integer not null check (price >= 0),
  created_at timestamptz not null default now(),
  unique (order_id, product_id)
);

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  mode text not null check (mode in ('with_context', 'without_context')),
  title text not null default 'Cuộc trò chuyện mới',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  created_at timestamptz not null default now()
);

-- Cột và ràng buộc bổ sung sau bản đầu tiên: chạy lại file này trên database cũ là đủ để nâng cấp
-- (database từ bản 1.2 chưa có tài khoản thì chạy update.sql trước).
alter table public.orders add column if not exists user_id uuid references public.users(id) on delete set null;
alter table public.orders add column if not exists idempotency_key text;
alter table public.orders add column if not exists expires_at timestamptz;
-- Đơn mẫu (OD1001-OD1003 trong seed.sql): ai đăng nhập cũng tra được trạng thái, không kèm thông tin khách.
-- Đơn không gắn tài khoản mà không phải đơn mẫu (ví dụ đơn từ bản trước khi có tài khoản) thì không ai xem được.
alter table public.orders add column if not exists is_sample boolean not null default false;
-- Database từ bản trước chưa có cột này: đánh dấu lại 3 đơn mẫu (số đơn thật bắt đầu từ OD1004).
update public.orders set is_sample = true
where id in ('OD1001', 'OD1002', 'OD1003') and user_id is null and not is_sample;
-- Tăng số này để thu hồi mọi token đã cấp của tài khoản (đăng xuất trên mọi thiết bị).
alter table public.users add column if not exists token_version integer not null default 0;
drop index if exists public.idx_orders_idempotency_key;
create unique index if not exists idx_orders_user_idempotency_key on public.orders(user_id, idempotency_key);
create index if not exists idx_orders_user_created on public.orders(user_id, created_at desc);
create index if not exists idx_orders_pending_expiry on public.orders(expires_at)
  where status = 'Chờ xác nhận' and expires_at is not null;

-- Thứ tự tin nhắn trong cùng một lượt (cùng created_at) theo thứ tự chèn.
alter table public.messages add column if not exists seq bigserial;
create unique index if not exists idx_users_email_lower on public.users(lower(email));

-- Mã đơn ODxxxx lấy từ sequence để tạo đơn không phải quét bảng và không trùng khi đặt cùng lúc.
create sequence if not exists public.order_number_seq start 1001;
select setval(
  'public.order_number_seq',
  greatest(
    (select coalesce(max((substring(id from '^OD([0-9]+)$'))::bigint), 1000) from public.orders),
    (select case when is_called then last_value else last_value - 1 end from public.order_number_seq)
  )
);

create index if not exists idx_products_category on public.products(category);
create index if not exists idx_products_tags on public.products using gin(tags);
create index if not exists idx_order_items_order_id on public.order_items(order_id);
create index if not exists idx_conversations_user_updated on public.conversations(user_id, updated_at desc);
create index if not exists idx_messages_conversation_order on public.messages(conversation_id, created_at, seq);

-- Supabase mở các bảng trong schema public qua REST API bằng anon key: không bật RLS thì ai có anon key
-- cũng đọc được mật khẩu đã băm, đơn hàng và lịch sử chat. Bật RLS (không tạo policy) để chặn truy cập đó;
-- backend kết nối bằng chủ sở hữu bảng nên không bị ảnh hưởng.
alter table public.products enable row level security;
alter table public.faqs enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.users enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
