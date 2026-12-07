import type { AppProps } from "next/app";
import { Geist, Geist_Mono } from "next/font/google";
import "@/styles/globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export default function App({ Component, pageProps }: AppProps) {
  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `:root { --font-geist-sans: ${geistSans.style.fontFamily}; --font-geist-mono: ${geistMono.style.fontFamily}; }`,
        }}
      />
      <Component {...pageProps} />
    </>
  );
}
