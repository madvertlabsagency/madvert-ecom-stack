import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Madvert', template: '%s · Madvert' },
  description: 'Madvert apps by Madvert Labs',
  // Under /brand so a phone can read them before anyone signs in (see the matcher in src/proxy.ts).
  manifest: '/brand/app.webmanifest',
  icons: { icon: '/brand/earthly-elementals-mark.png', apple: '/brand/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'EE Apps', statusBarStyle: 'default' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#ffffff' };

const themeScript = `try{if(localStorage.getItem('mt-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
