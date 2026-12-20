import type {
  AuthResponse,
  AuthUser,
  ChatMode,
  ChatResponse,
  ConversationDetail,
  ConversationListResponse,
  ConversationSummary,
  CreateOrderPayload,
  Order,
  Product,
  ProductListResponse,
  ProductQuery
} from "./types";

export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
export const ALL_CATEGORIES = "Tất cả";
const REQUEST_TIMEOUT_MS = 60_000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Lấy câu thông báo dễ đọc từ body lỗi của FastAPI ({"detail": "..."} hoặc danh sách lỗi 422). */
export function errorMessageFrom(body: unknown, status: number): string {
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item) => (item && typeof item === "object" && "msg" in item ? String((item as { msg: unknown }).msg) : ""))
        .filter(Boolean);
      if (messages.length) return messages.join("; ");
    }
  }
  if (status === 429) return "Bạn thao tác hơi nhanh, thử lại sau ít giây nhé.";
  if (status >= 500) return "Máy chủ đang gặp sự cố, thử lại sau nhé.";
  return `Yêu cầu thất bại (mã ${status})`;
}

/**
 * Gộp signal của người gọi với timeout. AbortSignal.any chỉ có từ Safari 17.4,
 * nên tự ghép bằng AbortController khi trình duyệt chưa hỗ trợ.
 */
export function withTimeout(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);
  const forward = () => controller.abort(signal?.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener("abort", forward, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forward);
    }
  };
}

type RequestOptions = RequestInit & { token?: string };

async function request<T>(path: string, { token, ...options }: RequestOptions = {}): Promise<T> {
  const { signal, timedOut, cleanup } = withTimeout(options.signal ?? undefined, REQUEST_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        signal,
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers
        }
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (timedOut()) throw new ApiError("Máy chủ phản hồi quá lâu, thử lại sau nhé.", 0);
      throw new ApiError(`Không kết nối được tới máy chủ (${API_BASE_URL}).`, 0);
    }

    if (response.status === 204) return undefined as T;

    if (!response.ok) {
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        // body không phải JSON
      }
      throw new ApiError(errorMessageFrom(body, response.status), response.status);
    }

    try {
      return (await response.json()) as T;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (timedOut()) throw new ApiError("Máy chủ phản hồi quá lâu, thử lại sau nhé.", 0);
      throw new ApiError("Máy chủ trả về dữ liệu không hợp lệ.", response.status);
    }
  } finally {
    cleanup();
  }
}

export function productQueryString({ search, category, maxPrice, sort }: ProductQuery): string {
  const params = new URLSearchParams();
  if (search?.trim()) params.set("search", search.trim());
  if (category && category !== ALL_CATEGORIES) params.set("category", category);
  if (maxPrice !== undefined) params.set("max_price", String(maxPrice));
  if (sort && sort !== "popular") params.set("sort", sort);
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function getProducts(query: ProductQuery, signal?: AbortSignal) {
  return request<ProductListResponse>(`/api/products${productQueryString(query)}`, { signal });
}

export function getProduct(productId: string, signal?: AbortSignal) {
  return request<Product>(`/api/products/${encodeURIComponent(productId)}`, { signal });
}

/** idempotencyKey: giữ nguyên khi bấm đặt lại sau lỗi mạng để không tạo đơn trùng. */
export function createOrder(payload: CreateOrderPayload, token: string, idempotencyKey?: string) {
  return request<Order>("/api/orders", {
    method: "POST",
    token,
    body: JSON.stringify(payload),
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined
  });
}

export function sendChatMessage(payload: { message: string; mode: ChatMode; conversation_id?: string }, token: string) {
  return request<ChatResponse>("/api/chat", { method: "POST", token, body: JSON.stringify(payload) });
}

export function register(payload: { email: string; password: string; display_name: string }) {
  return request<AuthResponse>("/api/auth/register", { method: "POST", body: JSON.stringify(payload) });
}

export function login(payload: { email: string; password: string }) {
  return request<AuthResponse>("/api/auth/login", { method: "POST", body: JSON.stringify(payload) });
}

export function getMe(token: string, signal?: AbortSignal) {
  return request<AuthUser>("/api/auth/me", { token, signal });
}

export function logoutAll(token: string) {
  return request<void>("/api/auth/logout-all", { method: "POST", token });
}

export function getMeta(signal?: AbortSignal) {
  return request<{ order_max_quantity_per_product: number; order_max_total_quantity: number }>("/api/meta", {
    signal
  });
}

export function listConversations(token: string) {
  return request<ConversationListResponse>("/api/conversations", { token });
}

export function getConversation(conversationId: string, token: string) {
  return request<ConversationDetail>(`/api/conversations/${encodeURIComponent(conversationId)}`, { token });
}

export function updateConversation(conversationId: string, token: string, payload: { title?: string; mode?: ChatMode }) {
  return request<ConversationSummary>(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    method: "PATCH",
    token,
    body: JSON.stringify(payload)
  });
}

export function deleteConversation(conversationId: string, token: string) {
  return request<void>(`/api/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE", token });
}

export function isUnauthorized(error: unknown) {
  return error instanceof ApiError && error.status === 401;
}

export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
