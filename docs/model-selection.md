# Model and runtime selection

Enyx needs a text instruction model that can answer on a laptop after a one-time download. The comparison uses the specific Ollama tags below. Published package size is a disk figure. Runtime memory also includes the context cache and inference buffers.

| Candidate | Parameters | Quantization | Package size | Expected behavior |
| --- | ---: | --- | ---: | --- |
| Meta Llama 3.2 3B (`llama3.2:3b`) | 3.21B | `Q4_K_M` GGUF | 2.0 GB | Designed for dialogue, summarization, and instruction following. Its small quantized package makes CPU inference practical for short prompts. [Ollama model entry](https://ollama.com/library/llama3.2:3b) |
| Qwen2.5 3B Instruct (`qwen2.5:3b`) | 3.09B | `Q4_K_M` GGUF | 1.9 GB | A similarly sized candidate for multilingual chat and structured output. Expect the same broad memory and speed class, with actual speed and answer quality dependent on the workload. [Ollama model entry](https://ollama.com/library/qwen2.5:3b) [Qwen model card](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct) |

Ollama reported 2.6 GB resident for Llama at a 4,096-token context with CPU-only inference. For Qwen, a few GB of free RAM is a planning estimate based on its comparable quantized weight size. Qwen RAM use, VRAM use, speed, and output quality were not measured. A GPU is optional for CPU execution. GPU offload would require room for the offloaded weights and associated runtime buffers.

Llama 3.2 3B remains the default because it fits this machine and the application's context estimator is already calibrated against its tokenizer. The local runs confirm that it streams usable chat responses and can recall a supplied name. The prompt experiments show that it can still make basic counting mistakes. No head-to-head quality or speed ranking was measured. [Local performance](performance.md) [Prompt experiments](prompt-experiments.md)

| Runtime | Trade-off for Enyx |
| --- | --- |
| Ollama | Pulls models, manages loading and residency, and provides a loopback REST API with streaming and generation timings. LangChain.js has a `ChatOllama` adapter. [Ollama chat API](https://docs.ollama.com/api/chat) |
| llama.cpp | A direct GGUF runtime with a local server and controls for threading, context, and GPU offload. The application operator would manage the model files and server flags. [llama.cpp repository](https://github.com/ggml-org/llama.cpp) |
| LM Studio | Offers desktop model management and a local API, as well as a headless option. Its own management workflow adds little to the requirements of Enyx's custom chat UI. [LM Studio documentation](https://lmstudio.ai/docs/app) |

Ollama keeps installation and operation simple, while LangChain.js provides typed chat messages and streaming. Enyx contains the integration in `lib/llm/client.ts` so a different runtime can be evaluated without redesigning the browser UI or the chat protocol.
