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
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (() => {
                const blockMultiTouch = (event) => {
                  if (event.touches && event.touches.length > 1) {
                    event.preventDefault();
                  }
                };
                document.addEventListener('touchstart', blockMultiTouch, { passive: false, capture: true });
                document.addEventListener('touchmove', blockMultiTouch, { passive: false, capture: true });
                document.addEventListener('gesturestart', (event) => event.preventDefault(), { passive: false });
                document.addEventListener('gesturechange', (event) => event.preventDefault(), { passive: false });
              })();
            `,
          }}
        />
        <style>{`
          html, body {
            width: 100%;
            min-width: 100%;
            max-width: 100%;
            height: 100%;
            min-height: 100%;
            margin: 0;
            padding: 0;
            overflow-x: hidden;
            overflow-y: auto;
            -webkit-overflow-scrolling: touch;
          }
          #root {
            display: flex;
            flex-direction: column;
            width: 100vw;
            min-width: 100vw;
            max-width: 100vw;
            min-height: 100vh;
            min-height: 100dvh;
            margin: 0;
            padding: 0;
            overflow-x: hidden;
            overflow-y: auto;
            -webkit-overflow-scrolling: touch;
          }
          html {
            -webkit-text-size-adjust: 100%;
            text-size-adjust: 100%;
            overscroll-behavior: none;
          }
          body {
            min-height: 100vh;
            min-height: 100dvh;
            overflow-x: hidden;
            overflow-y: auto;
            overscroll-behavior: none;
            -webkit-tap-highlight-color: transparent;
          }
          #giftEffect {
            position: fixed !important;
            inset: 0 !important;
            width: 100vw !important;
            height: 100dvh !important;
            overflow: visible !important;
            pointer-events: none !important;
            z-index: 9999;
          }
          #giftEffect video, #giftEffect canvas {
            position: absolute;
            top: 0;
            left: 0;
            width: 100% !important;
            height: 100% !important;
            object-fit: contain;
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
