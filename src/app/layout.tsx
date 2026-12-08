import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({ variable: '--font-jakarta', subsets: ['latin'], weight: ['400', '500', '600', '700', '800'] });

export const metadata: Metadata = {
  title: { default: 'Orqad AI Engage', template: '%s · Orqad AI Engage' },
  description: 'Orqad AI Engage, part of Orqad AI CRM: AI WhatsApp, Instagram and voice agents that answer every lead in 60 seconds, with one shared inbox and pipeline.',
  // Icons come from app/icon.svg and app/apple-icon.png (the Orqad face).
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fff8f3' },
    { media: '(prefers-color-scheme: dark)', color: '#14131f' },
  ],
};

// Set the theme before first paint so there's no light/dark flash.
const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className={`${jakarta.variable} antialiased`}>{children}</body>
    </html>
  );
}
