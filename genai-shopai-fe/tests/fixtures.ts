import { vi } from "vitest";
import type { Product } from "@/lib/types";

export function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: "p001",
    name: "Tai nghe Bluetooth AirBeat S3",
    slug: "tai-nghe-bluetooth-airbeat-s3",
    description: "Tai nghe không dây",
    price: 459000,
    original_price: 699000,
    category: "Điện tử",
    rating: 4.8,
    sold_count: 2380,
    stock: 3,
    image_url: "https://example.com/a.jpg",
    variants: ["Đen", "Trắng"],
    tags: ["tai nghe"],
    ...overrides
  };
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export const USER = { id: "u1", email: "an@example.com", display_name: "An" };
export const TOKEN = "token-u1";
export const CART_KEY = `shopai.cart.v2.${USER.id}`;

type Handler = (init: RequestInit | undefined, url: URL) => Response | Promise<Response>;

/**
 * fetch giả trả lời theo "METHOD /đường/dẫn". Khóa kết thúc bằng * khớp mọi đường dẫn bắt đầu như vậy.
 * Đường dẫn không có trong bảng trả 404.
 */
export function routedFetch(routes: Record<string, Handler>) {
  return vi.fn().mockImplementation(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? "GET"} ${url.pathname}`;
    const handler =
      routes[key] ??
      Object.entries(routes).find(([pattern]) => pattern.endsWith("*") && key.startsWith(pattern.slice(0, -1)))?.[1];
    return handler ? handler(init, url) : jsonResponse({ detail: "Not Found" }, 404);
  });
}

/** Các route một trang đã đăng nhập cần, kèm danh sách sản phẩm. */
export function storeRoutes(products: Product[], extra: Record<string, Handler> = {}) {
  return {
    "GET /api/auth/me": () => jsonResponse(USER),
    "GET /api/products": () => jsonResponse({ products, categories: ["Tất cả", "Điện tử"] }),
    "GET /api/conversations": () => jsonResponse({ conversations: [] }),
    ...extra
  };
}

export function signIn() {
  window.localStorage.setItem("shopai_token", TOKEN);
}

export function authHeader(call: unknown[]) {
  return ((call[1] as RequestInit | undefined)?.headers as Record<string, string> | undefined)?.Authorization;
}
