import "./globals.css";

export const metadata = {
  title: "Chef Agent",
  description: "Recipe assistant frontend for your Vercel-hosted chef agent backend."
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
