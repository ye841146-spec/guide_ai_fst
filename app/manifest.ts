import type { MetadataRoute } from "next";

// Makes the app installable ("Add to home screen") and lets it start full-screen offline.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "المساعد المقتصد — Assistant Frugal",
    short_name: "المساعد",
    description: "Assistant léger qui fonctionne hors ligne, en français, en arabe et en hassaniya.",
    start_url: "/",
    display: "standalone",
    background_color: "#fdfbf7",
    theme_color: "#fdfbf7",
    lang: "ar",
    dir: "rtl",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
