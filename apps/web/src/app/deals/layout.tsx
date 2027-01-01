import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "My Deals",
  robots: { index: false, follow: false },
};

export default function DealsLayout({ children }: { children: ReactNode }) {
  return children;
}
