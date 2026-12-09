# Testing results

Ran on 9 December 2026. The live checks used `pnpm dev`, a fresh headless Chromium profile driven by Playwright, and local Ollama 0.40.21 with `llama3.2:3b`. The missing-model run changed only the model tag for the temporary Enyx process and kept Ollama running.

## Live scenarios

| Input | Expected | Actual | Status | Problems found |
| --- | --- | --- | --- | --- |
| Normal chat. Send “My name is Nira Solstice. Please respond with just the word Acknowledged.” | Show the user message and model reply, complete the stream, and show generation stats. | HTTP 200 with NDJSON. Received `start`, two text chunks forming “Acknowledged,” and `done`. Chromium showed the reply and stats. Send was disabled and Stop was enabled during generation. | Pass | None observed. |
| Follow-up in the same chat. Ask “What is my name? Reply with just the name, or UNKNOWN if I have not told you.” | Reuse the same chat history and answer “Nira Solstice.” | HTTP 200 and “Nira Solstice.” Chromium confirmed the request carried three messages and displayed the name. | Pass | None observed. |
| Blank input. Enter only whitespace in the browser and POST whitespace directly to the API. | Block Send in the browser and return `400 EMPTY_MESSAGE` at the API. | Send was disabled. Enter showed “Type a message before sending.” The browser sent no request. A direct POST returned `400 EMPTY_MESSAGE`. | Pass | None observed. |
| Very long input. Enter and POST 20,000 occurrences of `a`. | Enforce the configured 8,000-character limit. | The browser reported “Too long by 12,000 characters” and sent no request. A direct POST returned `413 MESSAGE_TOO_LONG` and reported both lengths. | Pass | None observed. |
| Missing model. Set `LLM_MODEL=enyx-docs-nonexistent:latest` and submit a valid chat request while Ollama is up. | Return `503 MODEL_NOT_FOUND` with a readable recovery message and Retry control. | The live request returned `503 MODEL_NOT_FOUND`. The browser displayed “Model missing,” showed the matching `ollama pull` command, and enabled Retry. | Pass | Chromium logged the intentional HTTP 503. |
| New conversation. Select New chat and repeat the name question. | Start with an empty conversation and a fresh ID. Keep the first chat's name out of the request and reply. | The browser showed the empty state. The outgoing ID changed, and the request contained only the new question. The reply was “UNKNOWN.” | Pass | None observed. |
| Cancel by changing chats. Request a long bicycle essay and select New chat while the model is generating. | Abort the in-flight request and open an empty conversation. | Chromium reported `net::ERR_ABORTED` for the previous chat request. The new chat opened empty and contained no assistant message. | Pass | None observed. |
| Reload after the second chat replies. | Restore the current conversation and allow returning to the earlier one. | The “UNKNOWN” reply reappeared after reload. Selecting the first conversation restored its “Nira Solstice” reply. | Pass | None observed. |
| Clear history. Open the dialog, cancel once, then reopen and confirm. | Cancel preserves the conversation. Confirmation clears it. | The conversation text was identical after Cancel. After confirmation, the empty-state heading appeared. | Pass | None observed. |

## Automated checks

| Command | Actual | Status |
| --- | --- | --- |
| `pnpm test` | Vitest passed 152 tests across 12 test files. Coverage included context trimming, overflow retries, request validation, stream parsing, conversation state, browser storage, and mocked model errors. | Pass |
| `pnpm lint` | ESLint exited successfully. | Pass |
| `pnpm exec tsc --noEmit` | TypeScript exited successfully. | Pass |

The normal Chromium run recorded zero console errors or warnings. Stream corruption, missing completion events, exact-token overflow retries, and timeout handling were exercised with mocks. A physical network disconnect and a live Ollama shutdown were not tested in this session. Model answer-quality failures are recorded in the separate prompt trials. [Prompt experiments](prompt-experiments.md)
