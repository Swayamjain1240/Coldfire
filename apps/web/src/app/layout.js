import { connection } from "next/server";
import "./globals.css";

export const metadata = {
  title: "Coldfire",
  description:
    "Bulk personalized outreach. One personal mail per contact. Sent slowly and safely.",
};

export default async function RootLayout({ children }) {
  // Nonce-based CSP needs every page rendered per request.
  await connection();
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
