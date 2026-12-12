import http, { IncomingMessage, ServerResponse } from "node:http"
import type { AddressInfo, Socket } from "node:net"
import { DesktopConfigKey } from "@tutao/app-env"
import { McpBridgeFacade, McpServerFacade, McpServerStatus, McpToolInvocationLog } from "@tutao/native-bridge/generatedIpc/types"
import { DesktopConfig } from "../config/DesktopConfig.js"
import { log } from "../DesktopLog.js"
import { McpAuthStore } from "./McpAuthStore.js"
import { handleJsonRpcPayload } from "./McpJsonRpc.js"
import { createTutaMcpRegistry, McpInvocationLogBuffer, McpRegistry } from "./McpToolRegistry.js"

const TAG = "[DesktopMcpServer]"

export const MCP_BIND_HOST = "127.0.0.1"
export const DEFAULT_MCP_PORT = 38420
export const MCP_ENDPOINT_PATH = "/mcp"
export const MAX_REQUEST_BODY_BYTES = 1024 * 1024 // 1 MB

export interface DesktopMcpServerOptions {
	preferredPort?: number
	allowedOrigins?: readonly string[]
	serverVersion?: string
}

class PayloadTooLargeError extends Error {
	constructor() {
		super("Payload Too Large: request body exceeds 1 MB limit")
		this.name = "PayloadTooLargeError"
	}
}

/**
 * Local, loopback-only (127.0.0.1) Streamable HTTP + JSON-RPC 2.0 MCP server for Tuta Desktop.
 * Built strictly on Node's built-in node:http and node:crypto with zero external MCP/HTTP/schema dependencies.
 */
export class DesktopMcpServer implements McpServerFacade {
	private readonly preferredPort: number
	private readonly allowedOrigins: Set<string>
	private readonly serverVersion: string

	private httpServer: http.Server | null = null
	private registry: McpRegistry | null = null
	private activeSockets: Set<Socket> = new Set()
	private boundPort: number | null = null
	private enabled: boolean = false
	private lastError: string | null = null
	private lifecycleChain: Promise<void> = Promise.resolve()

	constructor(
		private readonly conf: Pick<DesktopConfig, "getVar" | "setVar">,
		private readonly authStore: McpAuthStore,
		private readonly logBuffer: McpInvocationLogBuffer,
		private readonly getBridge: () => McpBridgeFacade | null,
		options?: DesktopMcpServerOptions,
	) {
		this.preferredPort = options?.preferredPort ?? DEFAULT_MCP_PORT
		this.allowedOrigins = new Set((options?.allowedOrigins ?? []).map((o) => o.toLowerCase()))
		this.serverVersion = options?.serverVersion ?? "1.0.0"
	}

	async initFromConfig(): Promise<void> {
		const enabled = Boolean(await this.conf.getVar(DesktopConfigKey.mcpServerEnabled))
		this.enabled = enabled
		if (enabled) {
			await this.start()
		}
	}

	async getStatus(): Promise<McpServerStatus> {
		if (this.boundPort == null) {
			const persisted = Boolean(await this.conf.getVar(DesktopConfigKey.mcpServerEnabled))
			this.enabled = persisted
		}
		return this.buildStatus()
	}

	async setEnabled(enabled: boolean): Promise<McpServerStatus> {
		this.enabled = enabled
		await this.conf.setVar(DesktopConfigKey.mcpServerEnabled, enabled)
		if (enabled) {
			await this.start()
		} else {
			await this.stop()
		}
		return this.buildStatus()
	}

	async getToken(): Promise<string> {
		return this.authStore.getOrCreateToken()
	}

	async regenerateToken(): Promise<string> {
		return this.authStore.regenerateToken()
	}

	async getInvocationLogs(): Promise<McpToolInvocationLog[]> {
		return this.logBuffer.getEntries()
	}

	async start(): Promise<void> {
		const next = this.lifecycleChain.then(() => this.doStart())
		this.lifecycleChain = next.catch(() => {})
		return next
	}

	async stop(): Promise<void> {
		const next = this.lifecycleChain.then(() => this.doStop())
		this.lifecycleChain = next.catch(() => {})
		return next
	}

	private buildStatus(): McpServerStatus {
		const running = this.httpServer != null && this.httpServer.listening && this.boundPort != null
		return {
			enabled: this.enabled,
			running,
			port: this.boundPort,
			url: running && this.boundPort != null ? `http://${MCP_BIND_HOST}:${this.boundPort}${MCP_ENDPOINT_PATH}` : null,
			lastError: this.lastError,
		}
	}

	private async doStart(): Promise<void> {
		if (this.httpServer != null && this.httpServer.listening) {
			return
		}

		this.lastError = null
		await this.authStore.getOrCreateToken()

		const registry = createTutaMcpRegistry({
			getBridge: this.getBridge,
			logBuffer: this.logBuffer,
			serverVersion: this.serverVersion,
		})

		const server = http.createServer((req, res) => {
			void this.handleHttpRequest(req, res, registry)
		})

		server.on("connection", (socket) => {
			this.activeSockets.add(socket)
			socket.on("close", () => {
				this.activeSockets.delete(socket)
			})
		})

		try {
			const port = await this.listenWithEphemeralFallback(server, this.preferredPort)
			this.registry = registry
			this.httpServer = server
			this.boundPort = port
			log.debug(TAG, `Listening on http://${MCP_BIND_HOST}:${port}${MCP_ENDPOINT_PATH}`)
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e)
			this.lastError = message
			server.close()
			throw e
		}
	}

	private async doStop(): Promise<void> {
		const server = this.httpServer
		this.httpServer = null
		this.registry = null
		this.boundPort = null

		for (const socket of this.activeSockets) {
			socket.destroy()
		}
		this.activeSockets.clear()

		if (server != null) {
			await new Promise<void>((resolve) => {
				server.close(() => resolve())
			})
		}
	}

	private async listenWithEphemeralFallback(server: http.Server, port: number): Promise<number> {
		try {
			return await listenOnce(server, port, MCP_BIND_HOST)
		} catch (e) {
			const code = (e as NodeJS.ErrnoException | null)?.code
			if (port !== 0 && code === "EADDRINUSE") {
				log.debug(TAG, `Port ${port} already in use; falling back to ephemeral loopback port`)
				return await listenOnce(server, 0, MCP_BIND_HOST)
			}
			throw e
		}
	}

	private async handleHttpRequest(req: IncomingMessage, res: ServerResponse, registry: McpRegistry): Promise<void> {
		let pathname: string
		try {
			pathname = new URL(req.url ?? "/", `http://${MCP_BIND_HOST}`).pathname
		} catch {
			writeJsonError(res, 400, "Bad Request: invalid URL")
			return
		}

		if (pathname !== MCP_ENDPOINT_PATH) {
			writeJsonError(res, 404, "Not Found")
			return
		}

		if (!this.isValidHostHeader(req.headers.host)) {
			writeJsonError(res, 403, "Forbidden: invalid Host header")
			return
		}

		if (!this.isAllowedOrigin(req.headers.origin)) {
			writeJsonError(res, 403, "Forbidden: Origin not allowed")
			return
		}

		const authorized = await this.authStore.verifyBearerHeader(req.headers.authorization)
		if (!authorized) {
			res.writeHead(401, {
				"Content-Type": "application/json",
				"WWW-Authenticate": "Bearer",
			})
			res.end(JSON.stringify({ error: "Unauthorized" }))
			return
		}

		const method = (req.method ?? "GET").toUpperCase()
		if (method === "DELETE") {
			res.writeHead(204)
			res.end()
			return
		}

		if (method !== "POST") {
			res.writeHead(405, {
				"Content-Type": "application/json",
				Allow: "POST, DELETE",
			})
			res.end(JSON.stringify({ error: "Method Not Allowed" }))
			return
		}

		let rawBody: string
		try {
			rawBody = await readRequestBodyWithLimit(req, MAX_REQUEST_BODY_BYTES)
		} catch (e) {
			if (e instanceof PayloadTooLargeError) {
				writeJsonError(res, 413, e.message)
				return
			}
			writeJsonError(res, 400, e instanceof Error ? e.message : "Failed to read request body")
			return
		}

		const rpcResult = await handleJsonRpcPayload(rawBody, registry)
		if (rpcResult.statusCode === 202 || rpcResult.body == null) {
			res.writeHead(202)
			res.end()
			return
		}

		res.writeHead(200, { "Content-Type": "application/json" })
		res.end(rpcResult.body)
	}

	private isValidHostHeader(hostHeader: string | string[] | undefined): boolean {
		if (typeof hostHeader !== "string" || this.boundPort == null) {
			return false
		}
		const normalized = hostHeader.trim().toLowerCase()
		return normalized === `127.0.0.1:${this.boundPort}` || normalized === `localhost:${this.boundPort}`
	}

	private isAllowedOrigin(originHeader: string | string[] | undefined): boolean {
		if (originHeader === undefined) {
			return true
		}
		if (typeof originHeader !== "string") {
			return false
		}
		const normalized = originHeader.trim().toLowerCase()
		return this.allowedOrigins.has(normalized)
	}
}

function readRequestBodyWithLimit(req: IncomingMessage, maxBytes: number): Promise<string> {
	const declaredLengthHeader = req.headers["content-length"]
	if (typeof declaredLengthHeader === "string") {
		const declaredLength = Number.parseInt(declaredLengthHeader, 10)
		if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
			req.resume()
			return Promise.reject(new PayloadTooLargeError())
		}
	}

	return new Promise<string>((resolve, reject) => {
		const chunks: Buffer[] = []
		let totalBytes = 0
		let rejected = false

		req.on("data", (chunk: Buffer) => {
			if (rejected) return
			totalBytes += chunk.byteLength
			if (totalBytes > maxBytes) {
				rejected = true
				req.resume()
				reject(new PayloadTooLargeError())
				return
			}
			chunks.push(chunk)
		})

		req.on("end", () => {
			if (rejected) return
			resolve(Buffer.concat(chunks).toString("utf8"))
		})

		req.on("error", (err) => {
			if (rejected) return
			rejected = true
			reject(err)
		})
	})
}

function listenOnce(server: http.Server, port: number, host: string): Promise<number> {
	return new Promise<number>((resolve, reject) => {
		const onError = (err: Error) => {
			server.removeListener("listening", onListening)
			reject(err)
		}
		const onListening = () => {
			server.removeListener("error", onError)
			const addr = server.address() as AddressInfo | null
			if (addr == null || typeof addr === "string") {
				reject(new Error("MCP server bound without TCP port"))
				return
			}
			resolve(addr.port)
		}
		server.once("error", onError)
		server.once("listening", onListening)
		server.listen(port, host)
	})
}

function writeJsonError(res: ServerResponse, statusCode: number, message: string): void {
	res.writeHead(statusCode, { "Content-Type": "application/json" })
	res.end(JSON.stringify({ error: message }))
}
