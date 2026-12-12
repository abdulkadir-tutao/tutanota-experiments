import {
	CalendarEventTypeRef,
	ContactTypeRef,
	ConversationEntryTypeRef,
	createCalendarEvent as createCalendarEventEntity,
	createContact,
	createContactAddress,
	createContactMailAddress,
	createContactPhoneNumber,
	FileTypeRef,
	Mail,
	MailboxProperties,
	MailSet,
	MailSetEntryTypeRef,
	MailSetTypeRef,
	MailTypeRef,
} from "@tutao/entities/tutanota"
import { UserAlarmInfoTypeRef } from "@tutao/entities/sys"
import { DriveFile, DriveFileTypeRef, DriveFolderTypeRef, DriveGroupRoot, DriveGroupRootTypeRef } from "@tutao/entities/drive"
import { CUSTOM_MAX_ID, elementIdPart, elementIdToId, GENERATED_MAX_ID, getElementId, idToElementId, isSameId, listIdPart } from "@tutao/meta"
import { NotFoundError } from "@tutao/rest-client/error"
import { assertNotNull, first, groupByAndMap, isEmpty, lastThrow, ofClass, promiseMap } from "@tutao/utils"
import { ArchiveDataType, GroupType } from "../../../entities/sys/Utils"
import {
	McpAttachmentTextResult,
	McpBridgeFacade,
	McpCalendarEvent,
	McpCalendarInfo,
	McpContactDetails,
	McpContactSummary,
	McpCreateContactInput,
	McpCreateEventInput,
	McpDailyBriefing,
	McpDocumentTextResult,
	McpDraftResult,
	McpDraftSummary,
	McpDriveFileContent,
	McpDriveItem,
	McpMailFolder,
	McpMailLabel,
	McpMailSummary,
	McpMailThread,
	McpTimeSlot,
	McpUpdateDraftInput,
	McpUpdateDriveFileInput,
	McpUpdateEventInput,
} from "@tutao/native-bridge/generatedIpc/types"
import { createReferencingInstance } from "../../../entities/storage/BlobUtils"
import { ContactAddressType, ContactPhoneNumberType, ConversationType, MailMethod, MailSetKind, MailState } from "../../../entities/tutanota/Utils"
import { EntityClient, loadMultipleFromLists } from "../../../platform-kit/network/EntityClient"
import { getMailBodyText } from "../api/common/CommonMailUtils"
import { createDataFile } from "../api/worker/utils/DataFile"
import { SearchCategoryType } from "../api/worker/search/SearchTypes"
import { LoginController } from "../api/main/LoginController"
import { CalendarFacade } from "../api/worker/facades/lazy/CalendarFacade"
import { BlobFacade } from "../api/worker/facades/lazy/BlobFacade"
import { MailFacade } from "../api/worker/facades/lazy/MailFacade"
import { DriveFacade } from "../api/worker/facades/lazy/DriveFacade"
import { generateUid, getEventStart, getMonthRange, getTimeZone } from "../calendar/date/CalendarUtils"
import { DaysToEvents } from "../calendar/date/CalendarEventsRepository"
import { isAllDayEvent } from "../api/common/utils/CommonCalendarUtils"
import { extractDocumentText } from "../ai/DocumentTextExtractor"
import { ContactModel } from "../contactsFunctionality/ContactModel"
import { MailboxCounters, MailboxDetail, MailboxModel } from "../mailFunctionality/MailboxModel"
import { getDefaultSender, getEnabledMailAddressesWithUser } from "../mailFunctionality/SharedMailUtils"
import { htmlToCleanPlainText, plainTextToEditorHtml } from "../ai/AiContextSanitizer"
import type { SendMailModel } from "../mailFunctionality/SendMailModel"
import type { CalendarInfo, CalendarModel } from "../../calendar-app/calendar/model/CalendarModel"
import type { SearchFacade } from "../../mail-app/workerUtils/index/SearchFacade"
import { computeFreeTimeSlots } from "./McpCalendarUtils"
import { decodeUtf8DriveContent, validateDriveFileForMcpRead, validateDriveFilenameForCreate, validateDriveTextContentForCreate } from "./McpDriveFilter"

const MAX_THREAD_MESSAGES = 25
const MAX_EMAIL_BODY_CHARS = 8000
const MAX_CALENDAR_SPAN_DAYS = 366
const LOCKED_SESSION_MESSAGE = "Tuta Desktop is locked or logged out. Unlock the app to use Tuta MCP tools."

const SYSTEM_FOLDER_NAMES: Record<string, MailSetKind> = {
	inbox: MailSetKind.INBOX,
	sent: MailSetKind.SENT,
	draft: MailSetKind.DRAFT,
	drafts: MailSetKind.DRAFT,
	trash: MailSetKind.TRASH,
	archive: MailSetKind.ARCHIVE,
	spam: MailSetKind.SPAM,
	scheduled: MailSetKind.SCHEDULED,
}

const FOLDER_KIND_LABELS: Record<string, string> = {
	[MailSetKind.INBOX]: "Inbox",
	[MailSetKind.SENT]: "Sent",
	[MailSetKind.DRAFT]: "Drafts",
	[MailSetKind.TRASH]: "Trash",
	[MailSetKind.ARCHIVE]: "Archive",
	[MailSetKind.SPAM]: "Spam",
	[MailSetKind.SCHEDULED]: "Scheduled",
	[MailSetKind.CUSTOM]: "Custom",
	[MailSetKind.LABEL]: "Label",
	[MailSetKind.IMPORTED]: "Imported",
}

export interface WebMcpBridgeFacadeDeps {
	logins: LoginController
	entityClient: EntityClient
	mailFacade: MailFacade
	mailboxModel: MailboxModel
	createSendMailModel: (mailboxDetails: MailboxDetail, mailboxProperties: MailboxProperties) => Promise<SendMailModel>
	getCalendarModel: () => Promise<CalendarModel>
	calendarFacade: CalendarFacade
	blobFacade: BlobFacade
	getDriveFacade: () => DriveFacade
	getContactModel: () => ContactModel
	getSearchFacade: () => SearchFacade | null
	getMailboxCounters?: () => MailboxCounters
}

/**
 * Strongly typed web/renderer implementation of McpBridgeFacade.
 * Executes inside the unlocked session using existing decrypted facades/models
 * so private keys never leave Tuta's cryptographic boundary.
 */
export class WebMcpBridgeFacade implements McpBridgeFacade {
	constructor(private readonly deps: WebMcpBridgeFacadeDeps) {}

	async searchEmails(query: string, folderName: string | null, limit: number): Promise<McpMailSummary[]> {
		this.assertUnlocked()
		const trimmedQuery = query.trim()
		if (trimmedQuery.length === 0) {
			throw new Error("Search query must not be empty.")
		}
		const clampedLimit = clampLimit(limit, 10, 50)

		const searchFacade = this.deps.getSearchFacade()
		if (searchFacade == null) {
			throw new Error("Mail search is only available when the Tuta Mail window is open and active.")
		}

		const folderIds = await this.resolveFolderIds(folderName)
		if (folderName != null && folderName.trim().length > 0 && folderIds.length === 0) {
			return []
		}

		const searchResult = await searchFacade.search(
			trimmedQuery,
			{
				type: SearchCategoryType.mail,
				start: null,
				end: null,
				field: null,
				attributeIds: null,
				folderIds,
				eventSeries: null,
			},
			{ maxResults: clampedLimit },
		)

		const matchedIds = searchResult.results.slice(0, clampedLimit * 2)
		const grouped = groupByAndMap(matchedIds, listIdPart, elementIdPart)
		const loadedMails = (
			await promiseMap(
				grouped,
				([listId, elementIds]) =>
					this.deps.entityClient.loadMultiple(MailTypeRef, listId, elementIds).catch(ofClass(NotFoundError, () => [] as Mail[])),
				{ concurrency: 2 },
			)
		).flat()

		loadedMails.sort((a, b) => b.receivedDate.getTime() - a.receivedDate.getTime())
		return loadedMails.slice(0, clampedLimit).map(toMailSummary)
	}

	async listMailFolders(): Promise<McpMailFolder[]> {
		this.assertUnlocked()
		const mailboxes = await this.deps.mailboxModel.getMailboxDetails()
		const counters = this.deps.getMailboxCounters?.() ?? {}
		const folders: McpMailFolder[] = []

		for (const mailbox of mailboxes) {
			const mailSetsList = mailbox.mailbox.mailSets?.mailSets
			if (mailSetsList == null) {
				continue
			}
			const mailGroupId = elementIdToId(mailbox.mailGroup._id)
			const groupCounters = counters[mailGroupId] ?? {}
			const mailSets = await this.deps.entityClient.loadAll(MailSetTypeRef, mailSetsList)
			for (const mailSet of mailSets) {
				const elementId = elementIdPart(mailSet._id)
				const folderType = FOLDER_KIND_LABELS[mailSet.folderType] ?? "Custom"
				const name = mailSet.name.trim().length > 0 ? mailSet.name : folderType
				folders.push({
					id: formatIdTuple(mailSet._id),
					name,
					folderType,
					unreadCount: groupCounters[elementId] ?? 0,
				})
			}
		}

		return folders
	}

	async listRecentEmails(folderId: string | null, unreadOnly: boolean, limit: number): Promise<McpMailSummary[]> {
		this.assertUnlocked()
		const clampedLimit = clampLimit(limit, 20, 50)
		const targetFolder = await this.resolveTargetMailSet(folderId)
		if (targetFolder == null) {
			throw new Error(folderId ? `Mail folder "${folderId}" was not found.` : "Inbox folder could not be found.")
		}

		const collected: Mail[] = []
		let startId = CUSTOM_MAX_ID
		const pageSize = Math.min(50, Math.max(clampedLimit * 2, 20))
		// Walk backwards through MailSetEntry items until we collect enough mails (or run out).
		for (let round = 0; round < 6 && collected.length < clampedLimit; round++) {
			const entries = await this.deps.entityClient.loadRange(MailSetEntryTypeRef, targetFolder.entries, startId, pageSize, true)
			if (isEmpty(entries)) {
				break
			}
			const mailIds = entries.map((e) => e.mail)
			const loaded = await loadMultipleFromLists(MailTypeRef, this.deps.entityClient, mailIds).catch(ofClass(NotFoundError, () => [] as Mail[]))
			for (const mail of loaded) {
				if (unreadOnly && !mail.unread) {
					continue
				}
				collected.push(mail)
			}
			startId = elementIdPart(lastThrow(entries)._id)
		}

		collected.sort((a, b) => b.receivedDate.getTime() - a.receivedDate.getTime())
		return collected.slice(0, clampedLimit).map(toMailSummary)
	}

	async getEmailThread(mailId: string): Promise<McpMailThread> {
		this.assertUnlocked()
		const targetId = parseIdTuple(mailId)
		const primaryMail = await this.deps.entityClient.load(MailTypeRef, targetId)
		const entries = await this.deps.entityClient.loadAll(ConversationEntryTypeRef, listIdPart(primaryMail.conversationEntry))

		const mailIds: IdTuple[] = []
		const seen = new Set<string>()
		for (const entry of entries) {
			if (entry.mail != null) {
				const key = formatIdTuple(entry.mail)
				if (!seen.has(key)) {
					seen.add(key)
					mailIds.push(entry.mail)
				}
			}
		}
		if (!seen.has(formatIdTuple(primaryMail._id))) {
			mailIds.push(primaryMail._id)
		}

		const grouped = groupByAndMap(mailIds, listIdPart, elementIdPart)
		const loaded = (
			await promiseMap(
				grouped,
				([listId, elementIds]) =>
					this.deps.entityClient.loadMultiple(MailTypeRef, listId, elementIds).catch(ofClass(NotFoundError, () => [] as Mail[])),
				{ concurrency: 2 },
			)
		).flat()

		loaded.sort((a, b) => a.receivedDate.getTime() - b.receivedDate.getTime())
		const capped = loaded.slice(-MAX_THREAD_MESSAGES)

		const messages = await promiseMap(
			capped,
			async (mail) => {
				const details = await this.loadMailDetails(mail)
				const attachments =
					mail.attachments.length > 0
						? await loadMultipleFromLists(FileTypeRef, this.deps.entityClient, mail.attachments).catch(ofClass(NotFoundError, () => []))
						: []
				const bodyHtml = getMailBodyText(details.body)
				const bodyText = htmlToCleanPlainText(bodyHtml, MAX_EMAIL_BODY_CHARS)
				return {
					id: formatIdTuple(mail._id),
					subject: mail.subject,
					sender: {
						name: mail.sender.name,
						address: mail.sender.address,
					},
					to: details.recipients.toRecipients.map((r) => ({ name: r.name, address: r.address })),
					cc: details.recipients.ccRecipients.map((r) => ({ name: r.name, address: r.address })),
					receivedDateIso: mail.receivedDate.toISOString(),
					unread: mail.unread,
					bodyText,
					attachments: attachments.map((att) => ({
						id: formatIdTuple(att._id),
						name: att.name,
						mimeType: att.mimeType ?? "application/octet-stream",
						size: Number(att.size),
					})),
				}
			},
			{ concurrency: 3 },
		)

		return {
			threadId: listIdPart(primaryMail.conversationEntry),
			subject: primaryMail.subject,
			messages,
		}
	}

	async createDraftReply(mailId: string, bodyText: string): Promise<McpDraftResult> {
		this.assertUnlocked()
		const trimmedBody = bodyText.trim()
		if (trimmedBody.length === 0) {
			throw new Error("Draft reply bodyText must not be empty.")
		}

		const targetId = parseIdTuple(mailId)
		const mail = await this.deps.entityClient.load(MailTypeRef, targetId)
		const details = await this.loadMailDetails(mail)

		const mailboxDetails = await this.deps.mailboxModel.getMailboxDetailsForMailGroup(assertNotNull(mail._ownerGroup))
		const mailboxProperties = await this.deps.mailboxModel.getMailboxProperties(mailboxDetails.mailboxGroupRoot)
		const sendModel = await this.deps.createSendMailModel(mailboxDetails, mailboxProperties)

		const enabledAddresses = getEnabledMailAddressesWithUser(mailboxDetails, this.deps.logins.getUserController().userGroupInfo)
		const toCandidateAddresses = details.recipients.toRecipients.map((r) => r.address.toLowerCase())
		const senderMailAddress =
			enabledAddresses.find((addr) => toCandidateAddresses.includes(addr.toLowerCase())) ?? getDefaultSender(this.deps.logins, mailboxDetails)

		const replyTargets = details.replyTos.length > 0 ? details.replyTos : [mail.sender]
		const replySubject = /^re:/i.test(mail.subject.trim()) ? mail.subject : `Re: ${mail.subject}`
		const htmlBody = plainTextToEditorHtml(trimmedBody)

		await sendModel.initAsResponse(
			{
				previousMail: mail,
				conversationType: ConversationType.REPLY,
				senderMailAddress,
				recipients: {
					to: replyTargets.map((r) => ({ name: r.name, address: r.address })),
					cc: [],
					bcc: [],
				},
				attachments: [],
				subject: replySubject,
				bodyText: htmlBody,
				replyTos: [],
			},
			new Map(),
		)

		// Safety invariant: always save to Drafts; never call send().
		await sendModel.saveDraft(MailMethod.NONE)

		const draft = assertNotNull(sendModel.draft, "Saved draft entity missing")
		return {
			draftId: formatIdTuple(draft._id),
			subject: draft.subject,
			to: replyTargets.map((r) => r.address),
			cc: [],
			status: "saved_to_drafts",
		}
	}

	async createDraftEmail(to: ReadonlyArray<string>, cc: ReadonlyArray<string>, subject: string, bodyText: string): Promise<McpDraftResult> {
		this.assertUnlocked()
		const toAddresses = to.map((a) => a.trim()).filter((a) => a.length > 0)
		const ccAddresses = cc.map((a) => a.trim()).filter((a) => a.length > 0)
		if (toAddresses.length === 0) {
			throw new Error("At least one 'to' recipient email address is required.")
		}
		if (bodyText.trim().length === 0 && subject.trim().length === 0) {
			throw new Error("Subject or bodyText must not be empty.")
		}

		const mailboxDetails = await this.deps.mailboxModel.getUserMailboxDetails()
		const mailboxProperties = await this.deps.mailboxModel.getMailboxProperties(mailboxDetails.mailboxGroupRoot)
		const sendModel = await this.deps.createSendMailModel(mailboxDetails, mailboxProperties)
		const senderMailAddress = getDefaultSender(this.deps.logins, mailboxDetails)

		await sendModel.initWithTemplate(
			{
				to: toAddresses.map((address) => ({ address, name: "" })),
				cc: ccAddresses.map((address) => ({ address, name: "" })),
				bcc: [],
			},
			subject.trim(),
			plainTextToEditorHtml(bodyText),
			[],
			undefined,
			senderMailAddress,
			true,
		)

		// Safety invariant: always save to Drafts; never call send().
		await sendModel.saveDraft(MailMethod.NONE)

		const draft = assertNotNull(sendModel.draft, "Saved draft entity missing")
		return {
			draftId: formatIdTuple(draft._id),
			subject: draft.subject,
			to: toAddresses,
			cc: ccAddresses,
			status: "saved_to_drafts",
		}
	}

	async updateDraftEmail(input: McpUpdateDraftInput): Promise<McpDraftResult> {
		this.assertUnlocked()
		const targetId = parseIdTuple(input.draftId)
		const draft = await this.deps.entityClient.load(MailTypeRef, targetId)
		if (draft.state !== MailState.DRAFT) {
			throw new Error("Only unsent emails in Drafts can be updated.")
		}
		const details = await this.loadMailDetails(draft)
		const existingAttachments =
			draft.attachments.length > 0
				? await loadMultipleFromLists(FileTypeRef, this.deps.entityClient, draft.attachments).catch(ofClass(NotFoundError, () => []))
				: []

		const nextSubject = input.subject != null ? input.subject.trim() : draft.subject
		const nextTo =
			input.to != null
				? input.to
						.map((a) => a.trim())
						.filter((a) => a.length > 0)
						.map((address) => ({ address, name: "" }))
				: details.recipients.toRecipients.map((r) => ({ address: r.address, name: r.name }))
		const nextCc =
			input.cc != null
				? input.cc
						.map((a) => a.trim())
						.filter((a) => a.length > 0)
						.map((address) => ({ address, name: "" }))
				: details.recipients.ccRecipients.map((r) => ({ address: r.address, name: r.name }))
		const nextBcc = details.recipients.bccRecipients.map((r) => ({ address: r.address, name: r.name }))
		const nextBodyHtml = input.bodyText != null ? plainTextToEditorHtml(input.bodyText) : getMailBodyText(details.body)

		const updatedDraft = await this.deps.mailFacade.updateDraft({
			subject: nextSubject,
			body: nextBodyHtml,
			senderMailAddress: draft.sender.address,
			senderName: draft.sender.name,
			toRecipients: nextTo,
			ccRecipients: nextCc,
			bccRecipients: nextBcc,
			attachments: existingAttachments,
			confidential: draft.confidential,
			draft,
		})

		return {
			draftId: formatIdTuple(updatedDraft._id),
			subject: updatedDraft.subject,
			to: nextTo.map((r) => r.address),
			cc: nextCc.map((r) => r.address),
			status: "updated_in_drafts",
		}
	}

	async listLabels(): Promise<McpMailLabel[]> {
		this.assertUnlocked()
		const mailboxes = await this.deps.mailboxModel.getMailboxDetails()
		const labels: McpMailLabel[] = []
		for (const mailbox of mailboxes) {
			const mailSetsList = mailbox.mailbox.mailSets?.mailSets
			if (mailSetsList == null) continue
			const mailSets = await this.deps.entityClient.loadAll(MailSetTypeRef, mailSetsList)
			for (const mailSet of mailSets) {
				if (mailSet.folderType === MailSetKind.LABEL) {
					labels.push({
						id: formatIdTuple(mailSet._id),
						name: mailSet.name,
						color: mailSet.color ?? "",
					})
				}
			}
		}
		return labels
	}

	async applyMailLabel(mailId: string, labelId: string, remove: boolean): Promise<boolean> {
		this.assertUnlocked()
		const mailTargetId = parseIdTuple(mailId)
		const mail = await this.deps.entityClient.load(MailTypeRef, mailTargetId)
		const labelSet = await this.resolveLabelMailSet(labelId)
		if (labelSet == null) {
			throw new Error(`Mail label "${labelId}" was not found.`)
		}
		await this.deps.mailFacade.applyLabels([mail._id], remove ? [] : [labelSet], remove ? [labelSet] : [])
		return true
	}

	async readEmailAttachmentText(mailId: string, attachmentId: string): Promise<McpAttachmentTextResult> {
		this.assertUnlocked()
		const targetMailId = parseIdTuple(mailId)
		const mail = await this.deps.entityClient.load(MailTypeRef, targetMailId)
		const targetAttachmentId = parseIdTuple(attachmentId)
		const matchesMail = mail.attachments.some((attId) => isSameId(attId, targetAttachmentId))
		if (!matchesMail) {
			throw new Error(`Attachment "${attachmentId}" does not belong to email "${mailId}".`)
		}
		const file = await this.deps.entityClient.load(FileTypeRef, targetAttachmentId)
		const transferId = await this.deps.blobFacade.generateTransferId()
		const bytes = await this.deps.blobFacade.downloadAndDecrypt(ArchiveDataType.Attachments, createReferencingInstance(file), transferId)
		const extracted = await extractDocumentText(bytes, file.name, file.mimeType)
		if (!extracted.ok) {
			throw new Error(extracted.error)
		}
		return {
			mailId: formatIdTuple(mail._id),
			attachmentId: formatIdTuple(file._id),
			name: file.name,
			mimeType: file.mimeType ?? "application/octet-stream",
			size: Number(file.size),
			format: extracted.format,
			truncated: extracted.truncated,
			text: extracted.text,
		}
	}

	async listDrafts(limit: number): Promise<McpDraftSummary[]> {
		this.assertUnlocked()
		const clampedLimit = clampLimit(limit, 25, 50)
		const draftsFolder = await this.resolveSystemMailSet(MailSetKind.DRAFT)
		if (draftsFolder == null) {
			return []
		}
		const entries = await this.deps.entityClient.loadRange(MailSetEntryTypeRef, draftsFolder.entries, CUSTOM_MAX_ID, Math.min(50, clampedLimit * 2), true)
		if (isEmpty(entries)) {
			return []
		}
		const loaded = await loadMultipleFromLists(
			MailTypeRef,
			this.deps.entityClient,
			entries.map((e) => e.mail),
		).catch(ofClass(NotFoundError, () => [] as Mail[]))
		loaded.sort((a, b) => b.receivedDate.getTime() - a.receivedDate.getTime())
		const capped = loaded.slice(0, clampedLimit)
		return promiseMap(
			capped,
			async (draft) => {
				const details = await this.loadMailDetails(draft).catch(() => null)
				return {
					draftId: formatIdTuple(draft._id),
					subject: draft.subject,
					to: details ? details.recipients.toRecipients.map((r) => r.address) : [],
					cc: details ? details.recipients.ccRecipients.map((r) => r.address) : [],
					modifiedDateIso: draft.receivedDate.toISOString(),
				}
			},
			{ concurrency: 3 },
		)
	}

	async listCalendars(): Promise<McpCalendarInfo[]> {
		this.assertUnlocked()
		const calendarModel = await this.deps.getCalendarModel()
		const calendarInfos = await calendarModel.getCalendarInfos()
		const result: McpCalendarInfo[] = []
		for (const [id, info] of calendarInfos.entries()) {
			result.push({
				id,
				name: info.name,
				color: info.color,
				isShared: info.isExternal || info.userIsOwner === false,
			})
		}
		return result
	}

	async listCalendarEvents(startIso: string, endIso: string): Promise<McpCalendarEvent[]> {
		this.assertUnlocked()
		const { events } = await this.loadCalendarEventsInRange(startIso, endIso)
		return events
	}

	async checkAvailability(startIso: string, endIso: string, minDurationMinutes: number): Promise<McpTimeSlot[]> {
		this.assertUnlocked()
		const { startMs, endMs, events } = await this.loadCalendarEventsInRange(startIso, endIso)
		const busyIntervals = events.map((ev) => ({
			startMs: Date.parse(ev.startIso),
			endMs: Date.parse(ev.endIso),
		}))
		return computeFreeTimeSlots(busyIntervals, startMs, endMs, minDurationMinutes)
	}

	async createCalendarEvent(input: McpCreateEventInput): Promise<McpCalendarEvent> {
		this.assertUnlocked()
		const summary = input.summary.trim()
		if (summary.length === 0) {
			throw new Error("Calendar event summary must not be empty.")
		}
		const startMs = Date.parse(input.startIso)
		const endMs = Date.parse(input.endIso)
		if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
			throw new Error("Valid startIso and endIso (with endIso > startIso) are required.")
		}

		const calendarModel = await this.deps.getCalendarModel()
		const calendarInfos = await calendarModel.getCalendarInfos()
		let targetCalendar: CalendarInfo | null = null

		if (input.calendarId != null && input.calendarId.trim().length > 0) {
			targetCalendar = calendarInfos.get(input.calendarId.trim()) ?? null
			if (targetCalendar == null) {
				throw new Error(`Calendar "${input.calendarId}" was not found.`)
			}
		} else {
			for (const info of calendarInfos.values()) {
				if (!info.isExternal && info.userIsOwner) {
					targetCalendar = info
					break
				}
			}
			if (targetCalendar == null) {
				targetCalendar = first(Array.from(calendarInfos.values()))
			}
		}

		if (targetCalendar == null) {
			throw new Error("No writable calendar is available.")
		}

		const zone = getTimeZone()
		const calendarId = elementIdToId(targetCalendar.group._id)
		const event = createCalendarEventEntity({
			sequence: "0",
			recurrenceId: null,
			hashedUid: null,
			uid: generateUid(calendarId, Date.now()),
			startTime: new Date(startMs),
			endTime: new Date(endMs),
			repeatRule: null,
			startTimeZone: zone,
			endTimeZone: zone,
			summary,
			description: input.description?.trim() ?? "",
			location: input.location?.trim() ?? "",
			invitedConfidentially: null,
			organizer: null,
			attendees: [],
			alarmInfos: [],
			pendingInvitation: null,
			sender: null,
		})

		await calendarModel.createEvent(event, [], zone, targetCalendar.groupRoot)
		return {
			id: formatIdTuple(event._id),
			calendarId,
			calendarName: targetCalendar.name,
			summary: event.summary,
			description: event.description,
			location: event.location,
			startIso: event.startTime.toISOString(),
			endIso: event.endTime.toISOString(),
			isAllDay: Boolean(input.isAllDay) || isAllDayEvent(event),
			attendees: [],
		}
	}

	async searchCalendarEvents(query: string, startIso: string | null, endIso: string | null, limit: number): Promise<McpCalendarEvent[]> {
		this.assertUnlocked()
		const trimmed = query.trim().toLowerCase()
		if (trimmed.length === 0) {
			throw new Error("Calendar search query must not be empty.")
		}
		const clampedLimit = clampLimit(limit, 25, 50)
		const now = Date.now()
		const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000
		const resolvedStartIso = startIso?.trim() ? startIso.trim() : new Date(now - ninetyDaysMs).toISOString()
		const resolvedEndIso = endIso?.trim() ? endIso.trim() : new Date(now + ninetyDaysMs).toISOString()

		const { events } = await this.loadCalendarEventsInRange(resolvedStartIso, resolvedEndIso)
		const matched = events.filter((ev) => {
			const attendeeText = ev.attendees.map((a) => `${a.name} ${a.address}`).join(" ")
			const haystack = `${ev.summary} ${ev.description} ${ev.location} ${ev.calendarName} ${attendeeText}`.toLowerCase()
			return haystack.includes(trimmed)
		})
		return matched.slice(0, clampedLimit)
	}

	async updateCalendarEvent(input: McpUpdateEventInput): Promise<McpCalendarEvent> {
		this.assertUnlocked()
		const targetId = parseIdTuple(input.eventId)
		const existingEvent = await this.deps.entityClient.load(CalendarEventTypeRef, targetId)
		if (existingEvent.repeatRule != null) {
			throw new Error("Updating recurring calendar events via MCP is not supported.")
		}

		const nextStartMs = input.startIso != null ? Date.parse(input.startIso) : existingEvent.startTime.getTime()
		const nextEndMs = input.endIso != null ? Date.parse(input.endIso) : existingEvent.endTime.getTime()
		if (!Number.isFinite(nextStartMs) || !Number.isFinite(nextEndMs) || nextEndMs <= nextStartMs) {
			throw new Error("Valid startIso and endIso (with endIso > startIso) are required.")
		}

		const nextSummary = input.summary != null ? input.summary.trim() : existingEvent.summary
		if (nextSummary.length === 0) {
			throw new Error("Calendar event summary must not be empty.")
		}

		const calendarModel = await this.deps.getCalendarModel()
		const calendarInfos = await calendarModel.getCalendarInfos()
		const calendarId = existingEvent._ownerGroup ?? ""
		const calInfo = calendarId ? (calendarInfos.get(calendarId) ?? null) : null
		if (calInfo == null) {
			throw new Error("Parent calendar for this event could not be loaded.")
		}

		const zone = getTimeZone()
		const existingUserAlarms =
			existingEvent.alarmInfos.length > 0
				? await loadMultipleFromLists(UserAlarmInfoTypeRef, this.deps.entityClient, existingEvent.alarmInfos).catch(ofClass(NotFoundError, () => []))
				: []
		const alarmTemplates = existingUserAlarms.map((ua) => ua.alarmInfo)

		const updatedEntity = createCalendarEventEntity({
			sequence: existingEvent.sequence,
			recurrenceId: existingEvent.recurrenceId,
			hashedUid: existingEvent.hashedUid,
			uid: existingEvent.uid ?? generateUid(calendarId, Date.now()),
			startTime: new Date(nextStartMs),
			endTime: new Date(nextEndMs),
			repeatRule: null,
			startTimeZone: existingEvent.startTimeZone || zone,
			endTimeZone: existingEvent.endTimeZone || zone,
			summary: nextSummary,
			description: input.description != null ? input.description.trim() : existingEvent.description,
			location: input.location != null ? input.location.trim() : existingEvent.location,
			invitedConfidentially: existingEvent.invitedConfidentially,
			organizer: existingEvent.organizer,
			attendees: existingEvent.attendees,
			alarmInfos: existingEvent.alarmInfos,
			pendingInvitation: existingEvent.pendingInvitation,
			sender: existingEvent.sender,
		})

		const saved = await calendarModel.updateEvent(updatedEntity, alarmTemplates, zone, calInfo.groupRoot, existingEvent)
		return {
			id: formatIdTuple(saved._id),
			calendarId,
			calendarName: calInfo.name,
			summary: saved.summary,
			description: saved.description,
			location: saved.location,
			startIso: saved.startTime.toISOString(),
			endIso: saved.endTime.toISOString(),
			isAllDay: input.isAllDay != null ? input.isAllDay : isAllDayEvent(saved),
			attendees: saved.attendees.map((a) => ({
				name: a.address.name,
				address: a.address.address,
				status: a.status,
			})),
		}
	}

	async searchContacts(query: string, limit: number): Promise<McpContactSummary[]> {
		this.assertUnlocked()
		const trimmed = query.trim().toLowerCase()
		if (trimmed.length === 0) {
			throw new Error("Contact search query must not be empty.")
		}
		const clampedLimit = clampLimit(limit, 20, 50)
		const contactModel = this.deps.getContactModel()
		const allContacts = await contactModel.loadAllContacts()

		const matched: McpContactSummary[] = []
		for (const contact of allContacts) {
			const emails = contact.mailAddresses.map((m) => m.address).filter((addr) => addr.length > 0)
			const haystack = `${contact.firstName} ${contact.lastName} ${contact.nickname} ${contact.company} ${emails.join(" ")}`.toLowerCase()
			if (haystack.includes(trimmed)) {
				matched.push({
					id: formatIdTuple(contact._id),
					firstName: contact.firstName,
					lastName: contact.lastName,
					company: contact.company,
					mailAddresses: emails,
				})
				if (matched.length >= clampedLimit) {
					break
				}
			}
		}
		return matched
	}

	async getContactDetails(contactId: string): Promise<McpContactDetails> {
		this.assertUnlocked()
		const targetId = parseIdTuple(contactId)
		const contact = await this.deps.entityClient.load(ContactTypeRef, targetId)
		return toContactDetails(contact)
	}

	async createContact(input: McpCreateContactInput): Promise<McpContactDetails> {
		this.assertUnlocked()
		const firstName = input.firstName.trim()
		const lastName = input.lastName.trim()
		const mailAddresses = input.mailAddresses.map((m) => m.trim()).filter((m) => m.length > 0)
		if (firstName.length === 0 && lastName.length === 0 && mailAddresses.length === 0) {
			throw new Error("Contact requires at least a firstName, lastName, or email address.")
		}

		const contactModel = this.deps.getContactModel()
		const listId = await contactModel.getContactListId()
		if (listId == null) {
			throw new Error("Contacts are not available for this account.")
		}
		const ownerGroup = assertNotNull(
			this.deps.logins.getUserController().user.memberships.find((m) => m.groupType === GroupType.Contact),
			"Contact group membership not found",
		).group

		const contact = createContact({
			firstName,
			lastName,
			company: input.company?.trim() ?? "",
			role: input.role?.trim() ?? "",
			oldBirthdayDate: null,
			comment: input.comment?.trim() ?? "",
			presharedPassword: null,
			nickname: null,
			title: null,
			birthdayIso: null,
			middleName: null,
			nameSuffix: null,
			phoneticFirst: null,
			phoneticMiddle: null,
			phoneticLast: null,
			department: null,
			mailAddresses: mailAddresses.map((address) =>
				createContactMailAddress({
					address,
					type: ContactAddressType.WORK,
					customTypeName: "",
				}),
			),
			phoneNumbers: (input.phoneNumbers ?? [])
				.map((p) => p.trim())
				.filter((p) => p.length > 0)
				.map((number) =>
					createContactPhoneNumber({
						number,
						type: ContactPhoneNumberType.WORK,
						customTypeName: "",
					}),
				),
			addresses: (input.addresses ?? [])
				.map((a) => a.trim())
				.filter((a) => a.length > 0)
				.map((address) =>
					createContactAddress({
						address,
						type: ContactAddressType.WORK,
						customTypeName: "",
					}),
				),
			socialIds: [],
			oldBirthdayAggregate: null,
			photo: null,
			customDate: [],
			websites: [],
			relationships: [],
			messengerHandles: [],
			pronouns: [],
		})
		contact._ownerGroup = ownerGroup

		const createdElementId = assertNotNull(await this.deps.entityClient.setup(listId, contact, null))
		const created = await this.deps.entityClient.load(ContactTypeRef, [listId, createdElementId])
		return toContactDetails(created)
	}

	async searchDriveFiles(query: string, limit: number): Promise<McpDriveItem[]> {
		this.assertUnlocked()
		const trimmedQuery = query.trim().toLowerCase()
		if (trimmedQuery.length === 0) {
			throw new Error("Drive search query must not be empty.")
		}
		const clampedLimit = clampLimit(limit, 20, 50)

		const groupRoot = await this.loadDriveGroupRoot()
		if (groupRoot == null) {
			return []
		}

		const matched: DriveFile[] = []
		for (const fileBagId of groupRoot.fileBags) {
			let currentId = GENERATED_MAX_ID
			while (true) {
				const chunk = await this.deps.entityClient.loadRange(DriveFileTypeRef, fileBagId.files, currentId, 100, true)
				if (isEmpty(chunk)) {
					break
				}
				for (const file of chunk) {
					if (groupRoot.trash != null && isSameId(file.folder, groupRoot.trash)) {
						continue
					}
					if (file.name.toLowerCase().includes(trimmedQuery) || file.mimeType.toLowerCase().includes(trimmedQuery)) {
						matched.push(file)
					}
				}
				currentId = getElementId(lastThrow(chunk))
			}
		}

		matched.sort((a, b) => b.updatedDate.getTime() - a.updatedDate.getTime())
		return matched.slice(0, clampedLimit).map(toDriveFileItem)
	}

	async readDriveFile(fileId: string): Promise<McpDriveFileContent> {
		this.assertUnlocked()
		const targetId = parseIdTuple(fileId)
		const file = await this.deps.entityClient.load(DriveFileTypeRef, targetId)

		const validation = validateDriveFileForMcpRead({
			name: file.name,
			mimeType: file.mimeType,
			size: file.size,
		})
		if (!validation.ok) {
			throw new Error(validation.reason)
		}

		const transferId = await this.deps.blobFacade.generateTransferId()
		const bytes = await this.deps.blobFacade.downloadAndDecrypt(ArchiveDataType.DriveFile, createReferencingInstance(file), transferId)
		const decoded = decodeUtf8DriveContent(bytes)
		if (!decoded.ok) {
			throw new Error(decoded.reason)
		}

		return {
			id: formatIdTuple(file._id),
			name: file.name,
			mimeType: file.mimeType,
			size: bytes.byteLength,
			content: decoded.text,
		}
	}

	async listDriveFolder(folderId: string | null): Promise<McpDriveItem[]> {
		this.assertUnlocked()
		const driveFacade = this.deps.getDriveFacade()
		let targetFolderId: IdTuple
		if (folderId == null || folderId.trim().length === 0) {
			const rootFolders = await driveFacade.loadRootFolders("withNetwork")
			if (rootFolders == null) {
				return []
			}
			targetFolderId = rootFolders.root
		} else {
			targetFolderId = parseIdTuple(folderId)
		}

		const contents = await driveFacade.getFolderContents(targetFolderId)
		const folderItems: McpDriveItem[] = contents.folders.map((folder) => ({
			id: formatIdTuple(folder._id),
			itemType: "folder",
			name: folder.name,
			mimeType: null,
			size: 0,
			updatedDateIso: folder.updatedDate.toISOString(),
		}))
		const fileItems: McpDriveItem[] = contents.files.map(toDriveFileItem)

		folderItems.sort((a, b) => a.name.localeCompare(b.name))
		fileItems.sort((a, b) => a.name.localeCompare(b.name))
		return [...folderItems, ...fileItems]
	}

	async createDriveTextFile(folderId: string | null, filename: string, content: string): Promise<McpDriveItem> {
		this.assertUnlocked()
		const nameValidation = validateDriveFilenameForCreate(filename)
		if (!nameValidation.ok) {
			throw new Error(nameValidation.reason)
		}
		const contentValidation = validateDriveTextContentForCreate(content)
		if (!contentValidation.ok) {
			throw new Error(contentValidation.reason)
		}

		const driveFacade = this.deps.getDriveFacade()
		let targetFolderId: IdTuple
		if (folderId == null || folderId.trim().length === 0) {
			const rootFolders = await driveFacade.loadRootFolders("withNetwork")
			if (rootFolders == null) {
				throw new Error("Tuta Drive is not initialized for this account.")
			}
			targetFolderId = rootFolders.root
		} else {
			targetFolderId = parseIdTuple(folderId)
		}

		// Check collision without overwriting any existing file or folder.
		const existing = await driveFacade.getFolderContents(targetFolderId)
		const lowerTargetName = filename.toLowerCase()
		const collision =
			existing.files.some((f) => f.name.toLowerCase() === lowerTargetName) || existing.folders.some((f) => f.name.toLowerCase() === lowerTargetName)
		if (collision) {
			throw new Error(`An item named "${filename}" already exists in the target folder. Refusing to overwrite.`)
		}

		const dataFile = createDataFile(filename, nameValidation.mimeType, contentValidation.bytes)
		const transferId = await this.deps.blobFacade.generateTransferId()
		const createdFile = await driveFacade.uploadFile(dataFile, transferId, filename, targetFolderId)
		if (createdFile == null) {
			throw new Error("Drive file creation did not complete.")
		}
		return toDriveFileItem(createdFile)
	}

	async updateDriveTextFile(input: McpUpdateDriveFileInput): Promise<McpDriveItem> {
		this.assertUnlocked()
		const targetId = parseIdTuple(input.fileId)
		const existingFile = await this.deps.entityClient.load(DriveFileTypeRef, targetId)
		const metaValidation = validateDriveFileForMcpRead({
			name: existingFile.name,
			mimeType: existingFile.mimeType,
			size: existingFile.size,
		})
		if (!metaValidation.ok) {
			throw new Error(metaValidation.reason)
		}

		let nextContent = input.content
		if (input.mode === "append") {
			const transferId = await this.deps.blobFacade.generateTransferId()
			const existingBytes = await this.deps.blobFacade.downloadAndDecrypt(ArchiveDataType.DriveFile, createReferencingInstance(existingFile), transferId)
			const decoded = decodeUtf8DriveContent(existingBytes)
			if (!decoded.ok) {
				throw new Error(decoded.reason)
			}
			const separator = decoded.text.length === 0 || decoded.text.endsWith("\n") || input.content.startsWith("\n") ? "" : "\n"
			nextContent = decoded.text + separator + input.content
		} else if (input.mode !== "replace") {
			throw new Error(`Invalid update mode "${input.mode}". Expected "replace" or "append".`)
		}

		const contentValidation = validateDriveTextContentForCreate(nextContent)
		if (!contentValidation.ok) {
			throw new Error(contentValidation.reason)
		}

		const driveFacade = this.deps.getDriveFacade()
		const parentFolder = assertNotNull(existingFile.folder, "Drive file has no parent folder.")
		const tempName = `.mcp-update-${Date.now()}-${existingFile.name}`
		const dataFile = createDataFile(tempName, existingFile.mimeType || "text/plain", contentValidation.bytes)
		const uploadTransferId = await this.deps.blobFacade.generateTransferId()
		const uploadedFile = await driveFacade.uploadFile(dataFile, uploadTransferId, tempName, parentFolder)
		if (uploadedFile == null) {
			throw new Error("Drive file update upload did not complete.")
		}

		// Move old revision to Trash (reversible) then rename new file to original filename.
		await driveFacade.moveToTrash([existingFile._id], [])
		await driveFacade.rename(uploadedFile, existingFile.name)
		const reloaded = await this.deps.entityClient.load(DriveFileTypeRef, uploadedFile._id)
		return toDriveFileItem(reloaded)
	}

	async createDriveFolder(parentFolderId: string | null, name: string): Promise<McpDriveItem> {
		this.assertUnlocked()
		const trimmed = name.trim()
		if (trimmed.length === 0 || trimmed.length > 255) {
			throw new Error("Folder name must be between 1 and 255 characters.")
		}
		if (trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("\u0000")) {
			throw new Error("Folder name contains invalid path characters.")
		}

		const driveFacade = this.deps.getDriveFacade()
		let targetFolderId: IdTuple
		if (parentFolderId == null || parentFolderId.trim().length === 0) {
			const rootFolders = await driveFacade.loadRootFolders("withNetwork")
			if (rootFolders == null) {
				throw new Error("Tuta Drive is not initialized for this account.")
			}
			targetFolderId = rootFolders.root
		} else {
			targetFolderId = parseIdTuple(parentFolderId)
			await this.deps.entityClient.load(DriveFolderTypeRef, targetFolderId)
		}

		const existing = await driveFacade.getFolderContents(targetFolderId)
		const lower = trimmed.toLowerCase()
		const collision = existing.folders.some((f) => f.name.toLowerCase() === lower) || existing.files.some((f) => f.name.toLowerCase() === lower)
		if (collision) {
			throw new Error(`An item named "${trimmed}" already exists in the parent folder.`)
		}

		const created = await driveFacade.createFolder(trimmed, targetFolderId)
		return {
			id: formatIdTuple(created._id),
			itemType: "folder",
			name: created.name,
			mimeType: null,
			size: 0,
			updatedDateIso: created.updatedDate.toISOString(),
		}
	}

	async readDriveDocumentText(fileId: string): Promise<McpDocumentTextResult> {
		this.assertUnlocked()
		const targetId = parseIdTuple(fileId)
		const file = await this.deps.entityClient.load(DriveFileTypeRef, targetId)
		const transferId = await this.deps.blobFacade.generateTransferId()
		const bytes = await this.deps.blobFacade.downloadAndDecrypt(ArchiveDataType.DriveFile, createReferencingInstance(file), transferId)
		const extracted = await extractDocumentText(bytes, file.name, file.mimeType)
		if (!extracted.ok) {
			throw new Error(extracted.error)
		}
		return {
			id: formatIdTuple(file._id),
			name: file.name,
			mimeType: file.mimeType ?? "application/octet-stream",
			size: bytes.byteLength,
			format: extracted.format,
			truncated: extracted.truncated,
			text: extracted.text,
		}
	}

	async listRecentDriveFiles(limit: number): Promise<McpDriveItem[]> {
		this.assertUnlocked()
		const clampedLimit = clampLimit(limit, 25, 25)
		const groupRoot = await this.loadDriveGroupRoot()
		if (groupRoot == null) {
			return []
		}
		const allFiles: DriveFile[] = []
		for (const fileBagId of groupRoot.fileBags) {
			let currentId = GENERATED_MAX_ID
			while (allFiles.length < 200) {
				const chunk = await this.deps.entityClient.loadRange(DriveFileTypeRef, fileBagId.files, currentId, 100, true)
				if (isEmpty(chunk)) break
				for (const file of chunk) {
					if (groupRoot.trash != null && isSameId(file.folder, groupRoot.trash)) {
						continue
					}
					allFiles.push(file)
				}
				currentId = getElementId(lastThrow(chunk))
			}
		}
		allFiles.sort((a, b) => b.updatedDate.getTime() - a.updatedDate.getTime())
		return allFiles.slice(0, clampedLimit).map(toDriveFileItem)
	}

	async getDailyBriefing(maxUnread: number): Promise<McpDailyBriefing> {
		this.assertUnlocked()
		const clampedUnread = clampLimit(maxUnread, 25, 25)
		const now = new Date()
		const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
		const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)

		const [{ events }, unreadEmails, inboxFolder] = await Promise.all([
			this.loadCalendarEventsInRange(startOfDay.toISOString(), endOfDay.toISOString()),
			this.listRecentEmails(null, true, clampedUnread),
			this.resolveSystemMailSet(MailSetKind.INBOX),
		])

		let totalUnreadCount = unreadEmails.length
		if (inboxFolder != null) {
			const counters = this.deps.getMailboxCounters?.() ?? {}
			const mailboxId = inboxFolder._ownerGroup ?? ""
			const folderCounter = counters[mailboxId]?.[elementIdPart(inboxFolder._id)]
			if (typeof folderCounter === "number") {
				totalUnreadCount = folderCounter
			}
		}

		return {
			dateIso: startOfDay.toISOString().slice(0, 10),
			todayEvents: events,
			unreadEmails,
			totalUnreadCount,
		}
	}

	private async loadCalendarEventsInRange(startIso: string, endIso: string): Promise<{ startMs: number; endMs: number; events: McpCalendarEvent[] }> {
		const startMs = Date.parse(startIso)
		const endMs = Date.parse(endIso)
		if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
			throw new Error("Invalid ISO timestamp for startIso or endIso.")
		}
		if (endMs < startMs) {
			throw new Error("endIso must not be earlier than startIso.")
		}
		if (endMs - startMs > MAX_CALENDAR_SPAN_DAYS * 24 * 60 * 60 * 1000) {
			throw new Error(`Calendar query span exceeds maximum of ${MAX_CALENDAR_SPAN_DAYS} days.`)
		}

		const calendarModel = await this.deps.getCalendarModel()
		const calendarInfos = await calendarModel.getCalendarInfos()
		const zone = getTimeZone()

		let daysToEvents: DaysToEvents = new Map()
		const startDate = new Date(startMs)
		const endDate = new Date(endMs)
		const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1)
		const lastMonthStart = new Date(endDate.getFullYear(), endDate.getMonth(), 1)

		while (cursor.getTime() <= lastMonthStart.getTime()) {
			const monthRange = getMonthRange(cursor, zone)
			daysToEvents = await this.deps.calendarFacade.updateEventMap(monthRange, calendarInfos, daysToEvents, zone)
			cursor.setMonth(cursor.getMonth() + 1)
		}

		const seenOccurrences = new Set<string>()
		const events: McpCalendarEvent[] = []

		for (const wrappers of daysToEvents.values()) {
			for (const wrapper of wrappers) {
				const ev = wrapper.event
				const evStart = getEventStart(ev, zone).getTime()
				const evEnd = ev.endTime.getTime()
				if (evEnd < startMs || evStart > endMs) {
					continue
				}
				const occurrenceKey = `${formatIdTuple(ev._id)}:${ev.startTime.getTime()}`
				if (seenOccurrences.has(occurrenceKey)) {
					continue
				}
				seenOccurrences.add(occurrenceKey)

				const calendarId = ev._ownerGroup ?? ""
				const calInfo = calendarId ? calendarInfos.get(calendarId) : null
				events.push({
					id: formatIdTuple(ev._id),
					calendarId,
					calendarName: calInfo?.name ?? "Calendar",
					summary: ev.summary,
					description: ev.description,
					location: ev.location,
					startIso: ev.startTime.toISOString(),
					endIso: ev.endTime.toISOString(),
					isAllDay: isAllDayEvent(ev),
					attendees: ev.attendees.map((a) => ({
						name: a.address.name,
						address: a.address.address,
						status: a.status,
					})),
				})
			}
		}

		events.sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso))
		return { startMs, endMs, events }
	}

	private assertUnlocked(): void {
		if (!this.deps.logins.isFullyLoggedIn()) {
			throw new Error(LOCKED_SESSION_MESSAGE)
		}
	}

	private async loadMailDetails(mail: Mail) {
		if (mail.state === MailState.DRAFT) {
			return this.deps.mailFacade.loadMailDetailsDraft(mail)
		} else {
			return this.deps.mailFacade.loadMailDetailsBlob(mail)
		}
	}

	private async loadDriveGroupRoot(): Promise<DriveGroupRoot | null> {
		const fileGroupMembership = first(this.deps.logins.getUserController().getFileGroupMemberships())
		if (fileGroupMembership == null) {
			return null
		}
		return this.deps.entityClient.load(DriveGroupRootTypeRef, idToElementId(fileGroupMembership.group)).catch(ofClass(NotFoundError, () => null))
	}

	private async resolveTargetMailSet(folderId: string | null): Promise<MailSet | null> {
		const mailboxes = await this.deps.mailboxModel.getMailboxDetails()
		if (folderId != null && folderId.trim().length > 0) {
			const trimmed = folderId.trim()
			if (trimmed.includes("/")) {
				const parsed = parseIdTuple(trimmed)
				return this.deps.entityClient.load(MailSetTypeRef, parsed).catch(ofClass(NotFoundError, () => null))
			}
			for (const mailbox of mailboxes) {
				const mailSetsList = mailbox.mailbox.mailSets?.mailSets
				if (mailSetsList == null) continue
				const mailSets = await this.deps.entityClient.loadAll(MailSetTypeRef, mailSetsList)
				const match = mailSets.find((s) => elementIdPart(s._id) === trimmed || s.name.trim().toLowerCase() === trimmed.toLowerCase())
				if (match != null) {
					return match
				}
			}
			return null
		}

		const userMailbox = await this.deps.mailboxModel.getUserMailboxDetails()
		const mailSetsList = userMailbox.mailbox.mailSets?.mailSets
		if (mailSetsList == null) {
			return null
		}
		const mailSets = await this.deps.entityClient.loadAll(MailSetTypeRef, mailSetsList)
		return mailSets.find((s) => s.folderType === MailSetKind.INBOX) ?? null
	}

	private async resolveSystemMailSet(kind: MailSetKind): Promise<MailSet | null> {
		const userMailbox = await this.deps.mailboxModel.getUserMailboxDetails()
		const mailSetsList = userMailbox.mailbox.mailSets?.mailSets
		if (mailSetsList == null) {
			return null
		}
		const mailSets = await this.deps.entityClient.loadAll(MailSetTypeRef, mailSetsList)
		return mailSets.find((s) => s.folderType === kind) ?? null
	}

	private async resolveLabelMailSet(labelId: string): Promise<MailSet | null> {
		const trimmed = labelId.trim()
		if (trimmed.length === 0) return null
		if (trimmed.includes("/")) {
			const loaded = await this.deps.entityClient.load(MailSetTypeRef, parseIdTuple(trimmed)).catch(ofClass(NotFoundError, () => null))
			return loaded != null && loaded.folderType === MailSetKind.LABEL ? loaded : null
		}
		const mailboxes = await this.deps.mailboxModel.getMailboxDetails()
		for (const mailbox of mailboxes) {
			const mailSetsList = mailbox.mailbox.mailSets?.mailSets
			if (mailSetsList == null) continue
			const mailSets = await this.deps.entityClient.loadAll(MailSetTypeRef, mailSetsList)
			const match = mailSets.find(
				(s) => s.folderType === MailSetKind.LABEL && (elementIdPart(s._id) === trimmed || s.name.trim().toLowerCase() === trimmed.toLowerCase()),
			)
			if (match != null) return match
		}
		return null
	}

	private async resolveFolderIds(folderName: string | null): Promise<Id[]> {
		if (folderName == null || folderName.trim().length === 0) {
			return []
		}
		const target = folderName.trim().toLowerCase()
		const systemKind = SYSTEM_FOLDER_NAMES[target] ?? null
		const mailboxes = await this.deps.mailboxModel.getMailboxDetails()
		const matchedIds: Id[] = []

		for (const mailbox of mailboxes) {
			const mailSetsList = mailbox.mailbox.mailSets?.mailSets
			if (mailSetsList == null) {
				continue
			}
			const mailSets = await this.deps.entityClient.loadAll(MailSetTypeRef, mailSetsList)
			for (const mailSet of mailSets) {
				if (matchesMailSet(mailSet, target, systemKind)) {
					matchedIds.push(elementIdPart(mailSet._id))
				}
			}
		}
		return matchedIds
	}
}

function toMailSummary(mail: Mail): McpMailSummary {
	return {
		id: formatIdTuple(mail._id),
		subject: mail.subject,
		sender: {
			name: mail.sender.name,
			address: mail.sender.address,
		},
		receivedDateIso: mail.receivedDate.toISOString(),
		unread: mail.unread,
		state: mail.state,
		hasAttachments: mail.attachments.length > 0,
	}
}

function toContactDetails(contact: {
	_id: IdTuple
	firstName: string
	lastName: string
	company: string
	role: string
	birthdayIso: string | null
	comment: string
	mailAddresses: ReadonlyArray<{ address: string }>
	phoneNumbers: ReadonlyArray<{ number: string }>
	addresses: ReadonlyArray<{ address: string }>
}): McpContactDetails {
	return {
		id: formatIdTuple(contact._id),
		firstName: contact.firstName,
		lastName: contact.lastName,
		company: contact.company,
		role: contact.role,
		birthdayIso: contact.birthdayIso,
		comment: contact.comment,
		mailAddresses: contact.mailAddresses.map((m) => m.address).filter((a) => a.length > 0),
		phoneNumbers: contact.phoneNumbers.map((p) => p.number).filter((n) => n.length > 0),
		addresses: contact.addresses.map((a) => a.address).filter((a) => a.length > 0),
	}
}

function toDriveFileItem(file: DriveFile): McpDriveItem {
	return {
		id: formatIdTuple(file._id),
		itemType: "file",
		name: file.name,
		mimeType: file.mimeType,
		size: Number(file.size),
		updatedDateIso: file.updatedDate.toISOString(),
	}
}

function matchesMailSet(mailSet: MailSet, lowerName: string, systemKind: MailSetKind | null): boolean {
	if (mailSet.folderType === MailSetKind.LABEL) {
		return mailSet.name.trim().toLowerCase() === lowerName
	}
	if (systemKind != null && mailSet.folderType === systemKind) {
		return true
	}
	return mailSet.name.trim().toLowerCase() === lowerName
}

function clampLimit(limit: number, defaultValue: number, max: number): number {
	if (!Number.isFinite(limit) || limit <= 0) {
		return defaultValue
	}
	return Math.min(Math.floor(limit), max)
}

function formatIdTuple(id: IdTuple): string {
	return `${listIdPart(id)}/${elementIdPart(id)}`
}

function parseIdTuple(rawId: string): IdTuple {
	const trimmed = rawId.trim()
	if (trimmed.startsWith("[")) {
		try {
			const parsed = JSON.parse(trimmed)
			if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === "string" && typeof parsed[1] === "string") {
				return [parsed[0], parsed[1]]
			}
		} catch {
			// Fall through to slash parsing
		}
	}
	const parts = trimmed.split("/")
	if (parts.length !== 2 || parts[0].length === 0 || parts[1].length === 0) {
		throw new Error(`Invalid ID "${rawId}". Expected '<listId>/<elementId>'.`)
	}
	return [parts[0], parts[1]]
}
