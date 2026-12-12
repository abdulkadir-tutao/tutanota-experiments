/**
 * HTTP response returned by desktop AI proxy.
 */
export interface AiProxyResponse {
	readonly status: number
	readonly body: string
}
