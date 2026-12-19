import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const config = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      // Ảnh sản phẩm có thể đến từ bất kỳ host nào lưu trong database nên dùng <img> thường.
      "@next/next/no-img-element": "off"
    }
  },
  {
    ignores: [".next/**", "out/**", "node_modules/**", "next-env.d.ts", "coverage/**"]
  }
];

export default config;
