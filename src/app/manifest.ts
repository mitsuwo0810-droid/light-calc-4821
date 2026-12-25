import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "でんたく",
    short_name: "でんたく",
    description: "Search the open web and read in Onjin Search.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#070b14",
    theme_color: "#0b1020",
    icons: [
      { src: "/icons/sonsisearch-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/sonsisearch-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
