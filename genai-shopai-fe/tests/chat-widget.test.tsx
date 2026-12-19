import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatWidget } from "@/components/chat-widget";
import type { ChatMessage } from "@/lib/types";
import { TOKEN, USER, authHeader, jsonResponse, routedFetch } from "./fixtures";

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  );
  Element.prototype.scrollTo = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

function chatReply(messages: ChatMessage[], conversationId = "c1", source = "fallback", mode = "with_context") {
  return jsonResponse({
    conversation_id: conversationId,
    conversation_title: messages[0]?.content ?? "",
    mode,
    reply: messages.at(-1)?.content ?? "",
    used_context: mode === "with_context",
    source,
    messages
  });
}

function renderWidget(onUnauthorized = vi.fn()) {
  render(<ChatWidget token={TOKEN} user={USER} onUnauthorized={onUnauthorized} />);
  return onUnauthorized;
}

describe("ChatWidget", () => {
  it("gửi tin kèm token và giữ conversation_id cho câu hỏi tiếp theo", async () => {
    const history: ChatMessage[] = [];
    const fetchMock = routedFetch({
      "GET /api/conversations": () => jsonResponse({ conversations: [] }),
      "POST /api/chat": (init) => {
        const { message } = JSON.parse(String(init?.body));
        history.push({ role: "user", content: message }, { role: "assistant", content: `Trả lời: ${message}` });
        return chatReply([...history]);
      }
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWidget();

    await userEvent.type(screen.getByLabelText("Câu hỏi"), "tai nghe dưới 500k{enter}");
    expect(await screen.findByText("Trả lời: tai nghe dưới 500k")).toBeInTheDocument();
    expect(screen.getByText(/bot dự phòng/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cái màu đen còn hàng không?" }));
    expect(await screen.findByText("Trả lời: Cái màu đen còn hàng không?")).toBeInTheDocument();
    const chatCalls = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith("/api/chat"));
    expect(JSON.parse(chatCalls[1][1].body)).toMatchObject({ conversation_id: "c1", mode: "with_context" });
    expect(authHeader(chatCalls[0])).toBe(`Bearer ${TOKEN}`);
  });

  it("mở lại cuộc trò chuyện cũ và xóa sau khi xác nhận", async () => {
    let conversations = [
      { id: "c9", title: "Hỏi tai nghe", mode: "without_context", created_at: "", updated_at: "", message_count: 2 }
    ];
    const fetchMock = routedFetch({
      "GET /api/conversations": () => jsonResponse({ conversations }),
      "GET /api/conversations/c9": () =>
        jsonResponse({
          ...conversations[0],
          messages: [
            { role: "user", content: "tai nghe" },
            { role: "assistant", content: "AirBeat 459.000đ" }
          ]
        }),
      "DELETE /api/conversations/c9": () => {
        conversations = [];
        return new Response(null, { status: 204 });
      }
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    renderWidget();

    await screen.findByRole("option", { name: "Hỏi tai nghe" });
    await userEvent.selectOptions(screen.getByLabelText("Cuộc trò chuyện"), "c9");
    expect(await screen.findByText("AirBeat 459.000đ")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Không nhớ" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByRole("button", { name: "Xóa cuộc trò chuyện" }));
    await waitFor(() => expect(screen.queryByRole("option", { name: "Hỏi tai nghe" })).not.toBeInTheDocument());
    expect(screen.queryByText("AirBeat 459.000đ")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === "DELETE")).toBe(true);
  });

  it("không xóa khi người dùng bấm hủy", async () => {
    const fetchMock = routedFetch({
      "GET /api/conversations": () => jsonResponse({ conversations: [] }),
      "POST /api/chat": () => chatReply([{ role: "user", content: "hi" }, { role: "assistant", content: "ok" }])
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
    renderWidget();
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "hi{enter}");
    await screen.findByText("ok");
    await userEvent.click(screen.getByRole("button", { name: "Xóa cuộc trò chuyện" }));
    expect(screen.getByText("ok")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === "DELETE")).toBe(false);
  });

  it("đổi chế độ thì bắt đầu hội thoại mới và bỏ nhãn bot dự phòng", async () => {
    const fetchMock = routedFetch({
      "GET /api/conversations": () => jsonResponse({ conversations: [] }),
      "POST /api/chat": () => chatReply([{ role: "user", content: "xin chào" }, { role: "assistant", content: "ok" }])
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWidget();
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "xin chào{enter}");
    await screen.findByText("ok");

    await userEvent.click(screen.getByRole("button", { name: "Không nhớ" }));
    expect(screen.queryByText("ok")).not.toBeInTheDocument();
    expect(screen.queryByText(/bot dự phòng/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "xin chào{enter}");
    await screen.findByText("ok");
    const chatCalls = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith("/api/chat"));
    expect(JSON.parse(chatCalls[1][1].body)).toEqual({ message: "xin chào", mode: "without_context" });
  });

  it("hiện lỗi dễ đọc và trả lại chữ vào ô nhập", async () => {
    vi.stubGlobal(
      "fetch",
      routedFetch({
        "GET /api/conversations": () => jsonResponse({ conversations: [] }),
        "POST /api/chat": () => jsonResponse({ detail: "Bạn gửi tin nhắn hơi nhanh" }, 429)
      })
    );
    renderWidget();
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "xin chào{enter}");
    expect(await screen.findByText("Bạn gửi tin nhắn hơi nhanh")).toBeInTheDocument();
    expect(screen.getByLabelText("Câu hỏi")).toHaveValue("xin chào");
  });

  it("token hết hạn thì gọi onUnauthorized", async () => {
    vi.stubGlobal("fetch", routedFetch({ "GET /api/conversations": () => jsonResponse({ detail: "hết hạn" }, 401) }));
    const onUnauthorized = renderWidget();
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  });

  it("đóng sẵn trên màn hình nhỏ; mở thì focus ô nhập, Esc trả focus về nút mở", async () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
    vi.stubGlobal("fetch", routedFetch({ "GET /api/conversations": () => jsonResponse({ conversations: [] }) }));
    renderWidget();
    await userEvent.click(screen.getByRole("button", { name: "Mở chat hỗ trợ" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Câu hỏi"));
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Mở chat hỗ trợ" }));
  });
});
