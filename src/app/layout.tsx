import type { Metadata } from "next";
import { FontSizeProvider } from "@/components/font-size-provider";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: "车载推荐 Prompt Studio",
  description: "车载主动推荐服务二阶段 Prompt 调优与多模型横向对比工作台",
};

const FONT_SIZE_INIT_SCRIPT = `(function(){try{var v=localStorage.getItem('car_rec_font_size_v1');if(v==='sm'||v==='md'||v==='lg'||v==='xl'){document.documentElement.dataset.fontSize=v;}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: FONT_SIZE_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem
          disableTransitionOnChange
        >
          <FontSizeProvider>{children}</FontSizeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
