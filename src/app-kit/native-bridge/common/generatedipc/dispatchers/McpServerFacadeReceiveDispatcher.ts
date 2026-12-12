/* generated file, don't edit. */

import { McpServerFacade } from "@tutao/native-bridge/generatedIpc/types"

export class McpServerFacadeReceiveDispatcher {
	constructor(private readonly facade: McpServerFacade) {}
	async dispatch(method: string, arg: Array<any>): Promise<any> {
		switch (method) {
			case "getStatus": {
				return this.facade.getStatus()
			}
			case "setEnabled": {
				const enabled: boolean = arg[0]
				return this.facade.setEnabled(enabled)
			}
			case "getToken": {
				return this.facade.getToken()
			}
			case "regenerateToken": {
				return this.facade.regenerateToken()
			}
			case "getInvocationLogs": {
				return this.facade.getInvocationLogs()
			}
		}
	}
}
