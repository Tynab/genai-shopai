"use client";

import { ShoppingCart, Star } from "lucide-react";
import { memo } from "react";
import { formatVnd } from "@/lib/format";
import { sizedImage } from "@/lib/image";
import type { Product } from "@/lib/types";

type ProductCardProps = {
  product: Product;
  onAddToCart: (product: Product) => void;
  onOpen: (product: Product) => void;
};

export function discountPercent(product: Product) {
  return product.original_price && product.original_price > product.price
    ? Math.round((1 - product.price / product.original_price) * 100)
    : 0;
}

export const ProductCard = memo(function ProductCard({ product, onAddToCart, onOpen }: ProductCardProps) {
  const discount = discountPercent(product);
  const outOfStock = product.stock <= 0;

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-brand-orange/40 hover:shadow-md">
      <button
        type="button"
        className="relative block aspect-square bg-slate-100 text-left"
        onClick={() => onOpen(product)}
        aria-label={`Xem chi tiết ${product.name}`}
      >
        <img
          src={sizedImage(product.image_url, 480)}
          alt={product.name}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
        {discount > 0 ? (
          <span className="absolute left-2 top-2 rounded bg-brand-orange px-2 py-1 text-xs font-semibold text-white">
            -{discount}%
          </span>
        ) : null}
        {outOfStock ? (
          <span className="absolute inset-x-0 bottom-0 bg-slate-900/70 py-1 text-center text-xs font-semibold text-white">
            Hết hàng
          </span>
        ) : null}
      </button>

      <div className="flex flex-1 flex-col gap-3 p-3">
        <button
          type="button"
          className="line-clamp-2 min-h-11 text-left text-sm font-semibold leading-5 text-slate-900"
          onClick={() => onOpen(product)}
        >
          {product.name}
        </button>
        <p className="line-clamp-2 text-xs leading-5 text-slate-500">{product.description}</p>

        <div className="mt-auto space-y-2">
          <div className="flex flex-wrap items-end gap-x-2">
            <span className="text-base font-bold text-brand-orange">{formatVnd(product.price)}</span>
            {discount > 0 && product.original_price ? (
              <span className="text-xs text-slate-500 line-through">{formatVnd(product.original_price)}</span>
            ) : null}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden />
              <span className="sr-only">Đánh giá</span>
              {product.rating}
            </span>
            <span>Đã bán {product.sold_count.toLocaleString("vi-VN")}</span>
          </div>

          <button
            type="button"
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-brand-ink px-3 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            onClick={() => onAddToCart(product)}
            disabled={outOfStock}
          >
            <ShoppingCart className="h-4 w-4" />
            {outOfStock ? "Hết hàng" : "Thêm vào giỏ"}
          </button>
        </div>
      </div>
    </article>
  );
});
