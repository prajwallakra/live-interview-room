import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Live Interview Room", template: "%s · Live Interview Room" },
  description: "Sign in to your interviewer workspace.",
  icons: { icon: "/mark.svg" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return <html lang="en"><body>{children}</body></html>;
}
