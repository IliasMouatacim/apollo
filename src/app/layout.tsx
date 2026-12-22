import type { Metadata, Viewport } from "next";
import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource-variable/unbounded/index.css";
import "@fontsource-variable/playfair-display/wght-italic.css";
import "@fontsource-variable/inter-tight/index.css";
import "@fontsource-variable/inter-tight/wght-italic.css";
import "@fontsource-variable/dm-sans/index.css";
import "./globals.css";
import { designCache, designs } from "@/lib/appearance";

// Paint the design this browser used last instead of flashing the default
// while the session loads. See Next's "Preventing flash before hydration" guide.
const restoreDesign = `try{var d=localStorage.getItem(${JSON.stringify(designCache)}),c=${JSON.stringify(
  Object.fromEntries(Object.entries(designs).map(([key, value]) => [key, value.header])),
)};if(Object.prototype.hasOwnProperty.call(c,d)){document.documentElement.dataset.design=d;var m=document.querySelector('meta[name="theme-color"]');if(m)m.content=c[d]}}catch(e){}`;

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
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="apple-touch-icon" href="/brands/signal-cut.png" />
        <script dangerouslySetInnerHTML={{ __html: restoreDesign }} />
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
