import type { ProviderType } from "../types/index.js";

export interface ProviderPreset {
  type: ProviderType;
  label: string;
  defaultBaseUrl: string;
  requiresApiKey: boolean;
  protocol: "openai" | "anthropic" | "gemini";
  freeTierAvailable: boolean;
  apiKeyUrl?: string;
  apiKeyUrlLabel?: string;
  defaultModels: Array<{
    modelId: string;
    displayName: string;
    contextWindow: number;
    supportsVision?: boolean;
    supportsTools?: boolean;
    inputCostPer1m: number;
    outputCostPer1m: number;
  }>;
}

/**
 * Provider presets with official API base URLs and representative model metadata.
 * Protocol conventions referenced from OmniRoute (MIT) and official provider docs.
 */
export const PROVIDER_PRESETS: Record<ProviderType, ProviderPreset> = {
  openai: {
    type: "openai",
    label: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
    protocol: "openai",
    freeTierAvailable: false,
    apiKeyUrl: "https://platform.openai.com/api-keys",
    apiKeyUrlLabel: "platform.openai.com",
    defaultModels: [
      { modelId: "gpt-4o-mini", displayName: "GPT-4o Mini", contextWindow: 128000, supportsVision: true, supportsTools: true, inputCostPer1m: 0.15, outputCostPer1m: 0.6 },
      { modelId: "gpt-4o", displayName: "GPT-4o", contextWindow: 128000, supportsVision: true, supportsTools: true, inputCostPer1m: 2.5, outputCostPer1m: 10.0 },
    ],
  },
  anthropic: {
    type: "anthropic",
    label: "Anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    requiresApiKey: true,
    protocol: "anthropic",
    freeTierAvailable: false,
    apiKeyUrl: "https://console.anthropic.com/settings/keys",
    apiKeyUrlLabel: "console.anthropic.com",
    defaultModels: [
      { modelId: "claude-3-5-haiku-latest", displayName: "Claude 3.5 Haiku", contextWindow: 200000, supportsVision: true, supportsTools: true, inputCostPer1m: 0.8, outputCostPer1m: 4.0 },
      { modelId: "claude-sonnet-4-20250514", displayName: "Claude Sonnet 4", contextWindow: 200000, supportsVision: true, supportsTools: true, inputCostPer1m: 3.0, outputCostPer1m: 15.0 },
    ],
  },
  gemini: {
    type: "gemini",
    label: "Google Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    requiresApiKey: true,
    protocol: "gemini",
    freeTierAvailable: true,
    apiKeyUrl: "https://aistudio.google.com/apikey",
    apiKeyUrlLabel: "aistudio.google.com",
    defaultModels: [
      { modelId: "gemini-3-flash-preview", displayName: "Gemini 3 Flash", contextWindow: 1000000, supportsVision: true, supportsTools: true, inputCostPer1m: 0.15, outputCostPer1m: 0.6 },
      { modelId: "gemini-3.1-pro-preview", displayName: "Gemini 3.1 Pro", contextWindow: 1000000, supportsVision: true, supportsTools: true, inputCostPer1m: 1.25, outputCostPer1m: 10.0 },
    ],
  },
  groq: {
    type: "groq",
    label: "Groq",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    requiresApiKey: true,
    protocol: "openai",
    freeTierAvailable: true,
    apiKeyUrl: "https://console.groq.com/keys",
    apiKeyUrlLabel: "console.groq.com",
    defaultModels: [
      { modelId: "openai/gpt-oss-20b", displayName: "GPT-OSS 20B", contextWindow: 131072, supportsTools: true, inputCostPer1m: 0.05, outputCostPer1m: 0.1 },
      { modelId: "openai/gpt-oss-120b", displayName: "GPT-OSS 120B", contextWindow: 131072, supportsTools: true, inputCostPer1m: 0.15, outputCostPer1m: 0.4 },
    ],
  },
  openrouter: {
    type: "openrouter",
    label: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
    protocol: "openai",
    freeTierAvailable: true,
    apiKeyUrl: "https://openrouter.ai/keys",
    apiKeyUrlLabel: "openrouter.ai/keys",
    defaultModels: [
      { modelId: "meta-llama/llama-3.3-70b-instruct:free", displayName: "Llama 3.3 70B (Free)", contextWindow: 131072, supportsTools: true, inputCostPer1m: 0, outputCostPer1m: 0 },
      { modelId: "google/gemini-2.0-flash-exp:free", displayName: "Gemini 2.0 Flash (Free)", contextWindow: 1000000, supportsVision: true, supportsTools: true, inputCostPer1m: 0, outputCostPer1m: 0 },
    ],
  },
  together: {
    type: "together",
    label: "Together AI",
    defaultBaseUrl: "https://api.together.xyz/v1",
    requiresApiKey: true,
    protocol: "openai",
    freeTierAvailable: false,
    apiKeyUrl: "https://api.together.xyz/settings/api-keys",
    apiKeyUrlLabel: "api.together.xyz",
    defaultModels: [
      { modelId: "meta-llama/Llama-3.3-70B-Instruct-Turbo", displayName: "Llama 3.3 70B Turbo", contextWindow: 131072, supportsTools: true, inputCostPer1m: 0.88, outputCostPer1m: 0.88 },
    ],
  },
  mistral: {
    type: "mistral",
    label: "Mistral AI",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    requiresApiKey: true,
    protocol: "openai",
    freeTierAvailable: true,
    apiKeyUrl: "https://console.mistral.ai/api-keys",
    apiKeyUrlLabel: "console.mistral.ai",
    defaultModels: [
      { modelId: "mistral-small-latest", displayName: "Mistral Small", contextWindow: 128000, supportsTools: true, inputCostPer1m: 0.1, outputCostPer1m: 0.3 },
    ],
  },
  deepseek: {
    type: "deepseek",
    label: "DeepSeek",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    requiresApiKey: true,
    protocol: "openai",
    freeTierAvailable: false,
    apiKeyUrl: "https://platform.deepseek.com/api_keys",
    apiKeyUrlLabel: "platform.deepseek.com",
    defaultModels: [
      { modelId: "deepseek-chat", displayName: "DeepSeek Chat", contextWindow: 64000, supportsTools: true, inputCostPer1m: 0.27, outputCostPer1m: 1.1 },
    ],
  },
  ollama: {
    type: "ollama",
    label: "Ollama (Local)",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    requiresApiKey: false,
    protocol: "openai",
    freeTierAvailable: true,
    apiKeyUrl: "https://ollama.com/download",
    apiKeyUrlLabel: "ollama.com/download",
    defaultModels: [
      { modelId: "llama3.2", displayName: "Llama 3.2 (Local)", contextWindow: 128000, supportsTools: true, inputCostPer1m: 0, outputCostPer1m: 0 },
    ],
  },
  custom: {
    type: "custom",
    label: "Custom OpenAI-Compatible",
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    requiresApiKey: false,
    protocol: "openai",
    freeTierAvailable: true,
    defaultModels: [],
  },
};
