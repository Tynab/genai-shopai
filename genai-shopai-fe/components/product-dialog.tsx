"use client";

import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { formatVnd } from "@/lib/format";
import { sizedImage } from "@/lib/image";
import type { Product } from "@/lib/types";
import { useModal } from "@/lib/use-modal";

type ProductDialogProps = {
  product: Product;
  onClose: () => void;
  onAddToCart: (product: Product) => void;
};

export function ProductDialog({ product, onClose, onAddToCart }: ProductDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  useModal(dialogRef, true, onClose, closeRef);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const outOfStock = product.stock <= 0;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 px-4 py-8" onClick={onClose}>
      <article
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-dialog-title"
        className="grid max-h-[90dvh] w-full max-w-4xl overflow-hidden rounded-lg bg-white shadow-panel md:grid-cols-2"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="max-h-[40vh] bg-slate-100 md:max-h-none md:min-h-80">
          <img src={sizedImage(product.image_url, 900)} alt={product.name} className="h-full w-full object-cover" />
        </div>
        <div className="flex max-h-[50vh] flex-col overflow-y-auto p-6 md:max-h-[90dvh]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-brand-orange">{product.category}</p>
              <h3 id="product-dialog-title" className="mt-2 text-2xl font-extrabold leading-tight text-slate-950">
                {product.name}
              </h3>
            </div>
            <button
              ref={closeRef}
              type="button"
              className="rounded-md p-2 text-slate-500 hover:bg-slate-100"
              onClick={onClose}
              aria-label="Đóng chi tiết sản phẩm"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <p className="mt-4 text-3xl font-extrabold text-brand-orange">{formatVnd(product.price)}</p>
          <p className="mt-4 text-sm leading-6 text-slate-600">{product.description}</p>

          <dl className="mt-5 grid grid-cols-3 gap-3">
            <div className="rounded-md bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Đánh giá</dt>
              <dd className="mt-1 font-bold text-slate-900">{product.rating}/5</dd>
            </div>
            <div className="rounded-md bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Đã bán</dt>
              <dd className="mt-1 font-bold text-slate-900">{product.sold_count.toLocaleString("vi-VN")}</dd>
            </div>
            <div className="rounded-md bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Tồn kho</dt>
              <dd className="mt-1 font-bold text-slate-900">{product.stock}</dd>
            </div>
          </dl>

          {product.variants.length ? (
            <div className="mt-5">
              <p className="text-sm font-bold text-slate-900">Màu sắc / phiên bản</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {product.variants.map((variant) => (
                  <span key={variant} className="rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-700">
                    {variant}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <button
            type="button"
            className="mt-6 h-12 shrink-0 rounded-md bg-brand-orange px-4 text-sm font-bold text-white hover:bg-brand-orange-dark disabled:cursor-not-allowed disabled:bg-slate-300 md:mt-auto"
            onClick={() => onAddToCart(product)}
            disabled={outOfStock}
          >
            {outOfStock ? "Hết hàng" : "Thêm vào giỏ"}
          </button>
        </div>
      </article>
    </div>
  );
}
