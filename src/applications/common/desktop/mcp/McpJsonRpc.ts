import { InvalidParamsError, requireString } from "./McpSchemaValidators.js"
import { McpRegistry } from "./McpToolRegistry.js"

export const JSON_RPC_PARSE_ERROR = -32700
export const JSON_RPC_INVALID_REQUEST = -32600
export const JSON_RPC_METHOD_NOT_FOUND = -32601
export const JSON_RPC_INVALID_PARAMS = -32602
export const JSON_RPC_INTERNAL_ERROR = -32603

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const
const DEFAULT_PROTOCOL_VERSION = "2025-03-26"

type JsonRpcId = string | number | null

interface JsonRpcSuccessResponse {
	readonly jsonrpc: "2.0"
	readonly id: JsonRpcId
	readonly result: unknown
}

interface JsonRpcErrorResponse {
	readonly jsonrpc: "2.0"
	readonly id: JsonRpcId
	readonly error: {
		readonly code: number
		readonly message: string
	}
}

type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse

export interface JsonRpcHttpResult {
	readonly statusCode: number
	readonly body: string | null
}

function makeError(id: JsonRpcId, code: number, message: string): JsonRpcErrorResponse {
	return {
		jsonrpc: "2.0",
		id,
		error: { code, message },
	}
}

function makeSuccess(id: JsonRpcId, result: unknown): JsonRpcSuccessResponse {
	return {
		jsonrpc: "2.0",
		id,
		result,
	}
}

function isValidJsonRpcId(id: unknown): id is JsonRpcId {
	return id === null || typeof id === "string" || (typeof id === "number" && Number.isFinite(id))
}

function negotiateProtocolVersion(rawParams: unknown): string {
	if (rawParams != null && typeof rawParams === "object" && !Array.isArray(rawParams)) {
		const requested = (rawParams as Record<string, unknown>).protocolVersion
		if (typeof requested === "string" && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
			return requested
		}
	}
	return DEFAULT_PROTOCOL_VERSION
}

function assertObjectParams(raw: unknown): Record<string, unknown> {
	if (raw === undefined || raw === null) {
		return {}
	}
	if (typeof raw !== "object" || Array.isArray(raw)) {
		throw new InvalidParamsError("Params must be a JSON object.")
	}
	return raw as Record<string, unknown>
}

async function dispatchSingleMessage(rawMsg: unknown, registry: McpRegistry): Promise<JsonRpcResponse | null> {
	if (rawMsg == null || typeof rawMsg !== "object" || Array.isArray(rawMsg)) {
		return makeError(null, JSON_RPC_INVALID_REQUEST, "Invalid Request: expected JSON-RPC object.")
	}

	const msg = rawMsg as Record<string, unknown>
	const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined
	const id: JsonRpcId = hasId && isValidJsonRpcId(msg.id) ? msg.id : null

	if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || msg.method.length === 0) {
		return makeError(id, JSON_RPC_INVALID_REQUEST, 'Invalid Request: expected jsonrpc="2.0" and non-empty string method.')
	}

	if (hasId && !isValidJsonRpcId(msg.id)) {
		return makeError(null, JSON_RPC_INVALID_REQUEST, "Invalid Request: invalid id type.")
	}

	const isNotification = !hasId
	const method = msg.method

	try {
		const result = await routeMcpMethod(method, msg.params, registry, isNotification)
		if (isNotification) {
			return null
		}
		return makeSuccess(id, result)
	} catch (e) {
		if (isNotification) {
			return null
		}
		if (e instanceof MethodNotFoundError) {
			return makeError(id, JSON_RPC_METHOD_NOT_FOUND, e.message)
		}
		if (e instanceof InvalidParamsError) {
			return makeError(id, JSON_RPC_INVALID_PARAMS, e.message)
		}
		const message = e instanceof Error ? e.message : String(e)
		return makeError(id, JSON_RPC_INTERNAL_ERROR, message)
	}
}

class MethodNotFoundError extends Error {}

async function routeMcpMethod(method: string, rawParams: unknown, registry: McpRegistry, isNotification: boolean): Promise<unknown> {
	// Notifications (including notifications/initialized, notifications/cancelled) succeed silently.
	if (isNotification && method.startsWith("notifications/")) {
		return {}
	}

	switch (method) {
		case "notifications/initialized":
		case "notifications/cancelled":
			return {}

		case "initialize": {
			const protocolVersion = negotiateProtocolVersion(rawParams)
			return {
				protocolVersion,
				capabilities: {
					tools: {},
					resources: {},
					prompts: {},
				},
				serverInfo: {
					name: registry.serverName,
					version: registry.serverVersion,
				},
			}
		}

		case "ping":
			return {}

		case "tools/list":
			return {
				tools: registry.tools.map((t) => ({
					name: t.name,
					title: t.title,
					description: t.description,
					inputSchema: t.inputSchema,
					annotations: t.annotations,
				})),
			}

		case "tools/call": {
			const params = assertObjectParams(rawParams)
			const toolName = requireString(params, "name", { minLength: 1 })
			const tool = registry.toolsByName.get(toolName)
			if (tool == null) {
				throw new InvalidParamsError(`Unknown MCP tool "${toolName}".`)
			}
			return tool.execute(params.arguments)
		}

		case "resources/list":
			return {
				resources: registry.resources.map((r) => ({
					name: r.name,
					uri: r.uri,
					title: r.title,
					description: r.description,
					mimeType: r.mimeType,
				})),
			}

		case "resources/read": {
			const params = assertObjectParams(rawParams)
			const uri = requireString(params, "uri", { minLength: 1 })
			const resource = registry.resourcesByUri.get(uri)
			if (resource == null) {
				throw new InvalidParamsError(`Unknown MCP resource URI "${uri}".`)
			}
			return resource.read()
		}

		case "prompts/list":
			return {
				prompts: registry.prompts.map((p) => ({
					name: p.name,
					title: p.title,
					description: p.description,
					arguments: p.arguments,
				})),
			}

		case "prompts/get": {
			const params = assertObjectParams(rawParams)
			const promptName = requireString(params, "name", { minLength: 1 })
			const prompt = registry.promptsByName.get(promptName)
			if (prompt == null) {
				throw new InvalidParamsError(`Unknown MCP prompt "${promptName}".`)
			}
			return prompt.get(params.arguments)
		}

		default:
			throw new MethodNotFoundError(`Method not found: ${method}`)
	}
}

/**
 * Handles a raw JSON-RPC 2.0 POST body (single request/notification or batch array)
 * according to the MCP Streamable HTTP specification.
 */
export async function handleJsonRpcPayload(rawBody: string, registry: McpRegistry): Promise<JsonRpcHttpResult> {
	let parsed: unknown
	try {
		parsed = JSON.parse(rawBody)
	} catch {
		return {
			statusCode: 200,
			body: JSON.stringify(makeError(null, JSON_RPC_PARSE_ERROR, "Parse error: invalid JSON.")),
		}
	}

	if (Array.isArray(parsed)) {
		if (parsed.length === 0) {
			return {
				statusCode: 200,
				body: JSON.stringify(makeError(null, JSON_RPC_INVALID_REQUEST, "Invalid Request: empty batch array.")),
			}
		}
		const responses: JsonRpcResponse[] = []
		for (const item of parsed) {
			const res = await dispatchSingleMessage(item, registry)
			if (res != null) {
				responses.push(res)
			}
		}
		if (responses.length === 0) {
			return { statusCode: 202, body: null }
		}
		return {
			statusCode: 200,
			body: JSON.stringify(responses),
		}
	}

	const response = await dispatchSingleMessage(parsed, registry)
	if (response == null) {
		return { statusCode: 202, body: null }
	}
	return {
		statusCode: 200,
		body: JSON.stringify(response),
	}
}
