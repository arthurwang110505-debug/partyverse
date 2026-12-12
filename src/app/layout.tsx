import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ChristmasProvider } from "@/providers/ChristmasContext";
import { GAMES } from "@/constants/games";
import "./globals.css";

/**
 * Inter, self-hosted as a single variable WOFF2 (weights 100–900, latin).
 *
 * This used to be `Inter` from `next/font/google` with seven static weights,
 * which (a) made `next build` fail outright whenever fonts.googleapis.com was
 * unreachable — including in CI — and (b) shipped seven files instead of one.
 */
const inter = localFont({
  src: "../../public/fonts/InterVariable-latin.woff2",
  variable: "--font-sans",
  display: "swap",
  weight: "100 900",
  style: "normal",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const title = `PARTYVERSE — 一間房，${GAMES.length} 款遊戲，聖誕派對開玩`;
const description =
  `多人派對遊戲平台。一支手機就能開場：電視當主畫面，或直接用手機主持，和朋友即時同樂。${GAMES.length} 款派對遊戲（含環遊世界猜猜看與聖誕限定特企）全部可玩，掃 QR 立刻開局。`;

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: title,
    template: "%s — PARTYVERSE",
  },
  description,
  applicationName: "PARTYVERSE",
  keywords: ["派對遊戲", "多人遊戲", "party game", "multiplayer", "bomb countdown", "破冰遊戲", "跟著做", "反應遊戲", "你畫我猜"],
  openGraph: {
    type: "website",
    url: siteUrl,
    siteName: "PARTYVERSE",
    title,
    description,
    locale: "zh_HANT",
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
  robots: {
    index: true,
    follow: true,
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: "#050508",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  // Lock page zoom so a stray double-tap / pinch can't blow the layout apart
  // mid-game. NOTE: this only blocks *browser* zoom (pinch). It does NOT stop
  // Android's system "Font size" / "Display size" setting — that's OS-level and
  // the WebView always honours it. iOS Safari respects this; modern Android
  // Chrome mostly ignores `user-scalable=no` for accessibility, so on Android
  // the resilient layout (dvh, scrollable modals, break-word) is what really
  // keeps things from breaking when a player enlarges their system font.
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  // On Android (Chrome/WebView) the soft keyboard overlays the layout viewport
  // by default, so a `position: fixed; bottom` dock — and the input/submit
  // button just above it — slide *under* the keyboard and become untappable.
  // `resizes-content` shrinks the layout (and thus `100dvh`) to sit above the
  // keyboard, which is exactly what a bottom-docked game controller needs.
  // iOS ignores this (it already resizes the visual viewport) so it's safe.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant" className={`${inter.variable} christmas-mode`}>
      <body className="min-h-screen bg-ink text-white antialiased">
        <ChristmasProvider>{children}</ChristmasProvider>
      </body>
    </html>
  );
}
