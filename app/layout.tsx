import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Big Bang Theory",
  description: "搜索《生活大爆炸》台词，定位视频片段",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
