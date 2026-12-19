"use client";

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center bg-brand-soft px-4">
      <div className="max-w-md rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-bold text-slate-900">Có lỗi xảy ra</h1>
        <p className="mt-2 text-sm text-slate-600">Trang gặp sự cố ngoài ý muốn. Bạn thử tải lại nhé.</p>
        <button
          type="button"
          className="mt-4 h-10 rounded-md bg-brand-orange px-4 text-sm font-bold text-white hover:bg-brand-orange-dark"
          onClick={reset}
        >
          Thử lại
        </button>
      </div>
    </main>
  );
}
