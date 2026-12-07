import { useEffect, useRef, type KeyboardEvent } from "react";
import { CUSTOM_PRESET_ID, type Conversation } from "@/lib/chat/conversation";
import { PROMPT_PRESETS } from "@/lib/chat/prompts";
import { LIMITS } from "@/lib/chat/validation";
import type { GenerationOptions } from "@/lib/llm/types";
import { CloseIcon } from "./icons";
import { focusRing, iconButton } from "./ui";

const DEFAULT_TEMPERATURE = 0.7;

function presetFor(systemPrompt: string): string {
  return PROMPT_PRESETS.find((p) => p.systemPrompt === systemPrompt)?.id ?? CUSTOM_PRESET_ID;
}

/** Copy of `options` with `key` set, or removed when `value` is undefined (= use the model default). */
function withOption<K extends keyof GenerationOptions>(options: GenerationOptions, key: K, value: GenerationOptions[K]): GenerationOptions {
  const next = { ...options };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex='-1'])";

/** Keep Tab / Shift+Tab cycling inside `container` (the page behind it is inert, so focus would leave the page). */
function trapTab(e: KeyboardEvent<HTMLElement>, container: HTMLElement) {
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE));
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

const field = `w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950 ${focusRing}`;

/**
 * Chat settings. Below `lg` it is a modal drawer: the parent makes the page behind it inert, so
 * focus stays inside. Either way, focus moves in when it opens, Escape closes it, and focus
 * returns to where it was (the Settings button) when it closes.
 */
export function SettingsPanel({
  conversation,
  modal,
  systemPromptMaxChars,
  onChangePrompt,
  onChangeOptions,
  onClose,
}: {
  conversation: Conversation;
  modal: boolean;
  systemPromptMaxChars: number;
  onChangePrompt: (systemPrompt: string, presetId: string) => void;
  onChangeOptions: (options: GenerationOptions) => void;
  onClose: () => void;
}) {
  const { systemPrompt, presetId, options } = conversation;
  const usesDefaultTemperature = options.temperature === undefined;
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    return () => {
      // Runs after the parent dropped `inert`, so the opener can take focus again.
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <>
      <div className="fixed inset-0 z-20 bg-black/40 lg:hidden" onClick={onClose} aria-hidden="true" />
      <aside
        role={modal ? "dialog" : undefined}
        aria-modal={modal || undefined}
        aria-labelledby="settings-title"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !e.nativeEvent.isComposing) {
            e.stopPropagation();
            onClose();
          } else if (e.key === "Tab" && modal) {
            trapTab(e, e.currentTarget);
          }
        }}
        className="fixed inset-y-0 right-0 z-30 flex w-[22rem] max-w-full flex-col border-l border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 lg:static"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <h2 id="settings-title" className="font-semibold">
            Chat settings
          </h2>
          <button ref={closeButton} type="button" onClick={onClose} className={iconButton} aria-label="Close settings">
            <CloseIcon />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4 text-sm">
          <p className="text-zinc-500 dark:text-zinc-400">Saved with this chat. Changes apply to the next message.</p>

          <fieldset className="space-y-2">
            <legend className="mb-2 font-medium">Prompt preset</legend>
            {PROMPT_PRESETS.map((p) => (
              <label
                key={p.id}
                className="flex cursor-pointer gap-3 rounded-lg border border-zinc-200 p-3 has-checked:border-zinc-900 has-checked:bg-zinc-50 dark:border-zinc-800 dark:has-checked:border-zinc-300 dark:has-checked:bg-zinc-900"
              >
                <input
                  type="radio"
                  name="preset"
                  value={p.id}
                  checked={presetId === p.id}
                  onChange={() => onChangePrompt(p.systemPrompt, p.id)}
                  className="mt-0.5 accent-zinc-900 dark:accent-zinc-100"
                />
                <span>
                  <span className="block font-medium">{p.name}</span>
                  <span className="block text-zinc-500 dark:text-zinc-400">{p.description}</span>
                </span>
              </label>
            ))}
            {presetId === CUSTOM_PRESET_ID ? (
              <p className="rounded-lg border border-dashed border-zinc-300 p-3 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
                <span className="font-medium text-zinc-900 dark:text-zinc-100">Custom prompt</span> · pick a preset to replace it.
              </p>
            ) : null}
          </fieldset>

          <div className="space-y-1.5">
            <label htmlFor="system-prompt" className="font-medium">
              System prompt
            </label>
            <textarea
              id="system-prompt"
              rows={9}
              value={systemPrompt}
              maxLength={systemPromptMaxChars}
              aria-describedby="system-prompt-help"
              onChange={(e) => onChangePrompt(e.target.value, presetFor(e.target.value))}
              className={`${field} resize-y leading-relaxed`}
            />
            <p id="system-prompt-help" className="flex justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span>Left empty, the Helpful assistant prompt is used.</span>
              <span className="whitespace-nowrap tabular-nums">
                {systemPrompt.length.toLocaleString("en-US")} / {systemPromptMaxChars.toLocaleString("en-US")}
              </span>
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="temperature" className="font-medium">
                Temperature
              </label>
              <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{usesDefaultTemperature ? "model default" : options.temperature?.toFixed(1)}</span>
            </div>
            <input
              id="temperature"
              type="range"
              min={0}
              max={LIMITS.temperatureMax}
              step={0.1}
              value={options.temperature ?? DEFAULT_TEMPERATURE}
              disabled={usesDefaultTemperature}
              onChange={(e) => onChangeOptions(withOption(options, "temperature", Number(e.target.value)))}
              aria-describedby="temperature-help"
              className="w-full accent-zinc-900 disabled:opacity-40 dark:accent-zinc-100"
            />
            <label className="flex items-center gap-2 text-zinc-600 dark:text-zinc-400">
              <input
                type="checkbox"
                checked={usesDefaultTemperature}
                onChange={(e) => onChangeOptions(withOption(options, "temperature", e.target.checked ? undefined : DEFAULT_TEMPERATURE))}
                className="accent-zinc-900 dark:accent-zinc-100"
              />
              Use the model&apos;s default
            </label>
            <p id="temperature-help" className="text-xs text-zinc-500 dark:text-zinc-400">
              Lower is more focused and repeatable; higher is more varied.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="max-tokens" className="font-medium">
              Max reply length (tokens)
            </label>
            <input
              id="max-tokens"
              type="number"
              inputMode="numeric"
              min={1}
              max={LIMITS.maxTokensMax}
              placeholder="No limit"
              value={options.maxTokens ?? ""}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                onChangeOptions(withOption(options, "maxTokens", Number.isNaN(n) ? undefined : Math.min(Math.max(n, 1), LIMITS.maxTokensMax)));
              }}
              className={field}
            />
          </div>
        </div>
      </aside>
    </>
  );
}
