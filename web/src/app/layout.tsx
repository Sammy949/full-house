import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Geist, Geist_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { Providers } from "./providers";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Full House", template: "%s · Full House" },
  description: "Everyone pays their own seat. The venue gets paid when it's a full house.",
};

export const viewport: Viewport = { themeColor: "#140c0e", width: "device-width", initialScale: 1, viewportFit: "cover" };

// Page-view analytics, only where both values are set (the production deployment). Local dev, previews and forks
// send nothing. Values live in the host's environment, never in the repo.
const analytics =
  process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL && process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID
    ? { src: process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL, id: process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID }
    : null;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
      <body>
        <Providers>{children}</Providers>
        {analytics && <Script src={analytics.src} data-website-id={analytics.id} strategy="afterInteractive" />}
      </body>
    </html>
  );
}
