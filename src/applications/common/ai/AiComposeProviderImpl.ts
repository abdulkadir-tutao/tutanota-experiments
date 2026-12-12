import { EnvProviderSingleton } from "@tutao/app-env"
import { AiComposeFacade } from "@tutao/native-bridge/generatedIpc/types"
import { locator } from "../api/main/CommonLocator.js"
import { deviceConfig } from "../misc/DeviceConfig.js"
import {
	AiComposeContext,
	AiComposeProvider,
	AiComposeSettings,
	AiConnectionTestResult,
	AiHttpRequest,
	AiHttpResponse,
	AiHttpTransport,
} from "./AiComposeTypes.js"
import { AiKeyStore, createAiKeyStore } from "./AiKeyStore.js"
import { extractErrorMessageFromResponse, formatGenerateRequest, formatTestConnectionRequest } from "./AiProtocolAdapters.js"
import { aiStreamRegistry } from "./AiStreamRegistry.js"
import { validateAiBaseUrl } from "./AiUrlUtils.js"
import { extractProviderDelta, parseSseChunks } from "./SseParser.js"

function assertValidOutboundUrl(url: string): void {
	const check = validateAiBaseUrl(url)
	if (!check.valid) {
		throw new Error(check.error)
	}
}

export class FetchAiHttpTransport implements AiHttpTransport {
	constructor(private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch) {}

	async request(req: AiHttpRequest, signal?: AbortSignal): Promise<AiHttpResponse> {
		assertValidOutboundUrl(req.url)
		const response = await this.fetchImpl(req.url, {
			method: req.method,
			headers: req.headers,
			...(req.method !== "GET" ? { body: req.body } : {}),
			signal,
		})
		const body = await response.text()
		return {
			status: response.status,
			body,
		}
	}

	async *stream(req: AiHttpRequest, signal: AbortSignal): AsyncIterable<string> {
		assertValidOutboundUrl(req.url)
		const response = await this.fetchImpl(req.url, {
			method: req.method,
			headers: req.headers,
			...(req.method !== "GET" ? { body: req.body } : {}),
			signal,
		})
		if (!response.ok) {
			const errorBody = await response.text().catch(() => "")
			throw new Error(extractErrorMessageFromResponse(response.status, errorBody))
		}
		const reader = response.body?.getReader()
		if (!reader) {
			return
		}
		const decoder = new TextDecoder("utf-8")
		const onAbort = () => {
			void reader.cancel().catch(() => {})
		}
		signal.addEventListener("abort", onAbort, { once: true })
		try {
			while (true) {
				if (signal.aborted) {
					throw createAbortError()
				}
				const { done, value } = await reader.read()
				if (done) {
					break
				}
				if (value && value.byteLength > 0) {
					const chunk = decoder.decode(value, { stream: true })
					if (chunk.length > 0) {
						yield chunk
					}
				}
			}
			const tail = decoder.decode()
			if (tail.length > 0) {
				yield tail
			}
		} finally {
			signal.removeEventListener("abort", onAbort)
			await reader.cancel().catch(() => {})
		}
	}
}

export class DesktopIpcAiHttpTransport implements AiHttpTransport {
	private static nextId = 0

	constructor(private readonly facade: AiComposeFacade) {}

	async request(req: AiHttpRequest, signal?: AbortSignal): Promise<AiHttpResponse> {
		assertValidOutboundUrl(req.url)
		if (signal?.aborted) {
			throw createAbortError()
		}
		return this.facade.request(req.url, req.method, JSON.stringify(req.headers), req.body)
	}

	async *stream(req: AiHttpRequest, signal: AbortSignal): AsyncIterable<string> {
		assertValidOutboundUrl(req.url)
		if (signal.aborted) {
			throw createAbortError()
		}

		const requestId = `ai-${Date.now()}-${++DesktopIpcAiHttpTransport.nextId}`
		const queue: string[] = []
		let ended = false
		let streamError: Error | null = null
		let notify: (() => void) | null = null

		const wake = () => {
			if (notify) {
				const resolve = notify
				notify = null
				resolve()
			}
		}

		aiStreamRegistry.register(requestId, {
			onChunk: (chunk) => {
				queue.push(chunk)
				wake()
			},
			onEnd: () => {
				ended = true
				wake()
			},
			onError: (msg) => {
				streamError = new Error(msg)
				ended = true
				wake()
			},
		})

		const onAbort = () => {
			ended = true
			streamError = createAbortError()
			wake()
			void this.facade.abortStream(requestId).catch(() => {})
		}
		signal.addEventListener("abort", onAbort, { once: true })

		try {
			await this.facade.startStream(requestId, req.url, req.method, JSON.stringify(req.headers), req.body)

			while (true) {
				if (queue.length > 0) {
					yield queue.shift()!
					continue
				}
				if (streamError) {
					throw streamError
				}
				if (ended) {
					break
				}
				await new Promise<void>((resolve) => {
					notify = resolve
				})
			}
		} finally {
			signal.removeEventListener("abort", onAbort)
			aiStreamRegistry.unregister(requestId)
			if (signal.aborted) {
				void this.facade.abortStream(requestId).catch(() => {})
			}
		}
	}
}

export class DefaultAiComposeProvider implements AiComposeProvider {
	constructor(
		private readonly getSettings: () => AiComposeSettings,
		private readonly keyStore: AiKeyStore,
		private readonly transport: AiHttpTransport,
		private readonly overrideApiKey?: () => string | null,
	) {}

	async testConnection(signal?: AbortSignal): Promise<AiConnectionTestResult> {
		const startedAt = Date.now()
		try {
			const settings = this.getSettings()
			const apiKey = await this.resolveApiKey()
			const req = formatTestConnectionRequest(settings, apiKey)
			const response = await this.transport.request(req, signal)
			const latencyMs = Date.now() - startedAt
			if (response.status >= 200 && response.status < 300) {
				return {
					ok: true,
					message: `Connected (${response.status}) in ${latencyMs} ms`,
					latencyMs,
				}
			}
			return {
				ok: false,
				error: extractErrorMessageFromResponse(response.status, response.body),
			}
		} catch (e) {
			return {
				ok: false,
				error: e instanceof Error ? e.message : String(e),
			}
		}
	}

	async *generate(prompt: string, context: AiComposeContext, signal: AbortSignal): AsyncIterable<string> {
		const settings = this.getSettings()
		const apiKey = await this.resolveApiKey()
		const req = formatGenerateRequest(settings, apiKey, prompt, context)
		const rawChunks = this.transport.stream(req, signal)

		for await (const sseEvent of parseSseChunks(rawChunks)) {
			if (signal.aborted) {
				throw createAbortError()
			}
			const delta = extractProviderDelta(settings.preset, sseEvent)
			if (delta.error) {
				throw new Error(delta.error)
			}
			if (delta.text) {
				yield delta.text
			}
			if (delta.done) {
				return
			}
		}
	}

	private async resolveApiKey(): Promise<string | null> {
		if (this.overrideApiKey) {
			const overridden = this.overrideApiKey()
			if (overridden != null && overridden.length > 0) {
				return overridden
			}
		}
		return this.keyStore.getApiKey()
	}
}

export function createAiComposeProvider(overrideApiKey?: () => string | null): AiComposeProvider {
	const transport: AiHttpTransport =
		EnvProviderSingleton.envProvider.isDesktop() && locator.aiComposeFacade
			? new DesktopIpcAiHttpTransport(locator.aiComposeFacade)
			: new FetchAiHttpTransport()
	return new DefaultAiComposeProvider(() => deviceConfig.getAiComposeSettings(), createAiKeyStore(), transport, overrideApiKey)
}

function createAbortError(): Error {
	const err = new Error("Request aborted")
	err.name = "AbortError"
	return err
}
