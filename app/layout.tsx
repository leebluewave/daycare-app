import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "충남경찰청어린이집 근태",
  description: "출근 체크·휴가·출장 신청·운영일지",
  manifest: "/manifest.webmanifest",
  other: { "color-scheme": "light only", "supported-color-schemes": "light" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#fdf6ea", colorScheme: "light" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ko"><body>{children}</body></html>;
}
