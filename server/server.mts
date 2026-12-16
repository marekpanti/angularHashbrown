/**
 * Tiny local bridge between the Angular app and Ollama.
 *
 *   Angular (Hashbrown HTTP transport) ──POST /api/run──▶ this server ──▶ Ollama ──▶ model
 *
 * Run with:  npm run server   (Node 24 runs this TypeScript file directly)
 * Env:       OLLAMA_HOST (default http://127.0.0.1:11434), OLLAMA_MODEL (default model), PORT (default 3333)
 */
import type { AGUIEvent, RunAgentInput } from '@ag-ui/core';
import { EventEncoder } from '@ag-ui/encoder';
import { HashbrownOllama } from '@hashbrownai/ollama';
import express from 'express';
import { Ollama } from 'ollama';

const PORT = Number(process.env['PORT'] ?? 3333);
const OLLAMA_HOST = process.env['OLLAMA_HOST'] ?? 'http://127.0.0.1:11434';
const PREFERRED_MODELS = [process.env['OLLAMA_MODEL'], 'qwen2.5-coder:7b', 'llama3.1:8b'].filter(Boolean) as string[];

const ollama = new Ollama({ host: OLLAMA_HOST });
const app = express();
app.use(express.json({ limit: '2mb' }));

/** Installed models that support tool calling (the app needs tools to edit todos). Cached briefly. */
let modelCache: { at: number; models: string[] } | undefined;
async function toolModels(): Promise<string[]> {
  if (modelCache && Date.now() - modelCache.at < 30_000) return modelCache.models;
  const { models } = await ollama.list();
  const capable: string[] = [];
  for (const m of models) {
    const info = await ollama.show({ model: m.name });
    if ((info.capabilities ?? []).includes('tools')) capable.push(m.name);
  }
  capable.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  modelCache = { at: Date.now(), models: capable };
  return capable;
}

function rank(model: string): number {
  const i = PREFERRED_MODELS.indexOf(model);
  return i === -1 ? PREFERRED_MODELS.length : i;
}

app.get('/api/models', async (_req, res) => {
  try {
    const models = await toolModels();
    res.json({ host: OLLAMA_HOST, models, default: models[0] ?? null });
  } catch (error) {
    res.status(503).json({ error: `Ollama is not reachable at ${OLLAMA_HOST}: ${(error as Error).message}` });
  }
});

app.post('/api/run', async (req, res) => {
  const models = await toolModels().catch(() => [] as string[]);
  const requested = req.header('x-ollama-model');
  const model = requested && models.includes(requested) ? requested : models[0];
  if (!model) {
    res.status(503).json({ error: 'No Ollama model with tool support is installed.' });
    return;
  }

  const abortController = new AbortController();
  req.once('aborted', () => abortController.abort());
  res.once('close', () => abortController.abort());

  const encoder = new EventEncoder();
  res.header('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.header('Content-Type', encoder.getContentType());
  res.header('Connection', 'keep-alive');
  res.flushHeaders();

  try {
    const stream = HashbrownOllama.stream.text({
      host: OLLAMA_HOST,
      model,
      input: req.body as RunAgentInput,
      signal: abortController.signal,
      // Low temperature keeps tool arguments (ids, dates) precise.
      transformRequestOptions: (options) => ({ ...options, options: { ...options.options, temperature: 0.2 } }),
    });
    const input = req.body as RunAgentInput;
    const events = needsTextToolCallRepair(model) && input.tools?.length ? repairTextToolCalls(stream, input) : stream;
    for await (const event of events) {
      res.write(encoder.encodeSSE(event));
    }
  } catch (error) {
    if (!abortController.signal.aborted) console.error('[run]', error);
  }
  if (!res.writableEnded) res.end();
});

/**
 * Some models (e.g. qwen2.5-coder) know about tools but Ollama's template for them doesn't
 * parse their calls, so they arrive as text lines like {"name": "...", "arguments": {...}}.
 */
function needsTextToolCallRepair(model: string): boolean {
  return /coder/i.test(model);
}

/** Buffers a run; if the whole answer is text-encoded tool calls, re-emits them as real AG-UI tool calls. */
async function* repairTextToolCalls(stream: AsyncIterable<AGUIEvent>, input: RunAgentInput): AsyncIterable<AGUIEvent> {
  const buffered: AGUIEvent[] = [];
  let text = '';
  for await (const event of stream) {
    buffered.push(event);
    if (event.type === 'TEXT_MESSAGE_CONTENT') text += (event as { delta: string }).delta;
  }

  const toolNames = new Set((input.tools ?? []).map((t) => t.name));
  const calls = parseTextToolCalls(text).filter((c) => toolNames.has(c.name));
  if (calls.length === 0) {
    yield* buffered;
    return;
  }

  const parentMessageId = `${input.runId}:assistant`;
  for (const event of buffered) {
    if (event.type.startsWith('TEXT_MESSAGE_')) continue;
    if (event.type === 'RUN_FINISHED') {
      for (const [i, call] of calls.entries()) {
        const toolCallId = `${parentMessageId}:tool:${i}`;
        yield { type: 'TOOL_CALL_START', toolCallId, toolCallName: call.name, parentMessageId } as AGUIEvent;
        yield { type: 'TOOL_CALL_ARGS', toolCallId, delta: JSON.stringify(call.arguments) } as AGUIEvent;
        yield { type: 'TOOL_CALL_END', toolCallId } as AGUIEvent;
      }
      const finished = event as AGUIEvent & { metadata?: Record<string, unknown> };
      yield { ...finished, metadata: { ...finished.metadata, hashbrown: { finishReason: 'tool_calls' } } } as AGUIEvent;
      continue;
    }
    yield event;
  }
}

/** Extracts every top-level {"name", "arguments"} JSON object from the text (one per line, or fenced). */
function parseTextToolCalls(text: string): { name: string; arguments: Record<string, unknown> }[] {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const cleaned = text.replace(/```(?:json)?/g, '');
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') {
      if (depth++ === 0) start = i;
    } else if (ch === '}' && depth > 0 && --depth === 0) {
      try {
        const obj = JSON.parse(cleaned.slice(start, i + 1));
        if (typeof obj?.name === 'string' && obj.arguments && typeof obj.arguments === 'object') calls.push(obj);
      } catch {
        /* not a tool call */
      }
    }
  }
  return calls;
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Ollama bridge listening on http://127.0.0.1:${PORT} (Ollama at ${OLLAMA_HOST})`);
});
