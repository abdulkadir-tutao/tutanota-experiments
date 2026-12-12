/* generated file, don't edit. */

import { AiProxyResponse } from "../types/AiProxyResponse"
/**
 * Encrypted local API key storage and HTTP/SSE proxy for BYOK AI compose on desktop.
 */
export interface AiComposeFacade {
	/**
	 * Retrieve stored API key from encrypted desktop config.
	 */
	getApiKey(): Promise<string | null>

	/**
	 * Persist API key in encrypted desktop config.
	 */
	setApiKey(apiKey: string): Promise<void>

	/**
	 * Remove stored API key from encrypted desktop config.
	 */
	clearApiKey(): Promise<void>

	/**
	 * Execute a non-streaming HTTP request to a validated AI provider URL.
	 */
	request(url: string, method: string, headersJson: string, body: string): Promise<AiProxyResponse>

	/**
	 * Start a streaming HTTP request and emit chunks via DesktopFacade.
	 */
	startStream(requestId: string, url: string, method: string, headersJson: string, body: string): Promise<void>

	/**
	 * Abort an active streaming AI request.
	 */
	abortStream(requestId: string): Promise<void>
}
