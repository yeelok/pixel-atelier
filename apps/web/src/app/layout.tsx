import type { Metadata } from 'next';

import { FactoryProvider } from '@/components/factory-context';
import { Header } from '@/components/header';

import './globals.css';

export const metadata: Metadata = {
  title: 'PixelAtelier',
  description: 'An AI software factory, shown as a pixel-art office.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <FactoryProvider>
          <Header />
          <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
        </FactoryProvider>
      </body>
    </html>
  );
}
