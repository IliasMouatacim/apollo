import type { Metadata, Viewport } from "next";
import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource-variable/unbounded/index.css";
import "@fontsource-variable/playfair-display/wght-italic.css";
import "@fontsource-variable/inter-tight/index.css";
import "@fontsource-variable/inter-tight/wght-italic.css";
import "@fontsource-variable/dm-sans/index.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "APOLLO",
  description: "A home for your music. Collect your favorite tracks, find your frequency, and make yourself at home.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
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
  themeColor: "#121311",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="apple-touch-icon" href="/brands/signal-cut.png" />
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
