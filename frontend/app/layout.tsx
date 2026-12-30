import type { Metadata } from "next";
import localFont from "next/font/local";
import "katex/dist/katex.min.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import "./design-tokens.css";
import "./interface-themes.css";
import "./editorial-shell.css";
import "./editorial-modals.css";
import "./editorial-finance.css";
import "./editorial-prism.css";
import "./flashback-themes.css";
import "./spatial-23c.css";
import { AiTierFetchBridge } from "@/components/ai-premium-toggle";
import { InterfaceThemeSync } from "@/components/interface-theme-sync";
import { MotionProvider } from "@/components/motion-provider";
import { OnlineFontsLoader } from "@/components/offline-mode-toggle";
import { GlobalQuickLinksHost } from "@/components/quick-google-links";
import { interfaceThemeBootstrap } from "@/lib/interface-themes";

const fontFunDisplay = localFont({
  src: "./fonts/Fredoka-Variable-latin.woff2",
  weight: "400 700",
  variable: "--font-fun-display",
  display: "swap",
});

const fontFunScript = localFont({
  src: "./fonts/Caveat-Variable-latin.woff2",
  weight: "500 700",
  variable: "--font-fun-script",
  display: "swap",
});

const fontFunHand = localFont({
  src: "./fonts/PatrickHand-Regular-latin.woff2",
  weight: "400",
  variable: "--font-fun-hand",
  display: "swap",
});

export const metadata: Metadata = {
  title: "monClair — votre espace IA",
  description: "Un espace personnel pour discuter, explorer et garder le fil avec vos modèles IA.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="fr"
      className={`${fontFunDisplay.variable} ${fontFunScript.variable} ${fontFunHand.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: interfaceThemeBootstrap }} />
      </head>
      <body>
        <AiTierFetchBridge />
        <InterfaceThemeSync />
        <OnlineFontsLoader />
        <GlobalQuickLinksHost />
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
