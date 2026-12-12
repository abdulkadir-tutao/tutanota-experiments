/* generated file, don't edit. */

import { McpUpdateDraftInput } from "../types/McpUpdateDraftInput"
import { McpCreateEventInput } from "../types/McpCreateEventInput"
import { McpUpdateEventInput } from "../types/McpUpdateEventInput"
import { McpCreateContactInput } from "../types/McpCreateContactInput"
import { McpUpdateDriveFileInput } from "../types/McpUpdateDriveFileInput"
import { McpBridgeFacade } from "@tutao/native-bridge/generatedIpc/types"

export class McpBridgeFacadeReceiveDispatcher {
	constructor(private readonly facade: McpBridgeFacade) {}
	async dispatch(method: string, arg: Array<any>): Promise<any> {
		switch (method) {
			case "searchEmails": {
				const query: string = arg[0]
				const folderName: string | null = arg[1]
				const limit: number = arg[2]
				return this.facade.searchEmails(query, folderName, limit)
			}
			case "getEmailThread": {
				const mailId: string = arg[0]
				return this.facade.getEmailThread(mailId)
			}
			case "createDraftReply": {
				const mailId: string = arg[0]
				const bodyText: string = arg[1]
				return this.facade.createDraftReply(mailId, bodyText)
			}
			case "listMailFolders": {
				return this.facade.listMailFolders()
			}
			case "listRecentEmails": {
				const folderId: string | null = arg[0]
				const unreadOnly: boolean = arg[1]
				const limit: number = arg[2]
				return this.facade.listRecentEmails(folderId, unreadOnly, limit)
			}
			case "createDraftEmail": {
				const to: ReadonlyArray<string> = arg[0]
				const cc: ReadonlyArray<string> = arg[1]
				const subject: string = arg[2]
				const bodyText: string = arg[3]
				return this.facade.createDraftEmail(to, cc, subject, bodyText)
			}
			case "updateDraftEmail": {
				const input: McpUpdateDraftInput = arg[0]
				return this.facade.updateDraftEmail(input)
			}
			case "listLabels": {
				return this.facade.listLabels()
			}
			case "applyMailLabel": {
				const mailId: string = arg[0]
				const labelId: string = arg[1]
				const remove: boolean = arg[2]
				return this.facade.applyMailLabel(mailId, labelId, remove)
			}
			case "readEmailAttachmentText": {
				const mailId: string = arg[0]
				const attachmentId: string = arg[1]
				return this.facade.readEmailAttachmentText(mailId, attachmentId)
			}
			case "listDrafts": {
				const limit: number = arg[0]
				return this.facade.listDrafts(limit)
			}
			case "listCalendarEvents": {
				const startIso: string = arg[0]
				const endIso: string = arg[1]
				return this.facade.listCalendarEvents(startIso, endIso)
			}
			case "listCalendars": {
				return this.facade.listCalendars()
			}
			case "checkAvailability": {
				const startIso: string = arg[0]
				const endIso: string = arg[1]
				const minDurationMinutes: number = arg[2]
				return this.facade.checkAvailability(startIso, endIso, minDurationMinutes)
			}
			case "createCalendarEvent": {
				const input: McpCreateEventInput = arg[0]
				return this.facade.createCalendarEvent(input)
			}
			case "searchCalendarEvents": {
				const query: string = arg[0]
				const startIso: string | null = arg[1]
				const endIso: string | null = arg[2]
				const limit: number = arg[3]
				return this.facade.searchCalendarEvents(query, startIso, endIso, limit)
			}
			case "updateCalendarEvent": {
				const input: McpUpdateEventInput = arg[0]
				return this.facade.updateCalendarEvent(input)
			}
			case "searchContacts": {
				const query: string = arg[0]
				const limit: number = arg[1]
				return this.facade.searchContacts(query, limit)
			}
			case "getContactDetails": {
				const contactId: string = arg[0]
				return this.facade.getContactDetails(contactId)
			}
			case "createContact": {
				const input: McpCreateContactInput = arg[0]
				return this.facade.createContact(input)
			}
			case "searchDriveFiles": {
				const query: string = arg[0]
				const limit: number = arg[1]
				return this.facade.searchDriveFiles(query, limit)
			}
			case "readDriveFile": {
				const fileId: string = arg[0]
				return this.facade.readDriveFile(fileId)
			}
			case "listDriveFolder": {
				const folderId: string | null = arg[0]
				return this.facade.listDriveFolder(folderId)
			}
			case "createDriveTextFile": {
				const folderId: string | null = arg[0]
				const filename: string = arg[1]
				const content: string = arg[2]
				return this.facade.createDriveTextFile(folderId, filename, content)
			}
			case "updateDriveTextFile": {
				const input: McpUpdateDriveFileInput = arg[0]
				return this.facade.updateDriveTextFile(input)
			}
			case "createDriveFolder": {
				const parentFolderId: string | null = arg[0]
				const name: string = arg[1]
				return this.facade.createDriveFolder(parentFolderId, name)
			}
			case "readDriveDocumentText": {
				const fileId: string = arg[0]
				return this.facade.readDriveDocumentText(fileId)
			}
			case "listRecentDriveFiles": {
				const limit: number = arg[0]
				return this.facade.listRecentDriveFiles(limit)
			}
			case "getDailyBriefing": {
				const maxUnread: number = arg[0]
				return this.facade.getDailyBriefing(maxUnread)
			}
		}
	}
}
