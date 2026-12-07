import Head from "next/head";

// Placeholder until the chat UI is built.
export default function Home() {
  return (
    <>
      <Head>
        <title>Enyx</title>
        <meta name="description" content="Chat with a language model running on this machine" />
      </Head>
      <main className="flex flex-1 items-center justify-center p-8 font-sans">
        <h1 className="text-2xl font-semibold">Enyx</h1>
      </main>
    </>
  );
}
