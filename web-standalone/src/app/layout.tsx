import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "daosub Studio — Standalone Browser Subtitle Translator",
  description:
    "Zero-install browser studio for burned-in Chinese subtitle OCR, ad cleaning, glossary locking, and English translation.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="font-sans min-h-screen bg-obsidian-950 text-zinc-100">
        {children}
      </body>
    </html>
  );
}
