import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Madvert Track', template: '%s · Madvert Track' },
  description: 'Shipment tracking and logistics intelligence by Madvert Labs',
  robots: { index: false, follow: false },
};

const themeScript = `try{if(localStorage.getItem('mt-theme')==='dark'||(!localStorage.getItem('mt-theme')&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
