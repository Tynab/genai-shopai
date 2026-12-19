const apiOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").origin;
  } catch {
    return "http://localhost:8000";
  }
})();

// Next.js chèn script inline để khởi động trang nên script-src cần 'unsafe-inline' (không dùng nonce
// vì trang được prerender tĩnh). Phần quan trọng là chặn nạp script/kết nối tới nơi khác và chặn nhúng iframe.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: "standalone",
  async headers() {
    const headers = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      // Trình duyệt chỉ áp dụng khi trang chạy qua HTTPS.
      { key: "Strict-Transport-Security", value: "max-age=31536000" }
    ];
    // Dev server của Next cần eval và websocket cho hot reload nên chỉ bật CSP ở bản production.
    if (process.env.NODE_ENV === "production") {
      headers.push({ key: "Content-Security-Policy", value: contentSecurityPolicy });
    }
    return [{ source: "/:path*", headers }];
  }
};

export default nextConfig;
