import { MockBackendBridge } from "./mock-bridge"
import type { MailSortOrder, OfflineMutation, SearchQuery, SyncDelta } from "./types"

export interface WorkerRpcRequest {
	id: number
	method:
		| "getTranslations"
		| "listLocales"
		| "login"
		| "triggerSync"
		| "listFolders"
		| "getMailSlice"
		| "getMailSliceRaw"
		| "searchMails"
		| "getMailBody"
		| "getAttachmentBytes"
		| "enqueueMutation"
	params: Record<string, unknown>
}

export type WorkerOutboundMessage =
	| {
			type: "rpc"
			id: number
			ok: true
			result: unknown
	  }
	| {
			type: "rpc"
			id: number
			ok: false
			error: string
	  }
	| {
			type: "delta"
			delta: SyncDelta
	  }

interface WorkerPortScope {
	postMessage(message: unknown, transfer?: Transferable[]): void
	onmessage: ((event: MessageEvent<WorkerRpcRequest>) => void) | null
}

const workerScope = self as unknown as WorkerPortScope
const backend = new MockBackendBridge(10_000)

void backend.subscribeUpdates((delta) => {
	const message: WorkerOutboundMessage = { type: "delta", delta }
	workerScope.postMessage(message)
})

workerScope.onmessage = async (event: MessageEvent<WorkerRpcRequest>) => {
	const { id, method, params } = event.data
	try {
		let result: unknown
		const transfer: Transferable[] = []

		switch (method) {
			case "getTranslations":
				result = await backend.getTranslations(String(params.locale))
				break
			case "listLocales":
				result = await backend.listLocales()
				break
			case "login":
				result = await backend.login(String(params.baseUrl), String(params.mailAddress), String(params.passphrase))
				break
			case "triggerSync":
				await backend.triggerSync()
				result = undefined
				break
			case "listFolders":
				result = await backend.listFolders()
				break
			case "getMailSlice":
				result = await backend.getMailSlice(
					String(params.folderId),
					Number(params.offset),
					Number(params.limit),
					params.sort as MailSortOrder | undefined,
				)
				break
			case "getMailSliceRaw": {
				const buffer = await backend.getMailSliceRaw(
					String(params.folderId),
					Number(params.offset),
					Number(params.limit),
					params.sort as MailSortOrder | undefined,
				)
				result = buffer
				transfer.push(buffer)
				break
			}
			case "searchMails":
				result = await backend.searchMails(params.query as SearchQuery)
				break
			case "getMailBody":
				result = await backend.getMailBody(String(params.mailId))
				break
			case "getAttachmentBytes": {
				const buffer = await backend.getAttachmentBytes(String(params.mailId), String(params.attachmentId))
				result = buffer
				transfer.push(buffer)
				break
			}
			case "enqueueMutation":
				result = await backend.enqueueMutation(params.mutation as OfflineMutation)
				break
			default:
				throw new Error(`Unknown worker RPC method: ${String(method)}`)
		}

		const response: WorkerOutboundMessage = {
			type: "rpc",
			id,
			ok: true,
			result,
		}
		workerScope.postMessage(response, transfer)
	} catch (err) {
		const response: WorkerOutboundMessage = {
			type: "rpc",
			id,
			ok: false,
			error: err instanceof Error ? err.message : String(err),
		}
		workerScope.postMessage(response)
	}
}
