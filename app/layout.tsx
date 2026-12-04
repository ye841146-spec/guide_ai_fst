import type { Metadata, Viewport } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "Assistant Frugal",
  description: "Assistant léger qui fonctionne hors ligne, en français, en arabe et en hassaniya.",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fdfbf7" },
    { media: "(prefers-color-scheme: dark)", color: "#14120f" },
  ],
};

// Runs before the page paints: saved theme, else the device setting. Avoids a white flash in dark mode.
const themeScript = `try{var t=JSON.parse(localStorage.getItem("af:theme"));if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="light"}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
