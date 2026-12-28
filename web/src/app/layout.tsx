import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "daosub Studio — Hard-coded Chinese Subtitle Translator",
  description:
    "OCR, ad cleaning, glossary-locked & context-aware English subtitle studio for Chinese video series.",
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
