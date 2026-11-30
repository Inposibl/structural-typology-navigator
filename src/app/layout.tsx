import type { Metadata } from "next";

import "@/app/globals.css";

export const metadata: Metadata = {
  title: "Навигатор",
  description:
    "Навигатор Академии структурной типологии: подберёт курс и ответит на вопросы о программе, сроках и оплате.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
