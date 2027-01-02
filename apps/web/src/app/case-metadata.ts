import type { Metadata } from "next";

const pages = "https://casperluket.github.io/CiteVault/";

export function caseMetadata(
  path: "" | "watch/",
  title: string,
  description: string,
): Metadata {
  if (process.env.NEXT_PUBLIC_REPLAY !== "1") return {};
  const url = pages + path;
  const images = [
    {
      url: pages + (path ? "watch/share.png" : "watch/claim.png"),
      type: "image/png",
      width: 1200,
      height: 630,
      alt: path
        ? "The monthly limit was $500 on December 31, 2025 and $300 on January 1, 2026. Which rule applies to a $420 purchase?"
        : "A $420 monitor receipt with $380 available in December, $40 over the limit and seven policy sources.",
    },
  ];
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "CiteVault",
      title,
      description,
      url,
      images,
    },
    twitter: { card: "summary_large_image", title, description, images },
  };
}
