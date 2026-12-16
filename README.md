# TodoAI

Angular 22 (zoneless, signals, signal forms) todo app with a list, calendar and timeline,
plus a Hashbrown chat that creates, edits and deletes todos using a **local** model.

## Run

```sh
npm install
npm start            # http://localhost:4200
```

## Choosing the model

The chat picks the first available backend:

| Backend | How to enable | Mode |
|---|---|---|
| **Ollama** (preferred) | `ollama serve`, then `npm run server` in a second terminal | native tool calls |
| Chrome built-in AI (Gemini Nano) | Chrome flags `prompt-api-for-gemini-nano` + `optimization-guide-on-device-model` | native tools / structured |
| Edge built-in AI (Phi-4-mini) | `edge://flags` → Prompt API for Phi mini | structured |
| WebLLM (Firefox, Safari, …) | WebGPU enabled; click "Download local model" in the chat | structured |

### Ollama

`npm run server` starts a small bridge (`server/server.mts`) on `127.0.0.1:3333`; `ng serve`
proxies `/api` to it (`proxy.conf.json`). The bridge lists installed models that support
tool calling and the chat header lets you switch between them.

Environment: `OLLAMA_HOST` (default `http://127.0.0.1:11434`), `OLLAMA_MODEL` (preferred
default), `PORT` (default `3333`).

Tested with `llama3.1:8b` (native tool calls) and `qwen2.5-coder:7b` (its tool calls arrive
as text; the bridge converts them into real tool calls).
