export type AiProviderPreset = "local" | "openai" | "anthropic" | "gemini" | "custom"

export interface AiComposeSettings {
	enabled: boolean
	preset: AiProviderPreset
	baseUrl: string
	modelId: string
}

export const DEFAULT_AI_COMPOSE_SETTINGS: Readonly<AiComposeSettings> = Object.freeze({
	enabled: false,
	preset: "local",
	baseUrl: "http://localhost:11434",
	modelId: "llama3.2",
})

export interface AiPresetMeta {
	readonly preset: AiProviderPreset
	readonly label: string
	readonly defaultBaseUrl: string
	readonly defaultModelId: string
	readonly requiresApiKey: boolean
}

export const AI_PRESET_CONFIGS: Readonly<Record<AiProviderPreset, AiPresetMeta>> = Object.freeze({
	local: {
		preset: "local",
		label: "Local / Ollama",
		defaultBaseUrl: "http://localhost:11434",
		defaultModelId: "llama3.2",
		requiresApiKey: false,
	},
	openai: {
		preset: "openai",
		label: "OpenAI",
		defaultBaseUrl: "https://api.openai.com",
		defaultModelId: "gpt-4o-mini",
		requiresApiKey: true,
	},
	anthropic: {
		preset: "anthropic",
		label: "Anthropic",
		defaultBaseUrl: "https://api.anthropic.com",
		defaultModelId: "claude-3-5-haiku-latest",
		requiresApiKey: true,
	},
	gemini: {
		preset: "gemini",
		label: "Gemini",
		defaultBaseUrl: "https://generativelanguage.googleapis.com",
		defaultModelId: "gemini-2.5-flash",
		requiresApiKey: true,
	},
	custom: {
		preset: "custom",
		label: "Custom",
		defaultBaseUrl: "",
		defaultModelId: "",
		requiresApiKey: false,
	},
})

export interface AiComposeContext {
	mode: "selection" | "reply" | "compose"
	subject?: string
	selectedText?: string
	quotedText?: string
}

export type AiConnectionTestResult =
	| {
			ok: true
			message: string
			latencyMs: number
	  }
	| {
			ok: false
			error: string
	  }

export interface AiComposeProvider {
	testConnection(signal?: AbortSignal): Promise<AiConnectionTestResult>
	generate(prompt: string, context: AiComposeContext, signal: AbortSignal): AsyncIterable<string>
}

export interface AiHttpRequest {
	url: string
	method: "POST" | "GET"
	headers: Record<string, string>
	body: string
}

export interface AiHttpResponse {
	status: number
	body: string
}

export interface AiHttpTransport {
	request(req: AiHttpRequest, signal?: AbortSignal): Promise<AiHttpResponse>
	stream(req: AiHttpRequest, signal: AbortSignal): AsyncIterable<string>
}
