import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "BinCheck",
    short_name: "BinCheck",
    description: "Adaptive waste inspections and verified corrections",
    start_url: "/",
    display: "standalone",
    background_color: "#f3f5f0",
    theme_color: "#176b42",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
