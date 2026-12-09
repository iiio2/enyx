# Local inference performance

Measured on 9 December 2026 through Enyx's `POST /api/chat` in `pnpm dev`, using Ollama 0.40.21 and `llama3.2:3b` (`a80c4f17acd5`, GGUF, `Q4_K_M`). Ollama's `/api/tags` reported 2,019,393,189 bytes on disk (2.02 GB, 1.88 GiB). `ollama ps` showed about 2.6 GB loaded in system RAM and 100% CPU. Ollama reported zero VRAM in use.

## Test machine

Selected output from the local hardware and Ollama commands:

```text
$ lscpu
CPU(s):                                  12
Model name:                              Intel(R) Core(TM) 5 210H
Core(s) per socket:                      8
Socket(s):                               1
$ free -h
               total        used        free      shared  buff/cache   available
Mem:            15Gi        10Gi       324Mi       1.2Gi       5.7Gi       4.5Gi
$ lspci
00:02.0 VGA compatible controller: Intel Corporation Raptor Lake-P [Intel Graphics] (rev 04)
$ rg '^PRETTY_NAME' /etc/os-release
PRETTY_NAME="Fedora Linux 45 (Workstation Edition)"
$ ollama ps
NAME           ID              SIZE      PROCESSOR    CONTEXT    RUNNER      UNTIL
llama3.2:3b    a80c4f17acd5    2.6 GB    100% CPU     4096       llamacpp    15 minutes from now
```

## Method and results

Six requests ran sequentially in fresh conversations. Each used the Helpful assistant system prompt, the question “Write four short sentences explaining why leaves often change color in autumn,” a 4,096-token context, temperature 0, a 96-token output cap, and a 30-minute keep-alive. Each reply reached the 96-token cap. For cold runs, the model was unloaded with an empty Ollama generation request using `keep_alive: 0`. Ollama's `/api/ps` confirmed model residency before each request. The warm runs repeated an identical prompt, so they include the benefit of prompt reuse. The OS file cache was left in place. [Ollama local FAQ](https://docs.ollama.com/faq)

TTFT is the server's time to first model token. Wall time is measured in the Enyx inference adapter with `performance.now()`. Ollama provides the other durations in nanoseconds. Generation throughput divides output tokens by generation duration in seconds. Averages are arithmetic means of the per-run values. [Ollama chat API](https://docs.ollama.com/api/chat)

| Run | Model state | TTFT (s) | Wall time (s) | Ollama total (s) | Load (s) | Prompt tokens | Prompt eval (s) | Output tokens | Generation (s) | Output tok/s |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Cold | 5.225 | 11.003 | 11.000 | 2.830 | 106 | 2.390 | 96 | 5.778 | 16.616 |
| 2 | Warm | 0.066 | 6.144 | 6.141 | 0.001 | 106 | 0.059 | 96 | 6.078 | 15.795 |
| 3 | Warm | 0.075 | 6.267 | 6.264 | 0.001 | 106 | 0.069 | 96 | 6.192 | 15.505 |
| 4 | Cold | 5.023 | 10.860 | 10.857 | 2.837 | 106 | 2.180 | 96 | 5.837 | 16.446 |
| 5 | Warm | 0.064 | 5.743 | 5.741 | 0.001 | 106 | 0.059 | 96 | 5.679 | 16.904 |
| 6 | Warm | 0.073 | 5.777 | 5.775 | 0.001 | 106 | 0.067 | 96 | 5.704 | 16.829 |
| Mean | Cold (2) | 5.124 | 10.931 | 10.929 | 2.834 | 106 | 2.285 | 96 | 5.807 | 16.531 |
| Mean | Warm (4) | 0.070 | 5.983 | 5.980 | 0.001 | 106 | 0.063 | 96 | 5.913 | 16.258 |
| **Mean** | **All (6)** | **1.754** | **7.632** | **7.630** | **0.945** | **106** | **0.804** | **96** | **5.878** | **16.349** |

The observed warm repeats lowered mean first-token wait by 5.05 seconds and mean total time by 4.95 seconds. Mean output speed was similar across both conditions. The existing 30-minute keep-alive helps avoid model reloads during active use. A follow-up benchmark with different prompts on a resident model would show how much of the first-token gain carries over when the prompt changes. A smaller quantized model or compatible GPU offload could also be tested for higher output speed. Performance under concurrency, with GPU offload, and with other models was not measured.
