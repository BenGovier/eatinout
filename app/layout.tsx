// Deployment trigger: 24 November 2026 — weekly voucher release
// app/layout.tsx (Server Component)
import { Inter } from "next/font/google"
import "./globals.css"
import Providers from "./provider"
import "react-datepicker/dist/react-datepicker.css"
import Script from "next/script"
import { AuthProvider } from "@/context/auth-context"
import { SpeedInsights } from "@vercel/speed-insights/next"
import { CookieConsent } from "@/components/consent/cookie-consent"

const inter = Inter({ subsets: ["latin"] })

export const metadata = {
  title: 'Eatinout',
  description: 'Eatinout',
  icons: {
    icon: '/images/eatinouticon.webp',
    shortcut: '/images/eatinouticon.webp',
    apple: '/images/eatinouticon.webp',
  },
  generator: "v0.dev",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Google Tag Manager and Meta Pixel load only after the matching cookie consent (see lib/consent.ts).
            Consent Mode defaults to denied; eoApplyConsent is called at boot from the saved choice and by the banner. */}
        <Script
          id="consent-tags"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              window.dataLayer = window.dataLayer || [];
              window.gtag = window.gtag || function(){ window.dataLayer.push(arguments); };
              window.gtag('consent', 'default', {
                ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
                analytics_storage: 'denied', functionality_storage: 'granted', security_storage: 'granted',
                wait_for_update: 500
              });
              window.eoApplyConsent = function (c) {
                var g = function (v) { return v ? 'granted' : 'denied'; };
                window.gtag('consent', 'update', {
                  analytics_storage: g(c.a), ad_storage: g(c.m), ad_user_data: g(c.m), ad_personalization: g(c.m)
                });
                if (c.a && !window.__eoGtmLoaded) {
                  window.__eoGtmLoaded = true;
                  (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
                  new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
                  j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;
                  j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;
                  f.parentNode.insertBefore(j,f);
                  })(window,document,'script','dataLayer','GTM-KR2NK8KD');
                  window.dataLayer.push({ event: 'gtm_verification', message: 'GTM is successfully loaded on EatinOut!' });
                }
                if (c.m && !window.__eoPixelLoaded) {
                  window.__eoPixelLoaded = true;
                  !function(f,b,e,v,n,t,s)
                  {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
                  n.callMethod.apply(n,arguments):n.queue.push(arguments)};
                  if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
                  n.queue=[];t=b.createElement(e);t.async=!0;
                  t.src=v;s=b.getElementsByTagName(e)[0];
                  s.parentNode.insertBefore(t,s)}(window, document,'script',
                  'https://connect.facebook.net/en_US/fbevents.js');
                  fbq('init', '1503053058273897');
                  fbq('track', 'PageView');
                }
              };
              var saved = document.cookie.match(/(?:^|; )eo_consent=v1\\.a([01])\\.m([01])/);
              if (saved) window.eoApplyConsent({ a: saved[1] === '1', m: saved[2] === '1' });
            `,
          }}
        />
      </head>
      <body className={inter.className} suppressHydrationWarning>
        {/* The GTM and Meta Pixel noscript fallbacks were removed: without JavaScript no consent can be given. */}
        <AuthProvider>
          <Providers>{children}</Providers>
          <SpeedInsights />
        </AuthProvider>
        <CookieConsent />

        {/* Rewardful Script */}
        <Script src="https://r.wdfl.co/rw.js" data-rewardful="bb966a" />
        <Script id="rewardful-queue" strategy="beforeInteractive">
          {`(function(w,r){w._rwq=r;w[r]=w[r]||function(){(w[r].q=w[r].q||[]).push(arguments)}})(window,'rewardful');`}
        </Script>
      </body>
    </html>
  )
}
