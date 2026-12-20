"use client";

import { LogIn, LogOut, ShieldCheck, UserPlus } from "lucide-react";
import { FormEvent, useState } from "react";
import { errorText, login, register } from "@/lib/api";
import type { AuthResponse, AuthUser } from "@/lib/types";

type AuthPanelProps = {
  user: AuthUser | null;
  onAuthenticated: (response: AuthResponse) => void;
  onLogout: () => void;
  /** Đăng xuất khỏi mọi thiết bị (thu hồi mọi token đã cấp). */
  onLogoutAll?: () => Promise<void>;
};

export const MIN_PASSWORD_LENGTH = 8;
const MIN_DISPLAY_NAME_LENGTH = 2;

/** Tên hiển thị mặc định khi bỏ trống: phần trước @ (nếu đủ dài), không thì cả email. */
export function defaultDisplayName(email: string) {
  const local = email.split("@")[0].trim();
  return (local.length >= MIN_DISPLAY_NAME_LENGTH ? local : email).slice(0, 80);
}
const FIELD_CLASS =
  "h-10 w-full rounded-md border border-slate-200 px-3 text-base outline-none focus:border-brand-orange sm:text-sm";

export function AuthPanel({ user, onAuthenticated, onLogout, onLogoutAll }: AuthPanelProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function switchMode(next: "login" | "register") {
    setMode(next);
    setError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError("Nhập email và mật khẩu.");
      return;
    }
    if (mode === "register" && password.length < MIN_PASSWORD_LENGTH) {
      setError(`Mật khẩu cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`);
      return;
    }
    const cleanName = displayName.trim();
    if (mode === "register" && cleanName && cleanName.length < MIN_DISPLAY_NAME_LENGTH) {
      setError(`Tên hiển thị cần ít nhất ${MIN_DISPLAY_NAME_LENGTH} ký tự.`);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response =
        mode === "register"
          ? await register({
              email: cleanEmail,
              password,
              display_name: cleanName || defaultDisplayName(cleanEmail)
            })
          : await login({ email: cleanEmail, password });
      setPassword("");
      onAuthenticated(response);
    } catch (authError) {
      setError(errorText(authError, mode === "register" ? "Không tạo được tài khoản." : "Không đăng nhập được."));
    } finally {
      setLoading(false);
    }
  }

  async function handleLogoutAll() {
    if (!onLogoutAll || loading) return;
    setLoading(true);
    setError("");
    try {
      await onLogoutAll();
    } catch (logoutError) {
      setError(errorText(logoutError, "Không đăng xuất được các thiết bị khác."));
      setLoading(false);
    }
  }

  if (user) {
    return (
      <section className="rounded-lg border border-teal-100 bg-teal-50 p-4" aria-label="Tài khoản">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-bold text-teal-900">
              <ShieldCheck className="h-4 w-4" />
              Lịch sử chat lưu theo tài khoản
            </p>
            <p className="mt-1 truncate text-sm text-teal-800">
              {user.display_name} · {user.email}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <button
              type="button"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-200 bg-white px-3 text-sm font-bold text-teal-800 hover:bg-teal-100"
              onClick={onLogout}
            >
              <LogOut className="h-4 w-4" />
              Đăng xuất
            </button>
            {onLogoutAll ? (
              <button
                type="button"
                className="text-xs font-semibold text-teal-700 underline-offset-2 hover:underline disabled:text-slate-400"
                onClick={() => void handleLogoutAll()}
                disabled={loading}
              >
                Đăng xuất mọi thiết bị
              </button>
            ) : null}
          </div>
        </div>
        {error ? (
          <p role="alert" className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm" aria-label="Đăng nhập hoặc đăng ký">
      <div className="mb-4 flex gap-2" role="group" aria-label="Chọn đăng nhập hoặc đăng ký">
        <button
          type="button"
          aria-pressed={mode === "login"}
          className={`inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-md text-sm font-bold ${
            mode === "login" ? "bg-brand-ink text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
          }`}
          onClick={() => switchMode("login")}
        >
          <LogIn className="h-4 w-4" />
          Đăng nhập
        </button>
        <button
          type="button"
          aria-pressed={mode === "register"}
          className={`inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-md text-sm font-bold ${
            mode === "register" ? "bg-brand-orange text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
          }`}
          onClick={() => switchMode("register")}
        >
          <UserPlus className="h-4 w-4" />
          Đăng ký
        </button>
      </div>

      <form className="space-y-3" onSubmit={handleSubmit} noValidate>
        {mode === "register" ? (
          <div>
            <label htmlFor="auth-name" className="mb-1 block text-xs font-semibold text-slate-600">
              Tên hiển thị
            </label>
            <input
              id="auth-name"
              className={FIELD_CLASS}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              autoComplete="nickname"
              maxLength={80}
              placeholder="Không bắt buộc"
            />
          </div>
        ) : null}
        <div>
          <label htmlFor="auth-email" className="mb-1 block text-xs font-semibold text-slate-600">
            Email
          </label>
          <input
            id="auth-email"
            className={FIELD_CLASS}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="email"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
          />
        </div>
        <div>
          <label htmlFor="auth-password" className="mb-1 block text-xs font-semibold text-slate-600">
            Mật khẩu
          </label>
          <input
            id="auth-password"
            className={FIELD_CLASS}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            maxLength={128}
            aria-describedby={mode === "register" ? "auth-password-hint" : undefined}
          />
          {mode === "register" ? (
            <p id="auth-password-hint" className="mt-1 text-xs text-slate-500">
              Ít nhất {MIN_PASSWORD_LENGTH} ký tự.
            </p>
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          className="h-10 w-full rounded-md bg-brand-orange text-sm font-bold text-white hover:bg-brand-orange-dark disabled:bg-slate-300"
          disabled={loading}
        >
          {loading ? "Đang xử lý..." : mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}
        </button>
      </form>
    </section>
  );
}
