import { Injectable, signal } from '@angular/core';
import type { WebLlmEngine } from '@hashbrownai/core';
import type { MLCEngineInterface } from '@mlc-ai/web-llm';

export type WebLlmState = 'idle' | 'loading' | 'ready' | 'error';

/** ~1 GB download, good at following JSON schemas for its size. f32 variant for GPUs without shader-f16 (common in Firefox). */
const MODEL_F16 = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
const MODEL_F32 = 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC';

interface GpuLike {
  requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null>;
}

function gpu(): GpuLike | undefined {
  return (navigator as Navigator & { gpu?: GpuLike }).gpu;
}

/** Checks whether this browser can run WebLLM (needs WebGPU with a usable adapter). */
export async function detectWebGpu(): Promise<{ ok: boolean; f16: boolean; reason?: string }> {
  const api = gpu();
  if (!api) return { ok: false, f16: false, reason: 'WebGPU is not available in this browser.' };
  try {
    const adapter = await api.requestAdapter();
    if (!adapter) return { ok: false, f16: false, reason: 'WebGPU found no usable GPU adapter.' };
    return { ok: true, f16: adapter.features.has('shader-f16') };
  } catch (error) {
    return { ok: false, f16: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Lazily loads a WebLLM engine in a web worker. The library and model weights are only
 * fetched after the user opts in; weights are cached by the browser for later visits.
 */
@Injectable({ providedIn: 'root' })
export class WebLlm {
  readonly state = signal<WebLlmState>('idle');
  readonly progress = signal(0);
  readonly progressText = signal('');
  readonly modelId = signal(MODEL_F16);
  readonly error = signal<string | null>(null);

  private engine?: MLCEngineInterface;
  private loading?: Promise<void>;

  /** Engine handed to Hashbrown's `experimental_webllm` transport; delegates to the real engine once loaded. */
  readonly hashbrownEngine: WebLlmEngine = {
    chat: {
      completions: {
        create: async (request) => {
          if (!this.engine) throw new Error('The local model is not loaded yet.');
          return (await this.engine.chat.completions.create(
            request as Parameters<MLCEngineInterface['chat']['completions']['create']>[0],
          )) as unknown as AsyncIterable<never>;
        },
      },
    },
    interruptGenerate: () => this.engine?.interruptGenerate(),
  };

  setPrecision(f16: boolean): void {
    this.modelId.set(f16 ? MODEL_F16 : MODEL_F32);
  }

  load(): Promise<void> {
    this.loading ??= this.doLoad();
    return this.loading;
  }

  private async doLoad(): Promise<void> {
    this.state.set('loading');
    this.error.set(null);
    try {
      const webllm = await import('@mlc-ai/web-llm');
      const worker = new Worker(new URL('./webllm.worker', import.meta.url), { type: 'module' });
      this.engine = await webllm.CreateWebWorkerMLCEngine(worker, this.modelId(), {
        initProgressCallback: (report) => {
          this.progress.set(Math.round(report.progress * 100));
          this.progressText.set(report.text);
        },
      });
      this.state.set('ready');
    } catch (error) {
      this.loading = undefined;
      this.error.set(error instanceof Error ? error.message : String(error));
      this.state.set('error');
    }
  }
}
