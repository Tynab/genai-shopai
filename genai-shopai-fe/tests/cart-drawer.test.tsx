import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CartDrawer } from "@/components/cart-drawer";
import { jsonResponse, makeProduct } from "./fixtures";

afterEach(() => vi.unstubAllGlobals());

function renderDrawer(onOrderCreated = vi.fn()) {
  render(
    <CartDrawer
      open
      token="tok"
      items={[{ product: makeProduct(), quantity: 2 }]}
      onClose={vi.fn()}
      onUpdateQuantity={vi.fn()}
      onRemove={vi.fn()}
      onOrderCreated={onOrderCreated}
    />
  );
  return onOrderCreated;
}

describe("CartDrawer", () => {
  it("không gửi đơn khi form chưa hợp lệ", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderDrawer();
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));
    expect(screen.getByText(/Số điện thoại không hợp lệ/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gửi đơn với số điện thoại đã chuẩn hóa", async () => {
    const order = { id: "OD1004", status: "Chờ xác nhận", total_amount: 918000, items: [] };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(order, 201));
    vi.stubGlobal("fetch", fetchMock);
    const onOrderCreated = renderDrawer();

    await userEvent.type(screen.getByLabelText("Họ tên"), "Nguyễn An");
    await userEvent.type(screen.getByLabelText("Số điện thoại"), "0901 234 567");
    await userEvent.type(screen.getByLabelText("Địa chỉ"), "12 Lê Lợi, Đà Nẵng");
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));

    expect(onOrderCreated).toHaveBeenCalledWith(order, [{ product_id: "p001", quantity: 2 }]);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer tok");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({
      customer_name: "Nguyễn An",
      phone: "0901234567",
      address: "12 Lê Lợi, Đà Nẵng",
      items: [{ product_id: "p001", quantity: 2 }]
    });
  });

  it("hiện lỗi từ backend", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ detail: "Sản phẩm A chỉ còn 1 sản phẩm" }, 409)));
    const onOrderCreated = renderDrawer();
    await userEvent.type(screen.getByLabelText("Họ tên"), "Nguyễn An");
    await userEvent.type(screen.getByLabelText("Số điện thoại"), "0901234567");
    await userEvent.type(screen.getByLabelText("Địa chỉ"), "12 Lê Lợi, Đà Nẵng");
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sản phẩm A chỉ còn 1 sản phẩm");
    expect(onOrderCreated).not.toHaveBeenCalled();
  });

  it("khóa nút tăng khi đạt tồn kho", () => {
    render(
      <CartDrawer
        open
        token="tok"
        items={[{ product: makeProduct({ stock: 2 }), quantity: 2 }]}
        onClose={vi.fn()}
        onUpdateQuantity={vi.fn()}
        onRemove={vi.fn()}
        onOrderCreated={vi.fn()}
      />
    );
    expect(screen.getByRole("button", { name: /Tăng số lượng/ })).toBeDisabled();
  });

  it("token hết hạn thì báo trang chính đưa về màn đăng nhập", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ detail: "Phiên đăng nhập đã hết hạn" }, 401)));
    const onUnauthorized = vi.fn();
    render(
      <CartDrawer
        open
        token="tok"
        items={[{ product: makeProduct(), quantity: 1 }]}
        onClose={vi.fn()}
        onUpdateQuantity={vi.fn()}
        onRemove={vi.fn()}
        onOrderCreated={vi.fn()}
        onUnauthorized={onUnauthorized}
      />
    );
    await userEvent.type(screen.getByLabelText("Họ tên"), "Nguyễn An");
    await userEvent.type(screen.getByLabelText("Số điện thoại"), "0901234567");
    await userEvent.type(screen.getByLabelText("Địa chỉ"), "12 Lê Lợi, Đà Nẵng");
    await userEvent.click(screen.getByRole("button", { name: "Đặt hàng" }));
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  });
});
