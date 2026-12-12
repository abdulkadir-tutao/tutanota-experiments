/* generated file, don't edit. */

import { McpServerFacade } from "@tutao/native-bridge/generatedIpc/types"

interface NativeInterface {
	invokeNative(requestType: string, args: unknown[]): Promise<any>
}
export class McpServerFacadeSendDispatcher implements McpServerFacade {
	constructor(private readonly transport: NativeInterface) {}
	async getStatus(...args: Parameters<McpServerFacade["getStatus"]>) {
		return this.transport.invokeNative("ipc", ["McpServerFacade", "getStatus", ...args])
	}
	async setEnabled(...args: Parameters<McpServerFacade["setEnabled"]>) {
		return this.transport.invokeNative("ipc", ["McpServerFacade", "setEnabled", ...args])
	}
	async getToken(...args: Parameters<McpServerFacade["getToken"]>) {
		return this.transport.invokeNative("ipc", ["McpServerFacade", "getToken", ...args])
	}
	async regenerateToken(...args: Parameters<McpServerFacade["regenerateToken"]>) {
		return this.transport.invokeNative("ipc", ["McpServerFacade", "regenerateToken", ...args])
	}
	async getInvocationLogs(...args: Parameters<McpServerFacade["getInvocationLogs"]>) {
		return this.transport.invokeNative("ipc", ["McpServerFacade", "getInvocationLogs", ...args])
	}
}
