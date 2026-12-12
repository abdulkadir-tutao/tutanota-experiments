import { AiComposeFacade, AiProxyResponse, DesktopFacade } from "@tutao/native-bridge/generatedIpc/types"
import { DesktopConfigEncKey } from "@tutao/app-env"
import { DesktopConfig } from "../config/DesktopConfig.js"
import { validateAiBaseUrl } from "../../ai/AiUrlUtils.js"
import { extractErrorMessageFromResponse } from "../../ai/AiProtocolAdapters.js"

/**
 * Desktop main-process facade for encrypted API key storage and CORS/CSP-free AI HTTP/SSE proxying.
 */
export class DesktopAiComposeFacade implements AiComposeFacade {
	private readonly activeStreams: Map<string, AbortController> = new Map()

	constructor(
		private readonly conf: DesktopConfig,
		private readonly desktopFacade: () => DesktopFacade,
		private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch,
	) {}

	async getApiKey(): Promise<string | null> {
		const value = await this.conf.getVar(DesktopConfigEncKey.aiComposeApiKey)
		return typeof value === "string" && value.length > 0 ? value : null
	}

	async setApiKey(apiKey: string): Promise<void> {
		await this.conf.setVar(DesktopConfigEncKey.aiComposeApiKey, apiKey.length > 0 ? apiKey : null)
	}

	async clearApiKey(): Promise<void> {
		await this.conf.setVar(DesktopConfigEncKey.aiComposeApiKey, null)
	}

	async request(url: string, method: string, headersJson: string, body: string): Promise<AiProxyResponse> {
		const validated = validateAiBaseUrl(url)
		if (!validated.valid) {
			throw new Error(validated.error)
		}

		const headers = parseHeadersJson(headersJson)
		const upperMethod = method.toUpperCase()
		const response = await this.fetchImpl(url, {
			method: upperMethod,
			headers,
			...(upperMethod !== "GET" && upperMethod !== "HEAD" ? { body } : {}),
		})
		const responseBody = await response.text()
		return {
			status: response.status,
			body: responseBody,
		}
	}

	async startStream(requestId: string, url: string, method: string, headersJson: string, body: string): Promise<void> {
		const validated = validateAiBaseUrl(url)
		if (!validated.valid) {
			throw new Error(validated.error)
		}

		// Cancel any lingering stream under the same ID
		this.abortStreamSync(requestId)

		const controller = new AbortController()
		this.activeStreams.set(requestId, controller)

		const headers = parseHeadersJson(headersJson)
		const upperMethod = method.toUpperCase()

		let response: Response
		try {
			response = await this.fetchImpl(url, {
				method: upperMethod,
				headers,
				...(upperMethod !== "GET" && upperMethod !== "HEAD" ? { body } : {}),
				signal: controller.signal,
			})
		} catch (e) {
			this.activeStreams.delete(requestId)
			throw e
		}

		if (!response.ok) {
			const errorText = await response.text().catch(() => "")
			this.activeStreams.delete(requestId)
			throw new Error(extractErrorMessageFromResponse(response.status, errorText))
		}

		void this.pumpStream(requestId, response, controller)
	}

	async abortStream(requestId: string): Promise<void> {
		this.abortStreamSync(requestId)
	}

	abortAll(): void {
		for (const controller of this.activeStreams.values()) {
			controller.abort()
		}
		this.activeStreams.clear()
	}

	private abortStreamSync(requestId: string): void {
		const existing = this.activeStreams.get(requestId)
		if (existing) {
			this.activeStreams.delete(requestId)
			existing.abort()
		}
	}

	private async pumpStream(requestId: string, response: Response, controller: AbortController): Promise<void> {
		const reader = response.body?.getReader()
		if (!reader) {
			this.activeStreams.delete(requestId)
			await this.desktopFacade()
				.onAiStreamEnd(requestId)
				.catch(() => {})
			return
		}

		const decoder = new TextDecoder("utf-8")
		try {
			while (true) {
				if (controller.signal.aborted) {
					break
				}
				const { done, value } = await reader.read()
				if (done) {
					break
				}
				if (value && value.byteLength > 0) {
					const chunk = decoder.decode(value, { stream: true })
					if (chunk.length > 0) {
						await this.desktopFacade().onAiStreamChunk(requestId, chunk)
					}
				}
			}
			const tail = decoder.decode()
			if (tail.length > 0 && !controller.signal.aborted) {
				await this.desktopFacade().onAiStreamChunk(requestId, tail)
			}
			if (!controller.signal.aborted) {
				await this.desktopFacade().onAiStreamEnd(requestId)
			}
		} catch (e) {
			if (!controller.signal.aborted) {
				const message = e instanceof Error ? e.message : String(e)
				await this.desktopFacade()
					.onAiStreamError(requestId, message)
					.catch(() => {})
			}
		} finally {
			if (this.activeStreams.get(requestId) === controller) {
				this.activeStreams.delete(requestId)
			}
			await reader.cancel().catch(() => {})
		}
	}
}

function parseHeadersJson(headersJson: string): Record<string, string> {
	if (!headersJson) {
		return {}
	}
	const parsed = JSON.parse(headersJson)
	if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("Invalid headers payload")
	}
	const result: Record<string, string> = {}
	for (const [key, value] of Object.entries(parsed)) {
		if (typeof value === "string") {
			result[key] = value
		}
	}
	return result
}
