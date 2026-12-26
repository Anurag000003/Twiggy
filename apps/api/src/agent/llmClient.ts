import { config, type LlmProvider } from "../config/env.js";

export interface OpenAiToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export type LlmMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface LlmCompletionResult {
  provider: LlmProvider;
  model: string;
  content: string;
  tool_calls: LlmToolCall[];
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
}

interface ProviderConfig {
  provider: LlmProvider;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  costPer1MInput: number;
  costPer1MOutput: number;
}

function getProviderConfigs(): ProviderConfig[] {
  const all: Record<LlmProvider, ProviderConfig> = {
    gemini: {
      provider: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: config.geminiApiKey,
      defaultModel: "gemini-flash-latest",
      costPer1MInput: 0.15,
      costPer1MOutput: 0.6,
    },
    openrouter: {
      provider: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: config.openrouterApiKey,
      defaultModel: "openai/gpt-4o-mini",
      costPer1MInput: 0.15,
      costPer1MOutput: 0.6,
    },
    groq: {
      provider: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: config.groqApiKey,
      defaultModel: "llama-3.3-70b-versatile",
      costPer1MInput: 0.59,
      costPer1MOutput: 0.79,
    },
  };

  const preferredOrder: LlmProvider[] = [
    config.llmProvider,
    "gemini",
    "openrouter",
    "groq",
  ];
  const seen = new Set<LlmProvider>();
  const ordered: ProviderConfig[] = [];

  for (const name of preferredOrder) {
    if (seen.has(name) || !all[name]) continue;
    seen.add(name);
    if (all[name].apiKey) {
      ordered.push(all[name]);
    }
  }
  return ordered;
}

export async function callLlmWithTools(
  messages: LlmMessage[],
  tools: OpenAiToolDefinition[],
  options: { timeoutMs?: number; overrideProvider?: LlmProvider; overrideModel?: string } = {}
): Promise<LlmCompletionResult> {
  const providers = getProviderConfigs();
  if (providers.length === 0) {
    throw new Error(
      "No LLM API key configured. Set GEMINI_API_KEY, OPENROUTER_API_KEY, or GROQ_API_KEY in .env."
    );
  }

  let ordered = providers;
  if (options.overrideProvider) {
    ordered = [
      ...providers.filter((p) => p.provider === options.overrideProvider),
      ...providers.filter((p) => p.provider !== options.overrideProvider),
    ];
  }

  const errors: string[] = [];

  for (const p of ordered) {
    const model =
      options.overrideModel ??
      (p.provider === config.llmProvider && config.llmModel
        ? config.llmModel
        : p.defaultModel);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${p.apiKey}`,
      };
      if (p.provider === "openrouter") {
        headers["HTTP-Referer"] = "https://twiggy-genie.local";
        headers["X-Title"] = "Twiggy Genie";
      }

      const payloadBody = JSON.stringify({
        model,
        messages,
        tools,
        tool_choice: "auto",
        temperature: 0.2,
        max_tokens: 512,
      });

      let res: Response | null = null;
      let lastErrText = "";
      for (let attempt = 0; attempt < 3; attempt++) {
        res = await fetch(`${p.baseUrl}/chat/completions`, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(options.timeoutMs ?? 25_000),
          body: payloadBody,
        });

        if (res.ok) break;
        lastErrText = await res.text();
        const retryable =
          res.status === 429 ||
          res.status >= 500 ||
          (res.status === 402 && /in-flight/i.test(lastErrText));
        if (!retryable || attempt === 2) {
          break;
        }
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      }

      if (!res || !res.ok) {
        errors.push(
          `${p.provider}(${model}): HTTP ${res?.status ?? "ERR"} ${lastErrText.slice(0, 180)}`
        );
        continue;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: LlmToolCall[];
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
        };
      };

      const msg = data.choices?.[0]?.message;
      if (!msg) {
        errors.push(`${p.provider}(${model}): empty choices`);
        continue;
      }

      const promptTokens = data.usage?.prompt_tokens ?? 0;
      const completionTokens = data.usage?.completion_tokens ?? 0;
      const cost =
        (promptTokens / 1_000_000) * p.costPer1MInput +
        (completionTokens / 1_000_000) * p.costPer1MOutput;

      return {
        provider: p.provider,
        model,
        content: typeof msg.content === "string" ? msg.content : "",
        tool_calls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        estimated_cost_usd: Math.round(cost * 1_000_000) / 1_000_000,
      };
    } catch (err) {
      errors.push(
        `${p.provider}(${model}): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  throw new Error(`All configured LLM providers failed: ${errors.join(" | ")}`);
}
