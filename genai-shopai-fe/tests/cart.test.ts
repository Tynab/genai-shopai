import { describe, expect, it } from "vitest";
import {
  addItem,
  cartQuantity,
  cartTotal,
  loadCart,
  refreshItems,
  removeItem,
  saveCart,
  setQuantity,
  validateCheckout
} from "@/lib/cart";
import { makeProduct } from "./fixtures";

describe("cart", () => {
  it("cộng dồn nhưng không vượt tồn kho", () => {
    const product = makeProduct({ stock: 2 });
    let items = addItem([], product);
    items = addItem(items, product);
    items = addItem(items, product);
    expect(items).toEqual([{ product, quantity: 2 }]);
    expect(cartQuantity(items)).toBe(2);
    expect(cartTotal(items)).toBe(918000);
  });

  it("không thêm sản phẩm hết hàng", () => {
    expect(addItem([], makeProduct({ stock: 0 }))).toEqual([]);
  });

  it("đặt số lượng 0 thì xóa khỏi giỏ", () => {
    const items = addItem([], makeProduct());
    expect(setQuantity(items, "p001", 0)).toEqual([]);
    expect(setQuantity(items, "p001", 50)[0].quantity).toBe(3);
    expect(removeItem(items, "p001")).toEqual([]);
  });

  it("cập nhật giá và tồn kho mới", () => {
    const items = [{ product: makeProduct({ stock: 5 }), quantity: 4 }];
    const refreshed = refreshItems(items, [makeProduct({ stock: 2, price: 400000 })]);
    expect(refreshed).toEqual([{ product: makeProduct({ stock: 2, price: 400000 }), quantity: 2 }]);
    expect(refreshItems(items, [makeProduct({ stock: 0 })])).toEqual([]);
    expect(refreshItems(items, [])).toEqual(items);
  });

  it("lưu và đọc lại từ localStorage, bỏ dữ liệu hỏng", () => {
    const items = addItem([], makeProduct());
    saveCart("u1", items);
    expect(loadCart("u1")).toEqual(items);
    window.localStorage.setItem("shopai.cart.v2.u1", "{hỏng");
    expect(loadCart("u1")).toEqual([]);
    window.localStorage.setItem("shopai.cart.v2.u1", JSON.stringify([{ quantity: 1 }]));
    expect(loadCart("u1")).toEqual([]);
  });

  it("mỗi tài khoản một giỏ riêng", () => {
    saveCart("u1", addItem([], makeProduct()));
    expect(loadCart("u2")).toEqual([]);
    expect(loadCart("u1")).toHaveLength(1);
  });

  it("kiểm tra form đặt hàng", () => {
    expect(validateCheckout({ customerName: "A", phone: "123", address: "ngắn" })).toEqual({
      customerName: expect.any(String),
      phone: expect.any(String),
      address: expect.any(String)
    });
    expect(validateCheckout({ customerName: "Nguyễn An", phone: "0901 234 567", address: "12 Lê Lợi, Đà Nẵng" })).toEqual(
      {}
    );
  });
});
