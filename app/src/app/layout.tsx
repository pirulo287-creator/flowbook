import type { Metadata } from 'next';
import './globals.css';
import 'leaflet/dist/leaflet.css';

export const metadata: Metadata = {
  title: 'FlowBook · Reservas para Barberías',
  description: 'Sistema inteligente de reservas y gestión para barberías',
  applicationName: 'FlowBook',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'FlowBook',
  },
  icons: {
    icon: '/flowbook-pwa-192.png',
    apple: '/flowbook-pwa-512.png',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className="bg-zinc-950 text-zinc-100 antialiased">{children}</body>
    </html>
  );
}