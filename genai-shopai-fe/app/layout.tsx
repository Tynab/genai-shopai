import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GenAI ShopAI",
  description: "Demo sàn thương mại điện tử có trợ lý AI chăm sóc khách hàng, lưu lịch sử chat theo tài khoản."
};

export const viewport: Viewport = {
  themeColor: "#c93a1d"
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
