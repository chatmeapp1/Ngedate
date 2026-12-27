import { ScrollViewStyleReset } from 'expo-router/html';
import type { ReactNode } from 'react';

/**
 * Mobile-first document shell for the Host PWA.
 * Prevents the browser from laying the app out at a desktop-width viewport
 * or allowing pinch-zoom to resize the live studio surface.
 */
export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"
        />
        <meta name="theme-color" content="#100b1d" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <ScrollViewStyleReset />
        <style>{`
          html, body {
            width: 100%;
            min-width: 100%;
            max-width: 100%;
            height: 100%;
            min-height: 100%;
            margin: 0;
            padding: 0;
            overflow: hidden;
          }
          #root {
            display: flex;
            flex-direction: column;
            width: 100vw;
            min-width: 100vw;
            max-width: 100vw;
            height: 100vh;
            height: 100dvh;
            min-height: 0;
            margin: 0;
            padding: 0;
            overflow: hidden;
          }
          html {
            -webkit-text-size-adjust: 100%;
            text-size-adjust: 100%;
            overscroll-behavior: none;
            touch-action: pan-x pan-y;
          }
          body {
            position: fixed;
            inset: 0;
            overflow: hidden;
            overscroll-behavior: none;
            -webkit-tap-highlight-color: transparent;
            touch-action: pan-x pan-y;
          }
          *, *::before, *::after {
            box-sizing: border-box;
          }
        `}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
