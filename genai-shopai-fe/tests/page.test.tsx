import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";
import { TOKEN, USER, jsonResponse, makeProduct, routedFetch, signIn, storeRoutes } from "./fixtures";

const products = [makeProduct()];
// Sinh ngẫu nhiên mỗi lần chạy, không viết cứng trong mã.
const typedPhrase = crypto.randomUUID();

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
  Element.prototype.scrollTo = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("HomePage: đăng nhập", () => {
  it("chưa đăng nhập thì hiện form, không gọi API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<HomePage />);
    expect(await screen.findByRole("heading", { name: /Mua sắm cùng trợ lý AI/ })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("đăng ký xong vào cửa hàng và lưu token", async () => {
    const fetchMock = routedFetch(
      storeRoutes(products, {
        "POST /api/auth/register": (init) => {
          expect(JSON.parse(String(init?.body))).toEqual({
            email: "an@example.com",
            password: typedPhrase,
            display_name: "an"
          });
          return jsonResponse({ access_token: TOKEN, token_type: "bearer", expires_in: 60, user: USER }, 201);
        }
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<HomePage />);

    await userEvent.click(await screen.findByRole("button", { name: "Đăng ký" }));
    await userEvent.type(screen.getByLabelText("Email"), "an@example.com");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), typedPhrase);
    await userEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));

    expect(await screen.findByText("Tai nghe Bluetooth AirBeat S3")).toBeInTheDocument();
    expect(window.localStorage.getItem("shopai_token")).toBe(TOKEN);
    expect(screen.getByText(`${USER.display_name} · ${USER.email}`)).toBeInTheDocument();
  });

  it("đăng ký với mật khẩu ngắn báo lỗi ngay, không gọi API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<HomePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Đăng ký" }));
    await userEvent.type(screen.getByLabelText("Email"), "an@example.com");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), "123");
    await userEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    expect(screen.getByRole("alert")).toHaveTextContent("ít nhất 8 ký tự");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sai mật khẩu hiện thông báo của backend", async () => {
    vi.stubGlobal(
      "fetch",
      routedFetch({ "POST /api/auth/login": () => jsonResponse({ detail: "Email hoặc mật khẩu không đúng." }, 401) })
    );
    render(<HomePage />);
    await userEvent.type(await screen.findByLabelText("Email"), "an@example.com");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), `${typedPhrase}{enter}`);
    expect(await screen.findByRole("alert")).toHaveTextContent("Email hoặc mật khẩu không đúng.");
  });

  it("khôi phục phiên từ token đã lưu", async () => {
    signIn();
    vi.stubGlobal("fetch", routedFetch(storeRoutes(products)));
    render(<HomePage />);
    expect(await screen.findByText("Tai nghe Bluetooth AirBeat S3")).toBeInTheDocument();
  });

  it("token hết hạn thì xóa token và về màn đăng nhập", async () => {
    signIn();
    vi.stubGlobal("fetch", routedFetch({ "GET /api/auth/me": () => jsonResponse({ detail: "hết hạn" }, 401) }));
    render(<HomePage />);
    expect(await screen.findByLabelText("Email")).toBeInTheDocument();
    expect(window.localStorage.getItem("shopai_token")).toBeNull();
  });

  it("mất kết nối thì giữ token và báo kiểm tra máy chủ", async () => {
    signIn();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    render(<HomePage />);
    expect(await screen.findByText(/Không kết nối được tới máy chủ/)).toBeInTheDocument();
    expect(window.localStorage.getItem("shopai_token")).toBe(TOKEN);
  });

  it("API báo 401 giữa chừng thì đưa về màn đăng nhập kèm lời nhắn", async () => {
    signIn();
    vi.stubGlobal(
      "fetch",
      routedFetch(storeRoutes(products, { "GET /api/conversations": () => jsonResponse({ detail: "hết hạn" }, 401) }))
    );
    render(<HomePage />);
    expect(await screen.findByText(/Phiên đăng nhập đã hết hạn/)).toBeInTheDocument();
    expect(window.localStorage.getItem("shopai_token")).toBeNull();
  });

  it("đăng xuất xóa token", async () => {
    signIn();
    vi.stubGlobal("fetch", routedFetch(storeRoutes(products)));
    render(<HomePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Đăng xuất" }));
    await waitFor(() => expect(screen.getByLabelText("Email")).toBeInTheDocument());
    expect(window.localStorage.getItem("shopai_token")).toBeNull();
  });
});
