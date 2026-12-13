import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { I18nProvider } from "@/components/i18n-provider";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "ListenFeed",
  description: "An endless feed of English listening questions.",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

function preconnectOrigins(): string[] {
  const candidates = [
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
    process.env.NEXT_PUBLIC_FEED_BASE_URL,
    process.env.NEXT_PUBLIC_API_BASE_URL,
  ];
  const origins = new Set<string>();
  for (const value of candidates) {
    if (!value || !/^https?:\/\//.test(value)) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // Ignore invalid env value.
    }
  }
  return [...origins];
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const origins = preconnectOrigins();
  return (
    <html lang="en">
      <head>
        {origins.map((origin) => (
          <link key={`preconnect-${origin}`} rel="preconnect" href={origin} crossOrigin="anonymous" />
        ))}
        {origins.map((origin) => (
          <link key={`dns-${origin}`} rel="dns-prefetch" href={origin} />
        ))}
      </head>
      <body className={geist.variable}>
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}
