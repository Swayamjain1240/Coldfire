import "./globals.css";

export const metadata = {
  title: "Coldfire",
  description:
    "Bulk personalized outreach. One personal mail per contact. Sent slowly and safely.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
