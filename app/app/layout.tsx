import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans, IBM_Plex_Sans_Arabic, Space_Grotesk } from "next/font/google";
import "./globals.css";

// Fonts are downloaded at build time and served by the app itself (no request to Google from the browser).
const display = Space_Grotesk({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-display" });
const body = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-body" });
const arabic = IBM_Plex_Sans_Arabic({ subsets: ["arabic"], weight: ["400", "500", "600", "700"], variable: "--font-arabic" });

export const metadata: Metadata = {
  title: "Electronics — online store (demo)",
  description: "A made-up UAE electronics store with Sam, its AI assistant.",
};

export const viewport: Viewport = {
  themeColor: "#F5F0E8",
  colorScheme: "light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`h-full antialiased ${display.variable} ${body.variable} ${arabic.variable}`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
