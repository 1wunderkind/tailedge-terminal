import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "TailEdge Terminal",
  description: "Research and paper-trading foundation. No live execution.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
