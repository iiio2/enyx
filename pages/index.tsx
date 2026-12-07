import Head from "next/head";
import { Suspense } from "react";
import ChatApp, { ChatAppFallback } from "@/components/ChatApp";

export default function Home() {
  return (
    <>
      <Head>
        <title>Enyx</title>
        <meta name="description" content="Chat with a language model running on this machine" />
      </Head>
      {/* ChatApp renders only in the browser (it reads localStorage); the fallback is the server HTML. */}
      <Suspense fallback={<ChatAppFallback />}>
        <ChatApp />
      </Suspense>
    </>
  );
}
