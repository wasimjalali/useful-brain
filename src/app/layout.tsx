import type { Metadata } from "next";
import { Geist_Mono, Newsreader } from "next/font/google";

import { ThemeSync } from "@/ui/theme-sync";
import { THEME_INIT_SCRIPT } from "@/lib/theme-init";

import "./globals.css";

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

// The wordmark's serif, one static cut: it only ever draws the product name, at 17px Medium. The variable file with
// its optical-size axis is 129 KB; this one is 23 KB.
const newsreader = Newsreader({
  subsets: ["latin"],
  weight: "500",
  variable: "--font-newsreader",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Useful Brain",
  description:
    "Private company knowledge grounded in evidence the operator can inspect.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`h-full antialiased ${geistMono.variable} ${newsreader.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <ThemeSync />
        {children}
      </body>
    </html>
  );
}
