import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Toaster } from "sonner";
import { PWA } from "@/components/PWA";

export const metadata: Metadata = {
  title: { default: "NationAgent — Your personal AI operator", template: "%s — NationAgent" },
  description: "AI personal assistant with task automation, shell executor, Termux MCP, and an App Store of 21+ real integrations.",
  applicationName: "NationAgent",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "NationAgent",
  },
  formatDetection: { telephone: false, email: false, address: false },
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    title: "NationAgent",
    description: "Your personal AI operator — chat, tasks, automations, shell, 21+ connectors.",
    siteName: "NationAgent",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "NationAgent" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "NationAgent",
    description: "Your personal AI operator.",
    images: ["/og-image.png"],
  },
  other: {
    "mobile-web-app-capable": "yes",
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
    { media: "(prefers-color-scheme: light)", color: "#0a0a0b" },
  ],
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        {children}
        <Toaster theme="dark" position="bottom-right" toastOptions={{ style: { background: "#111114", border: "1px solid #26262c", color: "#e7e7ea" } }} />
        <PWA />
      </body>
    </html>
  );
}
