import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createOrder, deleteConversation, errorMessageFrom, getMe, getProducts, isUnauthorized, productQueryString } from "@/lib/api";
import { jsonResponse } from "./fixtures";

afterEach(() => vi.unstubAllGlobals());

describe("errorMessageFrom", () => {
  it("dùng detail dạng chuỗi", () => {
    expect(errorMessageFrom({ detail: "Không tìm thấy sản phẩm" }, 404)).toBe("Không tìm thấy sản phẩm");
  });

  it("gộp danh sách lỗi 422 của FastAPI", () => {
    expect(errorMessageFrom({ detail: [{ msg: "a" }, { msg: "b" }] }, 422)).toBe("a; b");
  });

  it("có câu mặc định cho 429 và 5xx", () => {
    expect(errorMessageFrom(null, 429)).toContain("thử lại");
    expect(errorMessageFrom("<html>", 502)).toContain("Máy chủ");
    expect(errorMessageFrom({}, 400)).toBe("Yêu cầu thất bại (mã 400)");
  });
});

describe("productQueryString", () => {
  it("bỏ tham số mặc định", () => {
    expect(productQueryString({ search: "  ", category: "Tất cả", sort: "popular" })).toBe("");
  });

  it("đổi tên tham số theo API", () => {
    expect(productQueryString({ search: " tai nghe ", category: "Điện tử", maxPrice: 500000, sort: "price_asc" })).toBe(
      "?search=tai+nghe&category=%C4%90i%E1%BB%87n+t%E1%BB%AD&max_price=500000&sort=price_asc"
    );
  });
});

describe("request", () => {
  it("ném ApiError với thông báo từ backend", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ detail: "Sản phẩm X chỉ còn 1 sản phẩm" }, 409)));
    const error = await createOrder({ customer_name: "A", phone: "0901234567", address: "x", items: [] }, "tok").catch(
      (caught) => caught
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe("Sản phẩm X chỉ còn 1 sản phẩm");
    expect(error.status).toBe(409);
  });

  it("báo lỗi kết nối dễ hiểu", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(getProducts({})).rejects.toThrow("Không kết nối được tới máy chủ");
  });

  it("chỉ gửi Content-Type khi có body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ products: [], categories: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await getProducts({});
    expect(fetchMock.mock.calls[0][1].headers).toEqual({});
  });

  it("gửi Bearer token cho API cần đăng nhập", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "u1", email: "a@b.co", display_name: "A" }));
    vi.stubGlobal("fetch", fetchMock);
    await getMe("tok");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer tok" });
  });

  it("nhận 204 không có body khi xóa", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(deleteConversation("c1", "tok")).resolves.toBeUndefined();
  });

  it("nhận ra lỗi 401", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ detail: "Phiên đăng nhập hết hạn" }, 401)));
    const error = await getMe("tok").catch((caught) => caught);
    expect(isUnauthorized(error)).toBe(true);
    expect(isUnauthorized(new Error("x"))).toBe(false);
  });
});
