import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { detectChromePromptApi, detectChromeToolsCapabilities, detectEdgePromptApi } from '@hashbrownai/core';
import { WebLlm, detectWebGpu } from './webllm-engine';

/**
 * Which local model runs the chat:
 * - `ollama`: a model served by Ollama on this machine, via the bridge in /server (preferred when running)
 * - `chrome`: Chrome's built-in Gemini Nano (Prompt API)
 * - `edge`:   Edge's built-in Phi-4-mini (Prompt API)
 * - `webllm`: an open model run on WebGPU by WebLLM (Firefox, Safari, or Chromium without a built-in model)
 */
export type LocalAiBackend = 'ollama' | 'chrome' | 'edge' | 'webllm' | 'none';

/**
 * How the model changes todos:
 * - `tools`: native tool calling (Ollama, newest Chrome builds).
 * - `structured`: the model answers with schema-constrained JSON (reply + actions) and the app applies them.
 */
export type LocalAiMode = 'checking' | 'tools' | 'structured' | 'unavailable';

export type ModelAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unknown';

export const BACKEND_LABELS: Record<LocalAiBackend, string> = {
  ollama: 'Ollama',
  chrome: 'Chrome built-in AI (Gemini Nano)',
  edge: 'Edge built-in AI (Phi-4-mini)',
  webllm: 'WebLLM on WebGPU',
  none: 'No on-device model',
};

const OLLAMA_MODEL_KEY = 'todo-ai.ollama-model';

/** Detects the best available in-browser model and handles download consent. */
@Injectable({ providedIn: 'root' })
export class LocalAi {
  readonly webllm = inject(WebLlm);

  readonly backend = signal<LocalAiBackend>('none');
  readonly mode = signal<LocalAiMode>('checking');
  readonly availability = signal<ModelAvailability>('unknown');
  readonly reason = signal<string | null>(null);
  readonly downloadProgress = signal<number | null>(null);
  readonly awaitingDownloadApproval = signal(false);

  /** Tool-capable models reported by the Ollama bridge, and the one in use. */
  readonly ollamaModels = signal<string[]>([]);
  readonly ollamaModel = signal<string>(localStorage.getItem(OLLAMA_MODEL_KEY) ?? '');

  /** Built-in Chrome/Edge model that still has to be (or is being) downloaded. */
  readonly needsBuiltInDownload = computed(
    () =>
      (this.backend() === 'chrome' || this.backend() === 'edge') &&
      (this.availability() === 'downloadable' || this.availability() === 'downloading' || this.awaitingDownloadApproval()),
  );

  readonly backendLabel = computed(() =>
    this.backend() === 'ollama' ? `Ollama · ${this.ollamaModel()}` : BACKEND_LABELS[this.backend()],
  );

  /** True when a message can be sent right now. */
  readonly ready = computed(() => {
    if (this.mode() !== 'tools' && this.mode() !== 'structured') return false;
    if (this.needsBuiltInDownload()) return false;
    return this.backend() !== 'webllm' || this.webllm.state() === 'ready';
  });

  private approveDownload?: () => void;

  constructor() {
    effect(() => {
      if (this.ollamaModel()) localStorage.setItem(OLLAMA_MODEL_KEY, this.ollamaModel());
    });
    void this.detect().then(() => {
      // Chrome may already be downloading in the background: keep the status fresh.
      if (this.availability() === 'downloading') this.startPolling();
    });
  }

  async detect(): Promise<void> {
    this.mode.set('checking');
    this.reason.set(null);
    const reasons: string[] = [];
    try {
      if (await this.detectOllama(reasons)) return;
      if (await this.detectBuiltIn(reasons)) return;

      const webGpu = await detectWebGpu();
      if (webGpu.ok) {
        this.webllm.setPrecision(webGpu.f16);
        this.use('webllm', 'structured');
        return;
      }
      if (webGpu.reason) reasons.push(webGpu.reason);
    } catch (error) {
      reasons.push(error instanceof Error ? error.message : String(error));
    }
    this.reason.set(reasons.join(' '));
    this.use('none', 'unavailable');
  }

  /** The local bridge (npm run server) answers /api/models with Ollama models that support tools. */
  private async detectOllama(reasons: string[]): Promise<boolean> {
    try {
      const response = await fetch('/api/models', { signal: AbortSignal.timeout(3000) });
      const body = (await response.json()) as { models?: string[]; default?: string | null; error?: string };
      if (!response.ok || !body.models?.length) {
        if (body.error) reasons.push(body.error);
        return false;
      }
      this.ollamaModels.set(body.models);
      if (!body.models.includes(this.ollamaModel())) this.ollamaModel.set(body.default ?? body.models[0]);
      return this.use('ollama', 'tools');
    } catch {
      return false; // bridge not running (or a static deployment without /api)
    }
  }

  /** Chrome / Edge built-in Prompt API. Both expose `LanguageModel`, so tell them apart by user agent. */
  private async detectBuiltIn(reasons: string[]): Promise<boolean> {
    const onAvailabilityChange = (status: ModelAvailability) => this.availability.set(status);

    if (/\bEdg\//.test(navigator.userAgent)) {
      const edge = await detectEdgePromptApi(undefined, { onAvailabilityChange });
      if (edge.ok) return this.use('edge', 'structured');
      reasons.push(edge.reason ?? edge.code);
      return false;
    }

    const caps = await detectChromeToolsCapabilities({ outputLanguage: 'en' });
    if (caps.adapter.supported) {
      this.availability.set(caps.model.availability);
      return this.use('chrome', 'tools');
    }
    const chrome = await detectChromePromptApi(undefined, { outputLanguage: 'en', onAvailabilityChange });
    if (chrome.ok) return this.use('chrome', 'structured');
    reasons.push(chrome.reason ?? chrome.code);
    return false;
  }

  private use(backend: LocalAiBackend, mode: LocalAiMode): true {
    this.backend.set(backend);
    this.mode.set(mode);
    return true;
  }

  /** Called by the Chrome/Edge transports when the built-in model still has to be downloaded. Waits for the user's OK. */
  /** Called by the Chrome/Edge transports when the built-in model is missing. Waits until the user downloads it. */
  readonly downloadRequired = (status: string): Promise<void> => {
    this.availability.set(status as ModelAvailability);
    this.awaitingDownloadApproval.set(true);
    return new Promise<void>((resolve) => {
      this.approveDownload = resolve;
    });
  };

  readonly onDownloadProgress = (percent: number): void => {
    this.downloadProgress.set(percent);
  };

  readonly downloadError = signal<string | null>(null);
  private pollTimer?: ReturnType<typeof setInterval>;

  /**
   * Starts (or attaches to) the built-in model download. Must run directly inside a click handler:
   * Chrome only downloads the model from a `LanguageModel.create()` call made with user activation.
   */
  downloadBuiltInModel(): void {
    const lm = languageModelApi();
    if (!lm) return;
    this.downloadError.set(null);
    this.availability.set('downloading');
    this.downloadProgress.set(this.downloadProgress() ?? 0);

    // Called synchronously, before any await, so the click's user activation is still valid.
    const creating = lm.create({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
      monitor: (m) =>
        m.addEventListener('downloadprogress', (e) => {
          const { loaded, total } = e as unknown as { loaded: number; total?: number };
          this.onDownloadProgress(Math.round(Math.min(1, total ? loaded / total : loaded) * 100));
        }),
    });
    this.startPolling();
    creating
      .then((session) => {
        session.destroy?.();
        this.markAvailable();
      })
      .catch((error: unknown) => {
        this.downloadError.set(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
        void this.refreshAvailability();
      });
  }

  /** Re-checks Chrome's model status (the download can also finish in the background). */
  async refreshAvailability(): Promise<void> {
    const lm = languageModelApi();
    if (!lm) return;
    try {
      const status = (await lm.availability({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      })) as ModelAvailability;
      if (status === 'available') this.markAvailable();
      else this.availability.set(status);
    } catch (error) {
      this.downloadError.set(error instanceof Error ? error.message : String(error));
    }
  }

  private startPolling(): void {
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => void this.refreshAvailability(), 5000);
  }

  private markAvailable(): void {
    clearInterval(this.pollTimer);
    this.availability.set('available');
    this.downloadProgress.set(null);
    this.downloadError.set(null);
    this.awaitingDownloadApproval.set(false);
    this.approveDownload?.();
    this.approveDownload = undefined;
  }
}

interface LanguageModelApi {
  availability(options: object): Promise<string>;
  create(options: {
    expectedInputs: object[];
    expectedOutputs: object[];
    monitor?: (m: EventTarget) => void;
  }): Promise<{ destroy?: () => void }>;
}

function languageModelApi(): LanguageModelApi | undefined {
  return (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel;
}
