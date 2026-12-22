import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/toast";
import { readTheme, THEME_COOKIE } from "@/domain/theme";
import "./globals.css";

const mona = localFont({
  src: "../../node_modules/@fontsource-variable/mona-sans/files/mona-sans-latin-wdth-normal.woff2",
  variable: "--font-mona",
  weight: "200 900",
  declarations: [{ prop: "font-stretch", value: "75% 125%" }],
});

export const metadata: Metadata = {
  title: { default: "Scopeline: project management that protects your scope", template: "%s | Scopeline" },
  description: "Project management for small agencies. Every task and hour is tied to an agreed scope item, so overruns show early and extra requests become change orders.",
};

export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#eef2f1" }, { media: "(prefers-color-scheme: dark)", color: "#0c1a1d" }] };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The theme comes from a cookie so the first paint is right without an inline script.
  const theme = readTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} className={mona.variable}>
      <body className="min-h-dvh">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
