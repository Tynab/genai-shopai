"use client";

import { Bot, MessageCircle, Plus, Send, Trash2, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  deleteConversation,
  errorText,
  getConversation,
  isUnauthorized,
  listConversations,
  sendChatMessage
} from "@/lib/api";
import type { AuthUser, ChatMessage, ChatMode, ConversationSummary } from "@/lib/types";

export const STARTER_PROMPTS = [
  "Tôi muốn mua tai nghe dưới 500k",
  "Cái màu đen còn hàng không?",
  "Kiểm tra đơn OD1001",
  "Chính sách đổi trả thế nào?"
];

const MAX_MESSAGE_LENGTH = 2000;

const GREETINGS: Record<ChatMode, string> = {
  with_context:
    "Chào bạn, mình có thể tư vấn sản phẩm, tra đơn hàng và hỗ trợ chính sách của ShopAI. Mình đang nhớ ngữ cảnh, bạn có thể hỏi nối tiếp như 'cái đó' hoặc 'màu đen'.",
  without_context:
    "Mình đang ở chế độ không nhớ ngữ cảnh: mỗi câu hỏi được xử lý độc lập, nhưng vẫn được lưu để bạn xem lại."
};

type DisplayMessage = ChatMessage & { error?: boolean };

type ChatWidgetProps = {
  token: string;
  user: AuthUser;
  onUnauthorized: () => void;
};

const greeting = (mode: ChatMode): DisplayMessage[] => [{ role: "assistant", content: GREETINGS[mode] }];

export function ChatWidget({ token, user, onUnauthorized }: ChatWidgetProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ChatMode>("with_context");
  const [conversationId, setConversationId] = useState<string>();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [messages, setMessages] = useState<DisplayMessage[]>(greeting("with_context"));
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  // Chỉ đưa focus khi người dùng tự mở/đóng, không phải khi tự mở lúc tải trang.
  const focusOnToggle = useRef(false);
  // Bỏ qua câu trả lời đến muộn sau khi người dùng đã đổi chế độ hoặc mở cuộc trò chuyện khác.
  const sessionRef = useRef(0);

  const handleError = useCallback(
    (error: unknown, fallback: string) => {
      if (isUnauthorized(error)) {
        onUnauthorized();
        return null;
      }
      return errorText(error, fallback);
    },
    [onUnauthorized]
  );

  const refreshConversations = useCallback(async () => {
    try {
      const response = await listConversations(token);
      setConversations(response.conversations);
    } catch (error) {
      handleError(error, "");
    }
  }, [token, handleError]);

  // Mở sẵn trên màn hình rộng; trên điện thoại khung chat sẽ che hết trang nên để người dùng tự mở.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- kích thước màn hình chỉ biết được sau khi mount
    if (window.matchMedia("(min-width: 1024px)").matches) setOpen(true);
  }, []);

  useEffect(() => {
    let active = true;
    listConversations(token)
      .then((response) => {
        if (active) setConversations(response.conversations);
      })
      .catch((error) => {
        if (active) handleError(error, "");
      });
    return () => {
      active = false;
    };
  }, [token, handleError]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading, open]);

  useEffect(() => {
    if (!focusOnToggle.current) return;
    focusOnToggle.current = false;
    if (open) inputRef.current?.focus();
    else launcherRef.current?.focus();
  }, [open]);

  function toggle(next: boolean) {
    focusOnToggle.current = true;
    setOpen(next);
  }

  function startNewChat(nextMode: ChatMode = mode) {
    sessionRef.current += 1;
    setMode(nextMode);
    setConversationId(undefined);
    setLoading(false);
    setHistoryLoading(false);
    setUsingFallback(false);
    setMessages(greeting(nextMode));
    setInput("");
  }

  async function submitMessage(message: string) {
    const trimmed = message.trim();
    if (!trimmed || loading || historyLoading) return;

    const session = sessionRef.current;
    // Trên điện thoại, focus lại ô nhập sau khi bấm câu gợi ý sẽ bật bàn phím ảo không cần thiết.
    const refocus = document.activeElement === inputRef.current;
    setMessages((current) => [...current, { role: "user", content: trimmed }]);
    setInput("");
    setLoading(true);

    try {
      const response = await sendChatMessage({ message: trimmed, mode, conversation_id: conversationId }, token);
      if (session !== sessionRef.current) return;
      setConversationId(response.conversation_id);
      setUsingFallback(response.source === "fallback");
      setMessages(response.messages.length ? response.messages : [{ role: "assistant", content: response.reply }]);
      void refreshConversations();
    } catch (error) {
      if (session !== sessionRef.current) return;
      const text = handleError(error, "Không gửi được tin nhắn, thử lại nhé.");
      if (text === null) return;
      // Cuộc trò chuyện đã bị xóa ở nơi khác (404) hoặc đã đầy (409): tin nhắn sau sẽ mở cuộc trò chuyện mới
      // thay vì lỗi mãi với mã cũ.
      if (error instanceof ApiError && (error.status === 404 || error.status === 409) && conversationId) {
        setConversationId(undefined);
        void refreshConversations();
      }
      setMessages((current) => [...current, { role: "assistant", content: text, error: true }]);
      // Gửi lỗi thì trả lại chữ vào ô nhập để khỏi gõ lại.
      setInput((current) => current || trimmed);
    } finally {
      if (session === sessionRef.current) {
        setLoading(false);
        if (refocus) inputRef.current?.focus();
      }
    }
  }

  async function openConversation(nextId: string) {
    if (!nextId) {
      startNewChat();
      return;
    }
    sessionRef.current += 1;
    const session = sessionRef.current;
    setHistoryLoading(true);
    setLoading(false);
    try {
      const conversation = await getConversation(nextId, token);
      if (session !== sessionRef.current) return;
      setConversationId(conversation.id);
      setMode(conversation.mode);
      setUsingFallback(false);
      setMessages(conversation.messages.length ? conversation.messages : greeting(conversation.mode));
    } catch (error) {
      if (session !== sessionRef.current) return;
      const text = handleError(error, "Không tải được cuộc trò chuyện.");
      if (text === null) return;
      setConversationId(undefined);
      setMessages([{ role: "assistant", content: text, error: true }]);
      void refreshConversations();
    } finally {
      if (session === sessionRef.current) setHistoryLoading(false);
    }
  }

  async function removeCurrentConversation() {
    if (!conversationId) return;
    const current = conversations.find((item) => item.id === conversationId);
    if (!window.confirm(`Xóa cuộc trò chuyện "${current?.title ?? "này"}"? Không khôi phục lại được.`)) return;

    const deletingId = conversationId;
    startNewChat();
    const session = sessionRef.current;
    try {
      await deleteConversation(deletingId, token);
    } catch (error) {
      const text = handleError(error, "Không xóa được cuộc trò chuyện.");
      // Thêm lỗi vào cuối, không xóa cuộc trò chuyện mới người dùng có thể đã bắt đầu gõ trong lúc chờ.
      if (text !== null && session === sessionRef.current) {
        setMessages((current) => [...current, { role: "assistant", content: text, error: true }]);
      }
    }
    void refreshConversations();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitMessage(input);
  }

  function switchMode(nextMode: ChatMode) {
    // Bấm lại chế độ đang dùng thì giữ nguyên cuộc trò chuyện; muốn mở mới thì dùng nút "+".
    if (nextMode === mode) return;
    startNewChat(nextMode);
  }

  if (!open) {
    return (
      <button
        ref={launcherRef}
        type="button"
        className="fixed bottom-5 right-5 z-30 inline-flex h-14 w-14 items-center justify-center rounded-full bg-brand-orange text-white shadow-panel transition hover:bg-brand-orange-dark"
        onClick={() => toggle(true)}
        aria-label="Mở chat hỗ trợ"
      >
        <MessageCircle className="h-6 w-6" />
      </button>
    );
  }

  const busy = loading || historyLoading;

  return (
    <section
      aria-label="Chat hỗ trợ khách hàng"
      onKeyDown={(event) => {
        if (event.key === "Escape") toggle(false);
      }}
      className="fixed bottom-4 right-4 z-30 flex h-[min(680px,calc(100dvh-32px))] w-[min(420px,calc(100vw-32px))] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel"
    >
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 bg-brand-ink px-4 text-white">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-md bg-white/10">
            <Bot className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold">ShopAI CSKH</h2>
            <p className="truncate text-xs text-slate-300">
              {user.display_name} · {mode === "with_context" ? "Nhớ ngữ cảnh" : "Không nhớ ngữ cảnh"}
              {usingFallback ? " · bot dự phòng" : ""}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="rounded-md p-2 text-slate-300 hover:bg-white/10 hover:text-white"
          onClick={() => toggle(false)}
          aria-label="Đóng chat"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-slate-200 p-3" role="group" aria-label="Chế độ chat">
        {(["with_context", "without_context"] as const).map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={mode === item}
            className={`h-9 rounded-md text-sm font-semibold ${
              mode === item ? "bg-brand-orange text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
            onClick={() => switchMode(item)}
          >
            {item === "with_context" ? "Nhớ ngữ cảnh" : "Không nhớ"}
          </button>
        ))}
      </div>

      <div className="flex shrink-0 gap-2 border-b border-slate-200 p-3">
        <label className="sr-only" htmlFor="chat-history">
          Cuộc trò chuyện
        </label>
        <select
          id="chat-history"
          className="h-10 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-3 text-sm outline-none focus:border-brand-orange disabled:bg-slate-100"
          value={conversationId ?? ""}
          onChange={(event) => void openConversation(event.target.value)}
          disabled={historyLoading}
        >
          <option value="">Cuộc trò chuyện mới</option>
          {conversations.map((conversation) => (
            <option key={conversation.id} value={conversation.id}>
              {conversation.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="grid h-10 w-10 place-items-center rounded-md border border-slate-200 text-slate-700 hover:border-brand-orange hover:text-brand-orange"
          onClick={() => startNewChat()}
          aria-label="Tạo cuộc trò chuyện mới"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          className="grid h-10 w-10 place-items-center rounded-md border border-slate-200 text-slate-700 hover:border-rose-300 hover:text-rose-600 disabled:bg-slate-100 disabled:text-slate-300"
          onClick={() => void removeCurrentConversation()}
          disabled={!conversationId || busy}
          aria-label="Xóa cuộc trò chuyện"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      <div
        ref={listRef}
        className="scrollbar-thin flex-1 space-y-3 overflow-y-auto bg-slate-50 px-4 py-4"
        role="log"
        aria-live="polite"
      >
        {messages.map((message, index) => (
          <div key={`${message.role}-${index}`} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[82%] whitespace-pre-line break-words rounded-lg px-3 py-2 text-sm leading-6 ${
                message.role === "user"
                  ? "bg-brand-orange text-white"
                  : message.error
                    ? "border border-rose-200 bg-rose-50 text-rose-700"
                    : "border border-slate-200 bg-white text-slate-800"
              }`}
            >
              {message.content}
            </div>
          </div>
        ))}
        {busy ? (
          <div className="flex justify-start">
            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-500">
              {historyLoading ? "Đang tải lịch sử..." : "Đang trả lời..."}
            </div>
          </div>
        ) : null}
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white p-3">
        <div className="mb-3 flex gap-2 overflow-x-auto">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              type="button"
              key={prompt}
              className="h-8 shrink-0 rounded-md border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:border-brand-orange hover:text-brand-orange disabled:opacity-50"
              onClick={() => void submitMessage(prompt)}
              disabled={busy}
            >
              {prompt}
            </button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="chat-input">
            Câu hỏi
          </label>
          <input
            id="chat-input"
            ref={inputRef}
            className="h-11 min-w-0 flex-1 rounded-md border border-slate-200 px-3 text-base outline-none focus:border-brand-orange sm:text-sm"
            value={input}
            maxLength={MAX_MESSAGE_LENGTH}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Nhập câu hỏi..."
            autoComplete="off"
          />
          <button
            type="submit"
            className="grid h-11 w-11 place-items-center rounded-md bg-brand-ink text-white hover:bg-slate-700 disabled:bg-slate-300"
            disabled={busy || !input.trim()}
            aria-label="Gửi"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </section>
  );
}
