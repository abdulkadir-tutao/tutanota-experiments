import { AiProviderPreset } from "./AiComposeTypes.js"

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"])

/**
 * Returns true strictly for loopback hostnames (`localhost`, `127.0.0.1`, `::1`).
 */
export function isLoopbackHost(hostname: string): boolean {
	const normalized = hostname
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/g, "")
	return LOOPBACK_HOSTS.has(normalized)
}

export type AiUrlValidationResult =
	| {
			valid: true
			normalizedUrl: string
			hostname: string
			isLoopback: boolean
	  }
	| {
			valid: false
			error: string
	  }

/**
 * Validates that an AI provider URL uses `https://`, or `http://` targeting a loopback host only.
 */
export function validateAiBaseUrl(rawUrl: string): AiUrlValidationResult {
	const trimmed = rawUrl.trim()
	if (!trimmed) {
		return { valid: false, error: "Base URL is required." }
	}

	let parsed: URL
	try {
		parsed = new URL(trimmed)
	} catch {
		return { valid: false, error: "Invalid URL format." }
	}

	if (parsed.username || parsed.password) {
		return { valid: false, error: "URL must not contain embedded credentials." }
	}

	const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "")
	if (!hostname) {
		return { valid: false, error: "URL must include a hostname." }
	}

	const isLoopback = isLoopbackHost(hostname)
	if (parsed.protocol === "https:") {
		// allowed for any host
	} else if (parsed.protocol === "http:") {
		if (!isLoopback) {
			return {
				valid: false,
				error: "Only https:// URLs or http://localhost / http://127.0.0.1 are allowed.",
			}
		}
	} else {
		return {
			valid: false,
			error: "Only https:// URLs or http://localhost / http://127.0.0.1 are allowed.",
		}
	}

	const cleanPath = parsed.pathname.replace(/\/+$/, "")
	const normalizedUrl = `${parsed.origin}${cleanPath}`

	return {
		valid: true,
		normalizedUrl,
		hostname,
		isLoopback,
	}
}

/**
 * Resolves the concrete API endpoint URL for a provider preset from a validated base URL.
 */
export function resolveProviderEndpointUrl(preset: AiProviderPreset, normalizedBaseUrl: string, modelId: string, streaming: boolean): string {
	const base = normalizedBaseUrl.replace(/\/+$/, "")

	switch (preset) {
		case "local":
		case "openai":
		case "custom": {
			if (base.endsWith("/v1/chat/completions")) {
				return base
			}
			if (base.endsWith("/v1")) {
				return `${base}/chat/completions`
			}
			return `${base}/v1/chat/completions`
		}
		case "anthropic": {
			if (base.endsWith("/v1/messages")) {
				return base
			}
			if (base.endsWith("/v1")) {
				return `${base}/messages`
			}
			return `${base}/v1/messages`
		}
		case "gemini": {
			const prefix = base.endsWith("/v1beta") ? base : `${base}/v1beta`
			const action = streaming ? "streamGenerateContent?alt=sse" : "generateContent"
			return `${prefix}/models/${encodeURIComponent(modelId.trim())}:${action}`
		}
	}
}
