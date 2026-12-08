# Enyx

A chatbot web app that runs entirely on your machine. Answers come from a local model served by
[Ollama](https://ollama.com) (default `llama3.2:3b`), so there are no cloud APIs and it works offline once set up.

## Setup

```bash
ollama pull llama3.2:3b   # one-time model download
pnpm install
```
Next, copy the `.env.example` to `.env` and fill the environment variables. 

```bash
pnpm dev
```
