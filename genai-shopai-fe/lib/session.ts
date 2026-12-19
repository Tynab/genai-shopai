/** Token đăng nhập lưu trong localStorage để giữ phiên khi tải lại trang. */
export const TOKEN_STORAGE_KEY = "shopai_token";

export function loadToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveToken(token: string) {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Trình duyệt chặn localStorage: phiên chỉ sống tới khi tải lại trang.
  }
}

export function clearToken() {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // bỏ qua
  }
}
