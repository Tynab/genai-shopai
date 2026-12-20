import type { CartItem, Product } from "./types";

const CART_STORAGE_PREFIX = "shopai.cart.v2.";

/** Mỗi tài khoản một giỏ hàng riêng trên cùng trình duyệt. */
export function cartStorageKey(userId: string) {
  return `${CART_STORAGE_PREFIX}${userId}`;
}
// Giới hạn đặt hàng: mặc định khớp backend, được cập nhật từ GET /api/meta khi vào cửa hàng
// (ORDER_MAX_QUANTITY_PER_PRODUCT, ORDER_MAX_TOTAL_QUANTITY).
export const orderLimits = { perProduct: 10, total: 30 };

export function applyOrderLimits(limits: { order_max_quantity_per_product: number; order_max_total_quantity: number }) {
  if (limits.order_max_quantity_per_product > 0) orderLimits.perProduct = limits.order_max_quantity_per_product;
  if (limits.order_max_total_quantity > 0) orderLimits.total = limits.order_max_total_quantity;
}
export const PHONE_PATTERN = /^0[1-9]\d{8,9}$/;

export function maxQuantity(product: Product) {
  return Math.max(0, Math.min(product.stock, orderLimits.perProduct));
}

export function addItem(items: CartItem[], product: Product): CartItem[] {
  if (product.stock <= 0) return items;
  const existing = items.find((item) => item.product.id === product.id);
  if (existing) {
    return items.map((item) =>
      item.product.id === product.id ? { product, quantity: Math.min(item.quantity + 1, maxQuantity(product)) } : item
    );
  }
  return [...items, { product, quantity: 1 }];
}

export function setQuantity(items: CartItem[], productId: string, quantity: number): CartItem[] {
  return items
    .map((item) =>
      item.product.id === productId
        ? { ...item, quantity: Math.max(0, Math.min(Math.floor(quantity), maxQuantity(item.product))) }
        : item
    )
    .filter((item) => item.quantity > 0);
}

export function removeItem(items: CartItem[], productId: string): CartItem[] {
  return items.filter((item) => item.product.id !== productId);
}

/** Bớt đúng số lượng đã đặt; sản phẩm thêm vào giỏ trong lúc gửi đơn vẫn được giữ. */
export function removeOrdered(items: CartItem[], ordered: { product_id: string; quantity: number }[]): CartItem[] {
  const orderedQuantity = new Map(ordered.map((item) => [item.product_id, item.quantity]));
  return items
    .map((item) => ({ ...item, quantity: item.quantity - (orderedQuantity.get(item.product.id) ?? 0) }))
    .filter((item) => item.quantity > 0);
}

function sameProduct(a: Product, b: Product) {
  return a.price === b.price && a.stock === b.stock && a.name === b.name && a.image_url === b.image_url;
}

/**
 * Cập nhật giá/tồn kho trong giỏ theo dữ liệu mới nhất, bỏ sản phẩm đã hết hàng.
 * Trả lại đúng mảng cũ nếu không có gì đổi, để không render và ghi localStorage thừa.
 */
export function refreshItems(items: CartItem[], products: Product[], removedIds: string[] = []): CartItem[] {
  const latest = new Map(products.map((product) => [product.id, product]));
  const removed = new Set(removedIds);
  let changed = false;
  const next: CartItem[] = [];
  for (const item of items) {
    if (removed.has(item.product.id)) {
      changed = true;
      continue;
    }
    const product = latest.get(item.product.id);
    if (!product) {
      next.push(item);
      continue;
    }
    const quantity = Math.min(item.quantity, maxQuantity(product));
    if (quantity === item.quantity && sameProduct(product, item.product)) {
      next.push(item);
      continue;
    }
    changed = true;
    if (quantity > 0) next.push({ product, quantity });
  }
  return changed ? next : items;
}

export function cartQuantity(items: CartItem[]) {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

export function cartTotal(items: CartItem[]) {
  return items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
}

export function normalizePhone(phone: string) {
  const compact = phone.replace(/[\s.\-()]/g, "");
  if (compact.startsWith("+84")) return `0${compact.slice(3)}`;
  if (compact.startsWith("84") && (compact.length === 11 || compact.length === 12)) return `0${compact.slice(2)}`;
  return compact;
}

export type CheckoutForm = { customerName: string; phone: string; address: string };

export function validateCheckout(form: CheckoutForm): Partial<Record<keyof CheckoutForm, string>> {
  const errors: Partial<Record<keyof CheckoutForm, string>> = {};
  if (form.customerName.trim().length < 2) errors.customerName = "Nhập họ tên (ít nhất 2 ký tự)";
  if (!PHONE_PATTERN.test(normalizePhone(form.phone))) errors.phone = "Số điện thoại không hợp lệ (ví dụ 0901234567)";
  if (form.address.trim().length < 8) errors.address = "Nhập địa chỉ giao hàng (ít nhất 8 ký tự)";
  return errors;
}

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Kiểm tra từng trường giao diện sẽ hiển thị: dữ liệu localStorage có thể cũ, hỏng hoặc bị sửa tay. */
function parseCartItem(raw: unknown): CartItem | null {
  if (!raw || typeof raw !== "object") return null;
  const { product, quantity } = raw as { product?: Record<string, unknown>; quantity?: unknown };
  if (!product || typeof product !== "object" || !isNumber(quantity)) return null;
  const { id, name, slug, description, price, original_price, category, rating, sold_count, stock, image_url } = product;
  if (
    !isString(id) ||
    !isString(name) ||
    !isString(image_url) ||
    !isNumber(price) ||
    price < 0 ||
    !isNumber(stock) ||
    stock < 0
  ) {
    return null;
  }
  const clean: Product = {
    id,
    name,
    slug: isString(slug) ? slug : id,
    description: isString(description) ? description : "",
    price: Math.round(price),
    original_price: isNumber(original_price) ? original_price : null,
    category: isString(category) ? category : "",
    rating: isNumber(rating) ? rating : 0,
    sold_count: isNumber(sold_count) ? sold_count : 0,
    stock: Math.floor(stock),
    image_url,
    variants: Array.isArray(product.variants) ? product.variants.filter(isString) : [],
    tags: Array.isArray(product.tags) ? product.tags.filter(isString) : []
  };
  const safeQuantity = Math.min(Math.floor(quantity), maxQuantity(clean));
  return safeQuantity >= 1 ? { product: clean, quantity: safeQuantity } : null;
}

export function loadCart(userId: string): CartItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(cartStorageKey(userId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const items: CartItem[] = [];
    for (const entry of parsed) {
      const item = parseCartItem(entry);
      if (item && !seen.has(item.product.id)) {
        seen.add(item.product.id);
        items.push(item);
      }
    }
    return items;
  } catch {
    return [];
  }
}

/** Xóa giỏ của tài khoản khỏi trình duyệt (khi người dùng tự đăng xuất trên máy dùng chung). */
export function clearCart(userId: string) {
  try {
    window.localStorage.removeItem(cartStorageKey(userId));
  } catch {
    // bỏ qua
  }
}

export function saveCart(userId: string, items: CartItem[]) {
  try {
    window.localStorage.setItem(cartStorageKey(userId), JSON.stringify(items));
  } catch {
    // Trình duyệt chặn localStorage (chế độ riêng tư): giỏ hàng chỉ sống trong phiên.
  }
}

export function newIdempotencyKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}
