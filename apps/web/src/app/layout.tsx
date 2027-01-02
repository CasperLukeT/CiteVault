import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource/anton/latin-400.css";
import "@fontsource/kalam/latin-700.css";
import "./globals.css";
import "./desk.css";

export const metadata: Metadata = {
  title: "CiteVault · Policy evidence",
  description:
    "Compare policy versions, check the exact row in each document and explore how access affects the answer. A fictional Northstar Labs case study.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
