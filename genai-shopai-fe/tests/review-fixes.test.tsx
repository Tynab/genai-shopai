// Các lỗi tìm thấy khi review: mỗi test tái hiện đúng một lỗi đã sửa.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";
import { defaultDisplayName } from "@/components/auth-panel";
import { CartDrawer } from "@/components/cart-drawer";
import { ChatWidget } from "@/components/chat-widget";
import { applyOrderLimits, maxQuantity, orderLimits } from "@/lib/cart";
import type { ChatMessage } from "@/lib/types";
import { CART_KEY, TOKEN, USER, jsonResponse, makeProduct, routedFetch, signIn, storeRoutes } from "./fixtures";

const products = [makeProduct()];
// Sinh ngẫu nhiên mỗi lần chạy, không viết cứng trong mã.
const typedPhrase = crypto.randomUUID();
const OTHER_USER = { id: "u2", email: "binh@example.com", display_name: "Bình" };
const OTHER_TOKEN = "token-u2";

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
  Element.prototype.scrollTo = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  applyOrderLimits({ order_max_quantity_per_product: 10, order_max_total_quantity: 30 });
});

function bearer(init: RequestInit | undefined) {
  return (init?.headers as Record<string, string> | undefined)?.Authorization;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("phiên đăng nhập", () => {
  it("lỗi 401 đến muộn của tài khoản cũ không đăng xuất tài khoản mới", async () => {
    signIn();
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    const staleChat = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      routedFetch(
        storeRoutes(products, {
          "GET /api/auth/me": (init) => jsonResponse(bearer(init) === `Bearer ${TOKEN}` ? USER : OTHER_USER),
          "POST /api/chat": () => staleChat.promise,
          "POST /api/auth/login": () =>
            jsonResponse({ access_token: OTHER_TOKEN, token_type: "bearer", expires_in: 60, user: OTHER_USER })
        })
      )
    );
    render(<HomePage />);

    // Tài khoản A gửi tin, máy chủ chưa trả lời thì A đăng xuất và B đăng nhập.
    await userEvent.type(await screen.findByLabelText("Câu hỏi"), "xin chào{enter}");
    await userEvent.click(screen.getByRole("button", { name: "Đăng xuất" }));
    await userEvent.type(await screen.findByLabelText("Email"), OTHER_USER.email);
    await userEvent.type(screen.getByLabelText("Mật khẩu"), `${typedPhrase}{enter}`);
    expect(await screen.findByText(`${OTHER_USER.display_name} · ${OTHER_USER.email}`)).toBeInTheDocument();

    await act(async () => staleChat.resolve(jsonResponse({ detail: "hết hạn" }, 401)));
    expect(screen.getByText(`${OTHER_USER.display_name} · ${OTHER_USER.email}`)).toBeInTheDocument();
    expect(window.localStorage.getItem("shopai_token")).toBe(OTHER_TOKEN);
  });

  it("đăng xuất ở tab khác thì tab này cũng về màn đăng nhập", async () => {
    signIn();
    vi.stubGlobal("fetch", routedFetch(storeRoutes(products)));
    render(<HomePage />);
    await screen.findByText("Tai nghe Bluetooth AirBeat S3");

    window.localStorage.removeItem("shopai_token");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "shopai_token" }));
    });
    expect(await screen.findByText("Bạn đã đăng xuất ở một tab khác.")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });

  it("tự đăng xuất thì xóa giỏ hàng lưu trên máy", async () => {
    signIn();
    window.localStorage.setItem(CART_KEY, JSON.stringify([{ product: products[0], quantity: 1 }]));
    vi.stubGlobal("fetch", routedFetch(storeRoutes(products)));
    render(<HomePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Đăng xuất" }));
    await screen.findByLabelText("Email");
    expect(window.localStorage.getItem(CART_KEY)).toBeNull();
  });

  it("đăng xuất mọi thiết bị gọi API rồi về màn đăng nhập", async () => {
    signIn();
    const fetchMock = routedFetch(
      storeRoutes(products, { "POST /api/auth/logout-all": () => new Response(null, { status: 204 }) })
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<HomePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Đăng xuất mọi thiết bị" }));
    expect(await screen.findByText("Đã đăng xuất khỏi mọi thiết bị.")).toBeInTheDocument();
    expect(window.localStorage.getItem("shopai_token")).toBeNull();
    const call = fetchMock.mock.calls.find((item) => String(item[0]).endsWith("/api/auth/logout-all"));
    expect(bearer(call?.[1])).toBe(`Bearer ${TOKEN}`);
  });
});

describe("đăng ký", () => {
  it("tên mặc định luôn đủ 2 ký tự", () => {
    expect(defaultDisplayName("an@example.com")).toBe("an");
    expect(defaultDisplayName("a@example.com")).toBe("a@example.com");
  });

  it("email một ký tự trước @ vẫn đăng ký được", async () => {
    const fetchMock = routedFetch(
      storeRoutes(products, {
        "POST /api/auth/register": (init) => {
          expect(JSON.parse(String(init?.body)).display_name).toBe("a@example.com");
          return jsonResponse({ access_token: TOKEN, token_type: "bearer", expires_in: 60, user: USER }, 201);
        }
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<HomePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Đăng ký" }));
    await userEvent.type(screen.getByLabelText("Email"), "a@example.com");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), typedPhrase);
    await userEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    expect(await screen.findByText("Tai nghe Bluetooth AirBeat S3")).toBeInTheDocument();
  });

  it("tên hiển thị 1 ký tự báo lỗi tiếng Việt, không gọi API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<HomePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Đăng ký" }));
    await userEvent.type(screen.getByLabelText("Tên hiển thị"), "A");
    await userEvent.type(screen.getByLabelText("Email"), "an@example.com");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), typedPhrase);
    await userEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Tên hiển thị cần ít nhất 2 ký tự.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("chat", () => {
  function chatReply(messages: ChatMessage[], conversationId = "c1") {
    return jsonResponse({
      conversation_id: conversationId,
      conversation_title: "",
      mode: "with_context",
      reply: messages.at(-1)?.content ?? "",
      used_context: true,
      source: "llm",
      messages
    });
  }

  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
  });

  it("cuộc trò chuyện bị xóa ở tab khác thì tin sau mở cuộc trò chuyện mới", async () => {
    let call = 0;
    const fetchMock = routedFetch({
      "GET /api/conversations": () => jsonResponse({ conversations: [] }),
      "POST /api/chat": (init) => {
        call += 1;
        const { message } = JSON.parse(String(init?.body));
        if (call === 2) return jsonResponse({ detail: "Không tìm thấy cuộc trò chuyện." }, 404);
        return chatReply([{ role: "user", content: message }, { role: "assistant", content: `Đáp ${call}` }], `c${call}`);
      }
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ChatWidget token={TOKEN} user={USER} onUnauthorized={vi.fn()} />);

    await userEvent.type(screen.getByLabelText("Câu hỏi"), "một{enter}");
    await screen.findByText("Đáp 1");
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "hai{enter}");
    expect(await screen.findByText("Không tìm thấy cuộc trò chuyện.")).toBeInTheDocument();
    expect(screen.getByLabelText("Câu hỏi")).toHaveValue("hai");
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "{enter}");
    await screen.findByText("Đáp 3");

    const bodies = fetchMock.mock.calls
      .filter((item) => String(item[0]).endsWith("/api/chat"))
      .map((item) => JSON.parse(String(item[1].body)));
    expect(bodies[1].conversation_id).toBe("c1");
    expect(bodies[2].conversation_id).toBeUndefined();
  });

  it("xóa thất bại không xóa cuộc trò chuyện mới đang gõ", async () => {
    const pendingDelete = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      routedFetch({
        "GET /api/conversations": () =>
          jsonResponse({
            conversations: [{ id: "c9", title: "Hỏi tai nghe", mode: "with_context", created_at: "", updated_at: "", message_count: 2 }]
          }),
        "GET /api/conversations/c9": () =>
          jsonResponse({ id: "c9", title: "Hỏi tai nghe", mode: "with_context", messages: [{ role: "assistant", content: "Cũ" }] }),
        "DELETE /api/conversations/c9": () => pendingDelete.promise,
        "POST /api/chat": () => chatReply([{ role: "user", content: "mới" }, { role: "assistant", content: "Trả lời mới" }], "c10")
      })
    );
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    render(<ChatWidget token={TOKEN} user={USER} onUnauthorized={vi.fn()} />);

    await screen.findByRole("option", { name: "Hỏi tai nghe" });
    await userEvent.selectOptions(screen.getByLabelText("Cuộc trò chuyện"), "c9");
    await screen.findByText("Cũ");
    await userEvent.click(screen.getByRole("button", { name: "Xóa cuộc trò chuyện" }));
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "mới{enter}");
    await screen.findByText("Trả lời mới");

    await act(async () => pendingDelete.resolve(jsonResponse({ detail: "Máy chủ gặp lỗi" }, 500)));
    expect(await screen.findByText("Máy chủ gặp lỗi")).toBeInTheDocument();
    expect(screen.getByText("Trả lời mới")).toBeInTheDocument();
  });

  it("bấm lại chế độ đang dùng không làm mất cuộc trò chuyện", async () => {
    vi.stubGlobal(
      "fetch",
      routedFetch({
        "GET /api/conversations": () => jsonResponse({ conversations: [] }),
        "POST /api/chat": () => chatReply([{ role: "user", content: "hi" }, { role: "assistant", content: "ok" }])
      })
    );
    render(<ChatWidget token={TOKEN} user={USER} onUnauthorized={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "hi{enter}");
    await screen.findByText("ok");
    await userEvent.click(screen.getByRole("button", { name: "Nhớ ngữ cảnh" }));
    expect(screen.getByText("ok")).toBeInTheDocument();
  });
});

describe("giỏ hàng", () => {
  function renderDrawer(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubGlobal("fetch", fetchMock);
    const onOrderCreated = vi.fn();
    render(
      <CartDrawer
        open
        token={TOKEN}
        items={[{ product: makeProduct(), quantity: 1 }]}
        onClose={vi.fn()}
        onUpdateQuantity={vi.fn()}
        onRemove={vi.fn()}
        onOrderCreated={onOrderCreated}
      />
    );
    return onOrderCreated;
  }

  async function fillCheckout(phone = "0901234567") {
    await userEvent.type(screen.getByLabelText("Họ tên"), "Nguyễn An");
    await userEvent.type(screen.getByLabelText("Số điện thoại"), phone);
    await userEvent.type(screen.getByLabelText("Địa chỉ"), "12 Lê Lợi, Đà Nẵng");
  }

  it("lỗi máy chủ rồi sửa thông tin vẫn dùng mã chống gửi trùng cũ", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ detail: "Máy chủ gặp lỗi" }, 500))
      .mockResolvedValueOnce(jsonResponse({ detail: "Đơn OD1004 đã được tạo từ lần gửi trước." }, 409));
    renderDrawer(fetchMock);
    await fillCheckout();
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Máy chủ gặp lỗi");
    await userEvent.type(screen.getByLabelText("Địa chỉ"), " (cổng sau)");
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("OD1004");
    const keys = fetchMock.mock.calls.map((call) => call[1].headers["Idempotency-Key"]);
    expect(keys[1]).toBe(keys[0]);
  });

  it("lỗi chắc chắn chưa tạo đơn (409) thì lần sau dùng mã mới", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ detail: "Sản phẩm đã hết hàng" }, 409))
      .mockResolvedValueOnce(jsonResponse({ id: "OD1005", items: [] }, 201));
    const onOrderCreated = renderDrawer(fetchMock);
    await fillCheckout();
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));
    await screen.findByRole("alert");
    await userEvent.type(screen.getByLabelText("Địa chỉ"), " (cổng sau)");
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));
    await waitFor(() => expect(onOrderCreated).toHaveBeenCalled());
    const keys = fetchMock.mock.calls.map((call) => call[1].headers["Idempotency-Key"]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("khóa cuộn trang phía sau khi giỏ đang mở", () => {
    vi.stubGlobal("fetch", vi.fn());
    const props = {
      token: TOKEN,
      items: [],
      onClose: vi.fn(),
      onUpdateQuantity: vi.fn(),
      onRemove: vi.fn(),
      onOrderCreated: vi.fn()
    };
    const { rerender } = render(<CartDrawer open {...props} />);
    expect(document.body.style.overflow).toBe("hidden");
    rerender(<CartDrawer open={false} {...props} />);
    expect(document.body.style.overflow).toBe("");
  });

  it("giới hạn số lượng lấy theo cấu hình máy chủ", () => {
    applyOrderLimits({ order_max_quantity_per_product: 2, order_max_total_quantity: 5 });
    expect(orderLimits).toEqual({ perProduct: 2, total: 5 });
    expect(maxQuantity(makeProduct({ stock: 9 }))).toBe(2);
  });

  it("cửa hàng áp dụng giới hạn từ /api/meta", async () => {
    signIn();
    window.localStorage.setItem(
      CART_KEY,
      JSON.stringify([{ product: makeProduct({ stock: 9 }), quantity: 4 }])
    );
    vi.stubGlobal(
      "fetch",
      routedFetch(
        storeRoutes([makeProduct({ stock: 9 })], {
          "GET /api/meta": () => jsonResponse({ order_max_quantity_per_product: 10, order_max_total_quantity: 3 }),
          "GET /api/products/p001": () => jsonResponse(makeProduct({ stock: 9 }))
        })
      )
    );
    render(<HomePage />);
    await screen.findAllByText("Tai nghe Bluetooth AirBeat S3");
    await waitFor(() => expect(orderLimits.total).toBe(3));
    await userEvent.click(screen.getAllByRole("button", { name: /Mở giỏ hàng/ })[0]);
    expect(await screen.findByText(/Mỗi đơn tối đa 3 sản phẩm, giỏ đang có 4/)).toBeInTheDocument();
  });

  it("mở giỏ thì cập nhật giá mới; sửa giỏ thì ẩn thông báo", async () => {
    signIn();
    window.localStorage.setItem(CART_KEY, JSON.stringify([{ product: makeProduct({ price: 459000 }), quantity: 1 }]));
    vi.stubGlobal(
      "fetch",
      routedFetch(
        storeRoutes([makeProduct({ price: 459000 })], {
          "GET /api/products": () => jsonResponse({ products: [], categories: ["Tất cả"] }),
          "GET /api/products/p001": () => jsonResponse(makeProduct({ price: 399000 }))
        })
      )
    );
    render(<HomePage />);
    await screen.findByText(/Không có sản phẩm|Không tìm thấy/);
    await userEvent.click(screen.getAllByRole("button", { name: /Mở giỏ hàng/ })[0]);
    expect(await screen.findByText(/cập nhật theo giá và tồn kho mới/)).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(/399\.000/);
    fireEvent.click(screen.getByRole("button", { name: "Tăng số lượng Tai nghe Bluetooth AirBeat S3" }));
    await waitFor(() => expect(screen.queryByText(/cập nhật theo giá và tồn kho mới/)).not.toBeInTheDocument());
  });
});
