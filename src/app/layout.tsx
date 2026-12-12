import type { Metadata, Viewport } from "next";
import "@fontsource-variable/space-grotesk/index.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Apollo — Your sound. Your space.",
  description: "A home for your music. Collect your favorite tracks, find your frequency, and make yourself at home.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Apollo",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#090b10",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="apple-touch-icon" href="/apollo-icon.png" />
        <link rel="preload" as="image" href="/orbit-mobile.webp" media="(max-width: 768px)" />
        <link rel="preload" as="image" href="/orbit-desktop.webp" media="(min-width: 769px)" />
      </head>
      <body>
        <main className="app-container">
          {children}
        </main>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js').catch(() => {});
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
