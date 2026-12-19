/** Ảnh Unsplash nhận tham số w: xin đúng cỡ cần hiển thị thay vì ảnh 900px cho thẻ 200px. */
export function sizedImage(url: string, width: number) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "images.unsplash.com") return url;
    parsed.searchParams.set("w", String(width));
    return parsed.toString();
  } catch {
    return url;
  }
}
