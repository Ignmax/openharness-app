import React from "react";
import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "@/components/bots/bots.css";
import "./screens.css";
import "./connectors.css";
import { lang } from "@/lib/i18n";
import { loadState } from "@/lib/store";
import { UI_BOOT } from "@/lib/ui-boot";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "OpenHarness",
  description: "A local AI agent app that runs on your computer.",
  manifest: "/assets/manifest.webmanifest",
  appleWebApp: { capable: true, title: "OpenHarness" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#EDF1F6" },
    { media: "(prefers-color-scheme: dark)", color: "#12151A" },
  ],
};

// Imported only in development, so it is not part of the built app.
const ReviewOverlay = process.env.NODE_ENV === "development" ? React.lazy(() => import("@/components/dev/ReviewOverlay").then((m) => ({ default: m.ReviewOverlay }))) : null;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  loadState(); // sets the language
  return (
    // suppressHydrationWarning: the boot script sets the theme vars on <html> before React hydrates.
    <html lang={lang()} className={`${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: UI_BOOT }} />
      </head>
      <body className="antialiased">
        {children}
        {ReviewOverlay && <ReviewOverlay />}
      </body>
    </html>
  );
}
