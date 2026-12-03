import type { Metadata } from "next";

import "@/app/globals.css";

export const metadata: Metadata = {
  title: "Навигатор по курсам Академии",
  description:
    "Навигатор по курсам Академии структурной типологии: подберёт программу под вашу ситуацию и ответит на вопросы о сроках и оплате.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
