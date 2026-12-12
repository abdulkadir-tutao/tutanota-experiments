/* generated file, don't edit. */

import { AiComposeFacade } from "@tutao/native-bridge/generatedIpc/types"

interface NativeInterface {
	invokeNative(requestType: string, args: unknown[]): Promise<any>
}
export class AiComposeFacadeSendDispatcher implements AiComposeFacade {
	constructor(private readonly transport: NativeInterface) {}
	async getApiKey(...args: Parameters<AiComposeFacade["getApiKey"]>) {
		return this.transport.invokeNative("ipc", ["AiComposeFacade", "getApiKey", ...args])
	}
	async setApiKey(...args: Parameters<AiComposeFacade["setApiKey"]>) {
		return this.transport.invokeNative("ipc", ["AiComposeFacade", "setApiKey", ...args])
	}
	async clearApiKey(...args: Parameters<AiComposeFacade["clearApiKey"]>) {
		return this.transport.invokeNative("ipc", ["AiComposeFacade", "clearApiKey", ...args])
	}
	async request(...args: Parameters<AiComposeFacade["request"]>) {
		return this.transport.invokeNative("ipc", ["AiComposeFacade", "request", ...args])
	}
	async startStream(...args: Parameters<AiComposeFacade["startStream"]>) {
		return this.transport.invokeNative("ipc", ["AiComposeFacade", "startStream", ...args])
	}
	async abortStream(...args: Parameters<AiComposeFacade["abortStream"]>) {
		return this.transport.invokeNative("ipc", ["AiComposeFacade", "abortStream", ...args])
	}
}
