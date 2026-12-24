import type { Metadata } from "next";
import { Source_Serif_4, Arimo, Noto_Naskh_Arabic } from "next/font/google";
import "./globals.css";

const serif = Source_Serif_4({
  variable: "--font-source-serif",
  subsets: ["latin", "latin-ext"],
  weight: ["400", "600"],
  display: "swap",
});

const sans = Arimo({
  // Zamjenski Arial bi preuzeo arapska slova prije Noto fonta (vidi globals.css).
  adjustFontFallback: false,
  variable: "--font-arimo",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});

const arabic = Noto_Naskh_Arabic({
  variable: "--font-noto-arabic",
  subsets: ["arabic"],
  weight: ["400", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Ispiti — pet minuta na početku časa",
    template: "%s · Ispiti",
  },
  description:
    "Nastavnik pripremi kratki test, učenici ga riješe na telefonu, a rezultati su odmah tu.",
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="bs"
      data-scroll-behavior="smooth"
      className={`${serif.variable} ${sans.variable} ${arabic.variable} h-full`}
    >
      <body className="min-h-full">{children}</body>
    </html>
  );
}
