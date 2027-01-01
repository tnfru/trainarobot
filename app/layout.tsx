import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { themeBootstrapScript } from '../lib/theme';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL('https://trainarobot.run'),
  title: 'Train a Robot · Browser RL Playground',
  description: 'Train a robot with PPO or DQN and watch it learn, directly in your browser.',
  applicationName: 'Train a Robot',
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'Train a Robot',
    description: 'Train a robot. Watch it learn.',
    url: '/',
    siteName: 'Train a Robot',
    type: 'website',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Train a Robot training arena' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Train a Robot',
    description: 'Train a robot. Watch it learn.',
    images: ['/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrapScript() }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
