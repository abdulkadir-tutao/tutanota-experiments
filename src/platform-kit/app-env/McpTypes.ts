/**
 * Display name and email address pair for MCP mail payloads.
 */
export interface McpMailAddress {
	readonly name: string
	readonly address: string
}

/**
 * Metadata for a Tuta Mail folder or label.
 */
export interface McpMailFolder {
	readonly id: string
	readonly name: string
	readonly folderType: string
	readonly unreadCount: number
}

/**
 * Compact email metadata returned by MCP search and folder listing tools.
 */
export interface McpMailSummary {
	readonly id: string
	readonly subject: string
	readonly sender: McpMailAddress
	readonly receivedDateIso: string
	readonly unread: boolean
	readonly state: string
	readonly hasAttachments: boolean
}

/**
 * Non-content metadata for an email attachment.
 */
export interface McpMailAttachmentMeta {
	readonly id: string
	readonly name: string
	readonly mimeType: string
	readonly size: number
}

/**
 * Decrypted message inside an email thread with sanitized plain-text body.
 */
export interface McpMailMessage {
	readonly id: string
	readonly subject: string
	readonly sender: McpMailAddress
	readonly to: ReadonlyArray<McpMailAddress>
	readonly cc: ReadonlyArray<McpMailAddress>
	readonly receivedDateIso: string
	readonly unread: boolean
	readonly bodyText: string
	readonly attachments: ReadonlyArray<McpMailAttachmentMeta>
}

/**
 * Chronological email thread returned by getEmailThread.
 */
export interface McpMailThread {
	readonly threadId: string
	readonly subject: string
	readonly messages: ReadonlyArray<McpMailMessage>
}

/**
 * Metadata for a saved email draft.
 */
export interface McpDraftResult {
	readonly draftId: string
	readonly subject: string
	readonly to: ReadonlyArray<string>
	readonly cc: ReadonlyArray<string>
	readonly status: string
}

/**
 * Metadata for an accessible Tuta calendar.
 */
export interface McpCalendarInfo {
	readonly id: string
	readonly name: string
	readonly color: string
	readonly isShared: boolean
}

/**
 * Attendee metadata on a Tuta calendar event.
 */
export interface McpCalendarAttendee {
	readonly name: string
	readonly address: string
	readonly status: string
}

/**
 * Decrypted Tuta calendar event returned or created over MCP.
 */
export interface McpCalendarEvent {
	readonly id: string
	readonly calendarId: string
	readonly calendarName: string
	readonly summary: string
	readonly description: string
	readonly location: string
	readonly startIso: string
	readonly endIso: string
	readonly isAllDay: boolean
	readonly attendees: ReadonlyArray<McpCalendarAttendee>
}

/**
 * Free time interval across calendars returned by checkAvailability.
 */
export interface McpTimeSlot {
	readonly startIso: string
	readonly endIso: string
	readonly durationMinutes: number
}

/**
 * Input payload for creating a non-recurring Tuta calendar event.
 */
export interface McpCreateEventInput {
	readonly calendarId: string | null
	readonly summary: string
	readonly startIso: string
	readonly endIso: string
	readonly location: string | null
	readonly description: string | null
	readonly isAllDay: boolean | null
}

/**
 * Decrypted contact metadata returned by searchContacts.
 */
export interface McpContactSummary {
	readonly id: string
	readonly firstName: string
	readonly lastName: string
	readonly company: string
	readonly mailAddresses: ReadonlyArray<string>
}

/**
 * Metadata for a Tuta Drive file or folder.
 */
export interface McpDriveItem {
	readonly id: string
	readonly itemType: string
	readonly name: string
	readonly mimeType: string | null
	readonly size: number
	readonly updatedDateIso: string
}

/**
 * Decrypted UTF-8 text content and metadata for a Drive file.
 */
export interface McpDriveFileContent {
	readonly id: string
	readonly name: string
	readonly mimeType: string
	readonly size: number
	readonly content: string
}

/**
 * Runtime status of the local Tuta Desktop MCP server.
 */
export interface McpServerStatus {
	readonly enabled: boolean
	readonly running: boolean
	readonly port: number | null
	readonly url: string | null
	readonly lastError: string | null
}

/**
 * Metadata-only entry for a recent MCP tool invocation.
 */
export interface McpToolInvocationLog {
	readonly timestamp: number
	readonly toolName: string
	readonly status: string
	readonly errorSummary: string | null
}

/**
 * Mail label metadata returned by listLabels.
 */
export interface McpMailLabel {
	readonly id: string
	readonly name: string
	readonly color: string
}

/**
 * Input payload for updating an existing email draft without sending.
 */
export interface McpUpdateDraftInput {
	readonly draftId: string
	readonly subject: string | null
	readonly to: ReadonlyArray<string> | null
	readonly cc: ReadonlyArray<string> | null
	readonly bodyText: string | null
}

/**
 * Extracted plain text from a decrypted email attachment.
 */
export interface McpAttachmentTextResult {
	readonly mailId: string
	readonly attachmentId: string
	readonly name: string
	readonly mimeType: string
	readonly size: number
	readonly format: string
	readonly truncated: boolean
	readonly text: string
}

/**
 * Compact summary for an existing email draft returned by listDrafts.
 */
export interface McpDraftSummary {
	readonly draftId: string
	readonly subject: string
	readonly to: ReadonlyArray<string>
	readonly cc: ReadonlyArray<string>
	readonly modifiedDateIso: string
}

/**
 * Input payload for updating an existing non-recurring calendar event.
 */
export interface McpUpdateEventInput {
	readonly eventId: string
	readonly summary: string | null
	readonly startIso: string | null
	readonly endIso: string | null
	readonly location: string | null
	readonly description: string | null
	readonly isAllDay: boolean | null
}

/**
 * Full decrypted contact details returned by getContactDetails / createContact.
 */
export interface McpContactDetails {
	readonly id: string
	readonly firstName: string
	readonly lastName: string
	readonly company: string
	readonly role: string
	readonly birthdayIso: string | null
	readonly comment: string
	readonly mailAddresses: ReadonlyArray<string>
	readonly phoneNumbers: ReadonlyArray<string>
	readonly addresses: ReadonlyArray<string>
}

/**
 * Input payload for creating a new contact in Tuta Contacts.
 */
export interface McpCreateContactInput {
	readonly firstName: string
	readonly lastName: string
	readonly company: string | null
	readonly role: string | null
	readonly mailAddresses: ReadonlyArray<string>
	readonly phoneNumbers: ReadonlyArray<string> | null
	readonly addresses: ReadonlyArray<string> | null
	readonly comment: string | null
}

/**
 * Input payload for replacing or appending to an existing UTF-8 Drive text file.
 */
export interface McpUpdateDriveFileInput {
	readonly fileId: string
	readonly content: string
	readonly mode: "replace" | "append"
}

/**
 * Extracted readable text from a decrypted Drive document (.pdf, .docx, .xlsx, plain text).
 */
export interface McpDocumentTextResult {
	readonly id: string
	readonly name: string
	readonly mimeType: string
	readonly size: number
	readonly format: string
	readonly truncated: boolean
	readonly text: string
}

/**
 * Compact daily briefing combining today's calendar events and unread inbox headers.
 */
export interface McpDailyBriefing {
	readonly dateIso: string
	readonly todayEvents: ReadonlyArray<McpCalendarEvent>
	readonly unreadEmails: ReadonlyArray<McpMailSummary>
	readonly totalUnreadCount: number
}
