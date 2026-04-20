import "./globals.css";

export const metadata = {
  title: "VW Brand Checker",
  description: "Narzędzie weryfikacji zgodności materiałów z CI Volkswagen Samochody Dostawcze",
};

export default function RootLayout({ children }) {
  return (
    <html lang="pl">
      <body>{children}</body>
    </html>
  );
}
