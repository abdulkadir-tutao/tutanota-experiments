/* generated file, don't edit. */

import { AiComposeFacade } from "@tutao/native-bridge/generatedIpc/types"

export class AiComposeFacadeReceiveDispatcher {
	constructor(private readonly facade: AiComposeFacade) {}
	async dispatch(method: string, arg: Array<any>): Promise<any> {
		switch (method) {
			case "getApiKey": {
				return this.facade.getApiKey()
			}
			case "setApiKey": {
				const apiKey: string = arg[0]
				return this.facade.setApiKey(apiKey)
			}
			case "clearApiKey": {
				return this.facade.clearApiKey()
			}
			case "request": {
				const url: string = arg[0]
				const method: string = arg[1]
				const headersJson: string = arg[2]
				const body: string = arg[3]
				return this.facade.request(url, method, headersJson, body)
			}
			case "startStream": {
				const requestId: string = arg[0]
				const url: string = arg[1]
				const method: string = arg[2]
				const headersJson: string = arg[3]
				const body: string = arg[4]
				return this.facade.startStream(requestId, url, method, headersJson, body)
			}
			case "abortStream": {
				const requestId: string = arg[0]
				return this.facade.abortStream(requestId)
			}
		}
	}
}
