import { AI_PRESET_CONFIGS, AiComposeContext, AiComposeSettings, AiHttpRequest } from "./AiComposeTypes.js"
import { resolveProviderEndpointUrl, validateAiBaseUrl } from "./AiUrlUtils.js"

const ANTHROPIC_VERSION = "2023-06-01"

export function buildSystemPrompt(context: AiComposeContext): string {
	if (context.mode === "selection") {
		return (
			"You are an email writing assistant. Rewrite or edit the provided email excerpt according to the user's instruction. " +
			"Return ONLY the resulting text in plain text without markdown code fences, commentary, or a signature."
		)
	}
	if (context.mode === "reply") {
		return (
			"You are an email writing assistant. Draft a concise, natural email reply based on the quoted message and the user's instruction. " +
			"Return ONLY the reply body in plain text without markdown code fences, subject lines, commentary, or a signature."
		)
	}
	return (
		"You are an email writing assistant. Draft a clear email body based on the user's notes or instruction. " +
		"Return ONLY the email body in plain text without markdown code fences, subject lines, commentary, or a signature."
	)
}

export function buildUserPrompt(prompt: string, context: AiComposeContext): string {
	const parts: string[] = []
	const subject = context.subject?.trim()
	if (subject) {
		parts.push(`Subject: ${subject}`)
	}

	if (context.mode === "selection" && context.selectedText) {
		parts.push(`Selected text:\n${context.selectedText}`)
	} else if (context.quotedText) {
		parts.push(`Quoted email:\n${context.quotedText}`)
	}

	parts.push(`Instruction: ${prompt.trim()}`)
	return parts.join("\n\n")
}

function assertValidSettings(settings: AiComposeSettings, apiKey: string | null): { normalizedBaseUrl: string; modelId: string } {
	const urlCheck = validateAiBaseUrl(settings.baseUrl)
	if (!urlCheck.valid) {
		throw new Error(urlCheck.error)
	}

	const modelId = settings.modelId.trim()
	if (!modelId) {
		throw new Error("Model ID is required.")
	}

	const presetMeta = AI_PRESET_CONFIGS[settings.preset]
	if (presetMeta.requiresApiKey && !apiKey?.trim()) {
		throw new Error(`API key is required for ${presetMeta.label}.`)
	}

	return {
		normalizedBaseUrl: urlCheck.normalizedUrl,
		modelId,
	}
}

export function formatGenerateRequest(settings: AiComposeSettings, apiKey: string | null, prompt: string, context: AiComposeContext): AiHttpRequest {
	const { normalizedBaseUrl, modelId } = assertValidSettings(settings, apiKey)
	const trimmedKey = apiKey?.trim() ?? ""
	const systemPrompt = buildSystemPrompt(context)
	const userPrompt = buildUserPrompt(prompt, context)
	const url = resolveProviderEndpointUrl(settings.preset, normalizedBaseUrl, modelId, true)

	switch (settings.preset) {
		case "local":
		case "openai":
		case "custom": {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
			}
			if (trimmedKey) {
				headers["Authorization"] = `Bearer ${trimmedKey}`
			}
			return {
				url,
				method: "POST",
				headers,
				body: JSON.stringify({
					model: modelId,
					stream: true,
					messages: [
						{ role: "system", content: systemPrompt },
						{ role: "user", content: userPrompt },
					],
				}),
			}
		}
		case "anthropic": {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
				"x-api-key": trimmedKey,
				"anthropic-version": ANTHROPIC_VERSION,
				"anthropic-dangerous-direct-browser-access": "true",
			}
			return {
				url,
				method: "POST",
				headers,
				body: JSON.stringify({
					model: modelId,
					max_tokens: 2048,
					stream: true,
					system: systemPrompt,
					messages: [{ role: "user", content: userPrompt }],
				}),
			}
		}
		case "gemini": {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
				"x-goog-api-key": trimmedKey,
			}
			return {
				url,
				method: "POST",
				headers,
				body: JSON.stringify({
					system_instruction: {
						parts: [{ text: systemPrompt }],
					},
					contents: [
						{
							role: "user",
							parts: [{ text: userPrompt }],
						},
					],
				}),
			}
		}
	}
}

export function formatTestConnectionRequest(settings: AiComposeSettings, apiKey: string | null): AiHttpRequest {
	const { normalizedBaseUrl, modelId } = assertValidSettings(settings, apiKey)
	const trimmedKey = apiKey?.trim() ?? ""
	const url = resolveProviderEndpointUrl(settings.preset, normalizedBaseUrl, modelId, false)

	switch (settings.preset) {
		case "local":
		case "openai":
		case "custom": {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
			}
			if (trimmedKey) {
				headers["Authorization"] = `Bearer ${trimmedKey}`
			}
			return {
				url,
				method: "POST",
				headers,
				body: JSON.stringify({
					model: modelId,
					stream: false,
					max_tokens: 16,
					messages: [{ role: "user", content: "Reply with OK." }],
				}),
			}
		}
		case "anthropic": {
			return {
				url,
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-api-key": trimmedKey,
					"anthropic-version": ANTHROPIC_VERSION,
					"anthropic-dangerous-direct-browser-access": "true",
				},
				body: JSON.stringify({
					model: modelId,
					max_tokens: 16,
					stream: false,
					messages: [{ role: "user", content: "Reply with OK." }],
				}),
			}
		}
		case "gemini": {
			return {
				url,
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-goog-api-key": trimmedKey,
				},
				body: JSON.stringify({
					contents: [
						{
							role: "user",
							parts: [{ text: "Reply with OK." }],
						},
					],
					generationConfig: {
						maxOutputTokens: 16,
					},
				}),
			}
		}
	}
}

export function extractErrorMessageFromResponse(status: number, body: string): string {
	let parsedMessage: string | null = null
	try {
		const parsed = JSON.parse(body)
		if (parsed && typeof parsed === "object") {
			if (typeof parsed.error?.message === "string") {
				parsedMessage = parsed.error.message
			} else if (typeof parsed.message === "string") {
				parsedMessage = parsed.message
			} else if (typeof parsed.detail === "string") {
				parsedMessage = parsed.detail
			} else if (typeof parsed.error === "string") {
				parsedMessage = parsed.error
			}
		}
	} catch {
		// fall back to status / raw text
	}

	const detail = parsedMessage || body.trim().slice(0, 200)
	switch (status) {
		case 401:
		case 403:
			return detail ? `Authentication failed (${status}): ${detail}` : `Authentication failed (${status}). Check your API key.`
		case 404:
			return detail ? `Endpoint or model not found (404): ${detail}` : "Endpoint or model not found (404). Check Base URL and Model ID."
		case 429:
			return detail ? `Rate limit exceeded (429): ${detail}` : "Rate limit exceeded (429). Please retry later."
		default:
			return detail ? `Provider error (${status}): ${detail}` : `Provider request failed with status ${status}.`
	}
}
