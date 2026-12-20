"use client";

import { Filter, RotateCcw, Search, ShoppingCart, SlidersHorizontal, Sparkles, Truck, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthPanel } from "@/components/auth-panel";
import { CartDrawer } from "@/components/cart-drawer";
import { ChatWidget } from "@/components/chat-widget";
import { ProductCard } from "@/components/product-card";
import { ProductDialog } from "@/components/product-dialog";
import { ALL_CATEGORIES, ApiError, errorText, getMeta, getProduct, getProducts } from "@/lib/api";
import {
  addItem,
  applyOrderLimits,
  cartStorageKey,
  cartQuantity,
  cartTotal,
  loadCart,
  refreshItems,
  removeItem,
  removeOrdered,
  saveCart,
  setQuantity
} from "@/lib/cart";
import { formatVnd } from "@/lib/format";
import type { AuthUser, CartItem, CreateOrderPayload, Order, Product, ProductSort } from "@/lib/types";

type Preset = { label: string; search: string; maxPrice?: number; sort?: ProductSort };

const PRESETS: Preset[] = [
  { label: "Tai nghe dưới 500k", search: "tai nghe", maxPrice: 500_000 },
  { label: "Đồ đi làm", search: "đi làm" },
  { label: "Bán chạy", search: "", sort: "popular" },
  { label: "Dưới 200k", search: "", maxPrice: 200_000, sort: "price_asc" }
];

const SEARCH_DEBOUNCE_MS = 300;

const SORT_OPTIONS: { value: ProductSort; label: string }[] = [
  { value: "popular", label: "Bán chạy" },
  { value: "rating", label: "Đánh giá cao" },
  { value: "price_asc", label: "Giá thấp đến cao" },
  { value: "price_desc", label: "Giá cao đến thấp" }
];

type StoreProps = {
  token: string;
  user: AuthUser;
  onLogout: () => void;
  onLogoutAll?: () => Promise<void>;
  /** Gọi kèm token của request bị 401, để trang bỏ qua lỗi đến muộn của phiên cũ. */
  onUnauthorized: (token: string) => void;
};

export function Store({ token, user, onLogout, onLogoutAll, onUnauthorized }: StoreProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<string[]>([ALL_CATEGORIES]);
  // searchInput là chữ đang gõ; search là từ khóa đã áp dụng (sau debounce hoặc ngay khi chọn chip).
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const searchTimer = useRef<number | undefined>(undefined);
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [maxPrice, setMaxPrice] = useState<number>();
  const [sort, setSort] = useState<ProductSort>("popular");
  const [activePreset, setActivePreset] = useState<string>();
  const [cartOpen, setCartOpen] = useState(false);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [cartLoaded, setCartLoaded] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [lastOrder, setLastOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [cartNotice, setCartNotice] = useState("");
  const handleUnauthorized = useCallback(() => onUnauthorized(token), [onUnauthorized, token]);

  // Giới hạn số lượng mỗi đơn lấy từ backend, để giỏ hàng khớp cấu hình máy chủ.
  const [, setLimitsVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    getMeta(controller.signal)
      .then((meta) => {
        applyOrderLimits(meta);
        setLimitsVersion((version) => version + 1);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // Giỏ hàng lưu trong localStorage để không mất khi tải lại trang.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- đọc localStorage chỉ làm được sau khi mount
    setCartItems(loadCart(user.id));
    setCartLoaded(true);
  }, [user.id]);

  useEffect(() => {
    if (cartLoaded) saveCart(user.id, cartItems);
  }, [cartItems, cartLoaded, user.id]);

  // Đồng bộ giỏ giữa các tab đang mở.
  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key === cartStorageKey(user.id)) setCartItems(loadCart(user.id));
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [user.id]);

  useEffect(() => () => window.clearTimeout(searchTimer.current), []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- trạng thái tải đi cùng request
    setLoading(true);
    setError("");

    getProducts({ search, category, maxPrice, sort }, controller.signal)
      .then((response) => {
        setProducts(response.products);
        setCategories(response.categories);
        setCartItems((current) => refreshItems(current, response.products));
      })
      .catch((loadError) => {
        if (controller.signal.aborted) return;
        setError(errorText(loadError, "Không tải được sản phẩm"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [search, category, maxPrice, sort, reloadKey]);

  const handleAddToCart = useCallback((product: Product) => {
    setCartItems((current) => addItem(current, product));
    setCartOpen(true);
  }, []);

  function applySearchNow(value: string) {
    window.clearTimeout(searchTimer.current);
    setSearchInput(value);
    setSearch(value);
  }

  function handleSearchInput(value: string) {
    setSearchInput(value);
    setActivePreset(undefined);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => setSearch(value), SEARCH_DEBOUNCE_MS);
  }

  function applyPreset(preset: Preset) {
    if (activePreset === preset.label) {
      clearFilters();
      return;
    }
    setActivePreset(preset.label);
    applySearchNow(preset.search);
    setMaxPrice(preset.maxPrice);
    setSort(preset.sort ?? "popular");
    setCategory(ALL_CATEGORIES);
  }

  function clearFilters() {
    setActivePreset(undefined);
    applySearchNow("");
    setMaxPrice(undefined);
    setSort("popular");
    setCategory(ALL_CATEGORIES);
  }

  function handleOrderCreated(order: Order, ordered: CreateOrderPayload["items"]) {
    setLastOrder(order);
    setCartNotice("");
    setCartItems((current) => removeOrdered(current, ordered));
    // Tải lại để thấy tồn kho mới sau khi đặt.
    setReloadKey((key) => key + 1);
  }

  // Lấy lại từng sản phẩm trong giỏ (giá, tồn kho) để giỏ không giữ dữ liệu cũ.
  async function refreshCartFromServer() {
    if (!cartItems.length) return;
    const results = await Promise.allSettled(cartItems.map((item) => getProduct(item.product.id)));
    const fresh: Product[] = [];
    const removed: string[] = [];
    results.forEach((result, index) => {
      if (result.status === "fulfilled") fresh.push(result.value);
      else if (result.reason instanceof ApiError && result.reason.status === 404) removed.push(cartItems[index].product.id);
    });
    setCartItems((current) => {
      const next = refreshItems(current, fresh, removed);
      if (next !== current) setCartNotice("Giỏ hàng vừa được cập nhật theo giá và tồn kho mới, bạn kiểm tra lại trước khi đặt.");
      return next;
    });
  }

  // Backend báo hết hàng / sản phẩm không còn: cập nhật giỏ và tải lại danh sách.
  async function handleStockChanged() {
    await refreshCartFromServer();
    setReloadKey((key) => key + 1);
  }

  function openCart() {
    setCartOpen(true);
    void refreshCartFromServer();
  }

  const quantity = cartQuantity(cartItems);
  // Khi hộp thoại hoặc giỏ hàng mở, phần còn lại của trang không nhận focus hay click.
  const overlayOpen = cartOpen || selectedProduct !== null;
  const hasFilters = Boolean(searchInput || maxPrice !== undefined || category !== ALL_CATEGORIES || sort !== "popular");

  return (
    <main className="min-h-screen bg-brand-soft pb-24">
      <header inert={overlayOpen} className="sticky top-0 z-20 border-b border-orange-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase text-brand-orange">GenAI ShopAI</p>
              <h1 className="text-2xl font-extrabold text-slate-950">Mua sắm cùng trợ lý AI</h1>
            </div>
            <button
              type="button"
              className="relative inline-flex h-11 w-11 items-center justify-center rounded-md bg-brand-ink text-white lg:hidden"
              onClick={openCart}
              aria-label={`Mở giỏ hàng (${quantity} sản phẩm)`}
            >
              <ShoppingCart className="h-5 w-5" />
              {quantity > 0 ? (
                <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-brand-orange px-1 text-xs font-bold">
                  {quantity}
                </span>
              ) : null}
            </button>
          </div>

          <div className="flex flex-1 flex-col gap-3 lg:max-w-3xl lg:flex-row">
            <label className="relative flex-1">
              <span className="sr-only">Tìm sản phẩm</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                className="h-11 w-full rounded-md border border-slate-200 bg-slate-50 pl-10 pr-3 text-base outline-none focus:border-brand-orange focus:bg-white sm:text-sm"
                value={searchInput}
                maxLength={100}
                onChange={(event) => handleSearchInput(event.target.value)}
                placeholder="Tìm tai nghe, balo, mỹ phẩm..."
              />
            </label>
            <button
              type="button"
              className="hidden h-11 items-center justify-center gap-2 rounded-md bg-brand-ink px-4 text-sm font-bold text-white hover:bg-slate-700 lg:inline-flex"
              onClick={openCart}
            >
              <ShoppingCart className="h-4 w-4" />
              Giỏ hàng ({quantity})
            </button>
          </div>
        </div>
      </header>

      <section inert={overlayOpen} className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[1.3fr_0.7fr] lg:items-center">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 rounded-md bg-orange-50 px-3 py-2 text-sm font-semibold text-brand-orange">
              <Sparkles className="h-4 w-4" />
              AI hỗ trợ tư vấn và chăm sóc khách hàng
            </div>
            <h2 className="max-w-3xl text-3xl font-extrabold leading-tight text-slate-950 md:text-4xl">
              Marketplace mini để demo chatbot bán hàng có nhớ ngữ cảnh.
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
              Hỏi bot về sản phẩm, giá, tồn kho, chính sách và đơn hàng của bạn. Đổi chế độ trong khung chat để thấy khác
              biệt giữa tư vấn có ngữ cảnh và không có ngữ cảnh. Mọi cuộc trò chuyện được lưu theo tài khoản.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset.label}
                  aria-pressed={activePreset === preset.label}
                  className={`rounded-md border px-3 py-2 text-sm font-semibold ${
                    activePreset === preset.label
                      ? "border-brand-orange bg-orange-50 text-brand-orange"
                      : "border-slate-200 bg-white text-slate-700 hover:border-brand-orange hover:text-brand-orange"
                  }`}
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <AuthPanel user={user} onAuthenticated={() => undefined} onLogout={onLogout} onLogoutAll={onLogoutAll} />
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm text-slate-500">Sản phẩm đang hiển thị</p>
              <p className="mt-2 text-2xl font-extrabold text-slate-950">{loading ? "…" : products.length}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm text-slate-500">Giá trị giỏ</p>
              <p className="mt-2 text-2xl font-extrabold text-slate-950">{formatVnd(cartTotal(cartItems))}</p>
            </div>
            <div className="col-span-2 flex items-center gap-3 rounded-lg border border-teal-100 bg-teal-50 p-4">
              <Truck className="h-6 w-6 shrink-0 text-brand-teal" />
              <p className="text-sm font-semibold leading-6 text-teal-900">Đơn từ 499.000đ được miễn phí vận chuyển tiêu chuẩn.</p>
            </div>
          </div>
        </div>
      </section>

      <section inert={overlayOpen} className="mx-auto max-w-7xl px-4 py-6">
        {lastOrder ? (
          <div
            role="status"
            className="mb-5 flex flex-col gap-3 rounded-lg border border-teal-200 bg-teal-50 p-4 md:flex-row md:items-center md:justify-between"
          >
            <div>
              <p className="text-sm font-bold text-teal-900">
                Đã tạo đơn {lastOrder.id}, tổng {formatVnd(lastOrder.total_amount)}
              </p>
              <p className="mt-1 text-sm text-teal-800">
                Trạng thái: {lastOrder.status}. Bạn có thể hỏi bot: &quot;Kiểm tra đơn {lastOrder.id}&quot;.
              </p>
            </div>
            <button
              type="button"
              className="self-start rounded-md p-2 text-teal-700 hover:bg-teal-100 md:self-auto"
              onClick={() => setLastOrder(null)}
              aria-label="Ẩn thông báo đơn hàng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        <div className="mb-5 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-bold text-slate-500">
              <Filter className="h-4 w-4" />
              Danh mục
            </p>
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {categories.map((item) => (
                <button
                  type="button"
                  key={item}
                  aria-pressed={category === item}
                  className={`h-9 shrink-0 rounded-md px-3 text-sm font-semibold ${
                    category === item
                      ? "bg-brand-orange text-white"
                      : "border border-slate-200 bg-white text-slate-700 hover:border-brand-orange hover:text-brand-orange"
                  }`}
                  onClick={() => setCategory(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasFilters ? (
              <button
                type="button"
                className="inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm font-semibold text-slate-600 hover:bg-white"
                onClick={clearFilters}
              >
                <RotateCcw className="h-4 w-4" />
                Bỏ lọc
              </button>
            ) : null}
            <label className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-500">
              <SlidersHorizontal className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">Sắp xếp:</span>
              <select
                className="bg-transparent font-semibold text-slate-700 outline-none"
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value as ProductSort);
                  setActivePreset(undefined);
                }}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {maxPrice !== undefined ? (
          <p className="mb-4 text-sm text-slate-600">Đang lọc giá tối đa {formatVnd(maxPrice)}.</p>
        ) : null}

        {error ? (
          <div className="flex flex-col gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 sm:flex-row sm:items-center sm:justify-between">
            <span>{error}</span>
            <button
              type="button"
              className="self-start rounded-md border border-rose-200 bg-white px-3 py-2 font-semibold hover:bg-rose-100"
              onClick={() => setReloadKey((key) => key + 1)}
            >
              Thử lại
            </button>
          </div>
        ) : loading && !products.length ? (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-busy="true">
            {Array.from({ length: 10 }).map((_, index) => (
              <div key={index} className="h-80 animate-pulse rounded-lg bg-white" />
            ))}
          </div>
        ) : products.length ? (
          <div
            className={`grid grid-cols-2 gap-4 transition-opacity md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 ${loading ? "opacity-60" : ""}`}
            aria-busy={loading}
          >
            {products.map((product) => (
              <ProductCard key={product.id} product={product} onAddToCart={handleAddToCart} onOpen={setSelectedProduct} />
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Không có sản phẩm phù hợp.{" "}
            <button type="button" className="font-semibold text-brand-orange hover:underline" onClick={clearFilters}>
              Xem tất cả sản phẩm
            </button>
          </div>
        )}
      </section>

      {selectedProduct ? (
        <ProductDialog
          product={selectedProduct}
          onClose={() => setSelectedProduct(null)}
          onAddToCart={(product) => {
            handleAddToCart(product);
            setSelectedProduct(null);
          }}
        />
      ) : null}

      <CartDrawer
        open={cartOpen}
        token={token}
        onUnauthorized={handleUnauthorized}
        items={cartItems}
        onClose={() => setCartOpen(false)}
        onUpdateQuantity={(productId, nextQuantity) => {
          setCartNotice("");
          setCartItems((current) => setQuantity(current, productId, nextQuantity));
        }}
        onRemove={(productId) => {
          setCartNotice("");
          setCartItems((current) => removeItem(current, productId));
        }}
        onOrderCreated={handleOrderCreated}
        onStockChanged={() => void handleStockChanged()}
        notice={cartNotice}
      />
      <div inert={overlayOpen}>
        <ChatWidget token={token} user={user} onUnauthorized={handleUnauthorized} />
      </div>
    </main>
  );
}
