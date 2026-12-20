"use client";

import { Bot, BookOpen, History, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthPanel } from "@/components/auth-panel";
import { Store } from "@/components/store";
import { getMe, isUnauthorized, logoutAll } from "@/lib/api";
import { clearCart } from "@/lib/cart";
import { TOKEN_STORAGE_KEY, clearToken, loadToken, saveToken } from "@/lib/session";
import type { AuthResponse, AuthUser } from "@/lib/types";

type Session = { token: string; user: AuthUser };

const FEATURES = [
  { icon: ShieldCheck, title: "Tài khoản", text: "Đăng ký hoặc đăng nhập bằng email." },
  { icon: History, title: "Lịch sử chat", text: "Mỗi tài khoản có cuộc trò chuyện và ngữ cảnh riêng." },
  { icon: BookOpen, title: "LangChain", text: "Bot trả lời từ catalog, chính sách và đơn của bạn." }
];

export default function HomePage() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  // Token của phiên hiện tại, để bỏ qua lỗi 401 đến muộn từ một phiên đã đăng xuất.
  const tokenRef = useRef<string | null>(null);

  const applySession = useCallback((next: Session | null) => {
    tokenRef.current = next?.token ?? null;
    setSession(next);
  }, []);

  useEffect(() => {
    const token = loadToken();
    if (!token) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- đọc localStorage chỉ làm được sau khi mount
      setReady(true);
      return;
    }
    const controller = new AbortController();
    getMe(token, controller.signal)
      .then((user) => applySession({ token, user }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        // Chỉ xóa token khi máy chủ nói token không còn hợp lệ; mất mạng thì giữ để thử lại sau.
        if (isUnauthorized(error)) clearToken();
        else setNotice("Không kết nối được tới máy chủ. Bạn kiểm tra backend rồi tải lại trang nhé.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setReady(true);
      });
    return () => controller.abort();
  }, [applySession]);

  // Đồng bộ đăng nhập/đăng xuất giữa các tab: tab khác đổi token thì tab này theo.
  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key !== TOKEN_STORAGE_KEY && event.key !== null) return;
      const token = loadToken();
      if (token === tokenRef.current) return;
      if (!token) {
        applySession(null);
        setNotice("Bạn đã đăng xuất ở một tab khác.");
        return;
      }
      getMe(token)
        .then((user) => {
          if (loadToken() === token) applySession({ token, user });
        })
        .catch(() => {
          if (loadToken() === token) applySession(null);
        });
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [applySession]);

  const handleAuthenticated = useCallback(
    (response: AuthResponse) => {
      saveToken(response.access_token);
      setNotice("");
      applySession({ token: response.access_token, user: response.user });
    },
    [applySession]
  );

  const handleLogout = useCallback(() => {
    // Tự đăng xuất thì xóa luôn giỏ hàng lưu trên máy này (máy có thể dùng chung).
    if (session) clearCart(session.user.id);
    clearToken();
    applySession(null);
  }, [session, applySession]);

  const handleLogoutAll = useCallback(async () => {
    if (!session) return;
    await logoutAll(session.token);
    handleLogout();
    setNotice("Đã đăng xuất khỏi mọi thiết bị.");
  }, [session, handleLogout]);

  // Chỉ đăng xuất khi lỗi 401 thuộc phiên đang mở; phản hồi muộn của phiên cũ thì bỏ qua.
  const handleUnauthorized = useCallback(
    (token: string) => {
      if (token !== tokenRef.current) return;
      clearToken();
      applySession(null);
      setNotice("Phiên đăng nhập đã hết hạn, bạn đăng nhập lại nhé.");
    },
    [applySession]
  );

  if (!ready) {
    return (
      <main className="grid min-h-screen place-items-center bg-brand-soft px-4">
        <div
          role="status"
          className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4 text-sm font-bold text-slate-700 shadow-sm"
        >
          <Bot className="h-5 w-5 text-brand-orange" />
          Đang kiểm tra phiên đăng nhập...
        </div>
      </main>
    );
  }

  if (session) {
    return (
      <Store
        key={session.user.id}
        token={session.token}
        user={session.user}
        onLogout={handleLogout}
        onLogoutAll={handleLogoutAll}
        onUnauthorized={handleUnauthorized}
      />
    );
  }

  return (
    <main className="min-h-screen bg-brand-soft">
      <section className="mx-auto grid min-h-screen max-w-6xl gap-8 px-4 py-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
        <div>
          <div className="mb-5 inline-flex items-center gap-2 rounded-md bg-orange-50 px-3 py-2 text-sm font-bold text-brand-orange">
            <Bot className="h-4 w-4" />
            GenAI ShopAI
          </div>
          <h1 className="max-w-3xl text-4xl font-extrabold leading-tight text-slate-950 md:text-5xl">
            Mua sắm cùng trợ lý AI nhớ ngữ cảnh.
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-600">
            Đăng nhập để xem sản phẩm, đặt hàng và trò chuyện với trợ lý. Mỗi cuộc trò chuyện được lưu theo tài khoản để
            bạn mở lại và hỏi tiếp.
          </p>
          <ul className="mt-6 grid max-w-2xl gap-3 sm:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="flex items-center gap-2 text-sm font-bold text-slate-950">
                  <Icon className="h-4 w-4 text-brand-orange" />
                  {title}
                </p>
                <p className="mt-1 text-sm leading-5 text-slate-500">{text}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="mx-auto w-full max-w-md space-y-3">
          {notice ? (
            <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {notice}
            </p>
          ) : null}
          <AuthPanel user={null} onAuthenticated={handleAuthenticated} onLogout={handleLogout} />
        </div>
      </section>
    </main>
  );
}
