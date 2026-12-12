/* generated file, don't edit. */

import { McpBridgeFacade } from "@tutao/native-bridge/generatedIpc/types"

interface NativeInterface {
	invokeNative(requestType: string, args: unknown[]): Promise<any>
}
export class McpBridgeFacadeSendDispatcher implements McpBridgeFacade {
	constructor(private readonly transport: NativeInterface) {}
	async searchEmails(...args: Parameters<McpBridgeFacade["searchEmails"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "searchEmails", ...args])
	}
	async getEmailThread(...args: Parameters<McpBridgeFacade["getEmailThread"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "getEmailThread", ...args])
	}
	async createDraftReply(...args: Parameters<McpBridgeFacade["createDraftReply"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "createDraftReply", ...args])
	}
	async listMailFolders(...args: Parameters<McpBridgeFacade["listMailFolders"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listMailFolders", ...args])
	}
	async listRecentEmails(...args: Parameters<McpBridgeFacade["listRecentEmails"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listRecentEmails", ...args])
	}
	async createDraftEmail(...args: Parameters<McpBridgeFacade["createDraftEmail"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "createDraftEmail", ...args])
	}
	async updateDraftEmail(...args: Parameters<McpBridgeFacade["updateDraftEmail"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "updateDraftEmail", ...args])
	}
	async listLabels(...args: Parameters<McpBridgeFacade["listLabels"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listLabels", ...args])
	}
	async applyMailLabel(...args: Parameters<McpBridgeFacade["applyMailLabel"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "applyMailLabel", ...args])
	}
	async readEmailAttachmentText(...args: Parameters<McpBridgeFacade["readEmailAttachmentText"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "readEmailAttachmentText", ...args])
	}
	async listDrafts(...args: Parameters<McpBridgeFacade["listDrafts"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listDrafts", ...args])
	}
	async listCalendarEvents(...args: Parameters<McpBridgeFacade["listCalendarEvents"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listCalendarEvents", ...args])
	}
	async listCalendars(...args: Parameters<McpBridgeFacade["listCalendars"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listCalendars", ...args])
	}
	async checkAvailability(...args: Parameters<McpBridgeFacade["checkAvailability"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "checkAvailability", ...args])
	}
	async createCalendarEvent(...args: Parameters<McpBridgeFacade["createCalendarEvent"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "createCalendarEvent", ...args])
	}
	async searchCalendarEvents(...args: Parameters<McpBridgeFacade["searchCalendarEvents"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "searchCalendarEvents", ...args])
	}
	async updateCalendarEvent(...args: Parameters<McpBridgeFacade["updateCalendarEvent"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "updateCalendarEvent", ...args])
	}
	async searchContacts(...args: Parameters<McpBridgeFacade["searchContacts"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "searchContacts", ...args])
	}
	async getContactDetails(...args: Parameters<McpBridgeFacade["getContactDetails"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "getContactDetails", ...args])
	}
	async createContact(...args: Parameters<McpBridgeFacade["createContact"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "createContact", ...args])
	}
	async searchDriveFiles(...args: Parameters<McpBridgeFacade["searchDriveFiles"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "searchDriveFiles", ...args])
	}
	async readDriveFile(...args: Parameters<McpBridgeFacade["readDriveFile"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "readDriveFile", ...args])
	}
	async listDriveFolder(...args: Parameters<McpBridgeFacade["listDriveFolder"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listDriveFolder", ...args])
	}
	async createDriveTextFile(...args: Parameters<McpBridgeFacade["createDriveTextFile"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "createDriveTextFile", ...args])
	}
	async updateDriveTextFile(...args: Parameters<McpBridgeFacade["updateDriveTextFile"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "updateDriveTextFile", ...args])
	}
	async createDriveFolder(...args: Parameters<McpBridgeFacade["createDriveFolder"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "createDriveFolder", ...args])
	}
	async readDriveDocumentText(...args: Parameters<McpBridgeFacade["readDriveDocumentText"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "readDriveDocumentText", ...args])
	}
	async listRecentDriveFiles(...args: Parameters<McpBridgeFacade["listRecentDriveFiles"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "listRecentDriveFiles", ...args])
	}
	async getDailyBriefing(...args: Parameters<McpBridgeFacade["getDailyBriefing"]>) {
		return this.transport.invokeNative("ipc", ["McpBridgeFacade", "getDailyBriefing", ...args])
	}
}
