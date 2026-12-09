# Enyx project report

Enyx is a browser-based chatbot that generates replies on the same computer. Once the dependencies and model weights are installed, its inference path runs through local services.

## Technologies and decisions

Enyx uses Next.js with the Pages Router for the page and API, React for the chat interface, strict TypeScript for component and request contracts, Tailwind CSS for styling, and Vitest for automated tests. The Pages Router lets the page and API run from one project. The browser stores conversations and prompt settings in versioned `localStorage`, which removes the need for a database in a single-user app.

The research compared Ollama, llama.cpp, and LM Studio, along with the quantized Llama 3.2 3B and Qwen2.5 3B Instruct models. Ollama's local REST API, model management, and timing data fit the assignment. LangChain.js connects the backend to Ollama through one adapter. Llama 3.2 3B is the default because it runs on the test machine and the context estimator was calibrated against its tokenizer. Qwen remains a candidate for multilingual and structured-output tests. [Model and runtime comparison](model-selection.md)

## How it works

The browser sends the active conversation ID, its history, the chosen system prompt, and generation options to `/api/chat`. The server validates the request, keeps the most recent whole turns within the prompt budget, and calls the local model. It streams newline-delimited JSON so the browser can render the answer as it arrives, then sends the generation statistics. Each chat has its own ID. Starting or switching chats cancels the previous request, and the browser filters events by ID. The user can edit the prompt, select one of three presets, stop a reply, or clear a chat after confirmation.

## AI assistance

Codex assisted with the evaluation and documentation for this revision. It reviewed the implementation, prepared the local test and benchmark commands, interpreted the recorded outputs, and drafted the report. The installed Ollama model produced the answers in the prompt experiments. Test counts and performance figures came from the executed tests and runtime measurements. The repository does not record which AI tools may have helped write earlier code.

## Problems, limitations, and improvements

Token estimates can be too low for dense strings and some scripts. Enyx uses weights fitted to measured Llama token counts and retries with a smaller history if Ollama reports an overflow. When an interruption leaves a partial answer, the UI keeps it and marks it incomplete. Missing-model and connectivity errors show a recovery message the user can act on. [Testing results](testing.md)

Prompt presets changed tone and length, but the model still gave an incorrect letter count and misleading explanations. A deterministic tool would improve exact counting. Long chats can lose older context, and browser storage stays with its browser profile. Future work could compare Qwen against the same prompts, summarize older turns, and add conversation export. [Prompt experiments](prompt-experiments.md)

## Results

All 152 unit tests passed, along with lint and type checking. In six CPU-only benchmark runs, output averaged 16.35 tokens per second. The first token averaged 5.12 seconds with the model unloaded and 0.07 seconds for identical warm prompts. Those warm timings include prompt reuse. [Testing results](testing.md) [Performance results](performance.md)
