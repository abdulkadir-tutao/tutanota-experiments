/* generated file, don't edit. */

import { McpMailSummary } from "../types/McpMailSummary"
import { McpMailThread } from "../types/McpMailThread"
import { McpDraftResult } from "../types/McpDraftResult"
import { McpMailFolder } from "../types/McpMailFolder"
import { McpUpdateDraftInput } from "../types/McpUpdateDraftInput"
import { McpMailLabel } from "../types/McpMailLabel"
import { McpAttachmentTextResult } from "../types/McpAttachmentTextResult"
import { McpDraftSummary } from "../types/McpDraftSummary"
import { McpCalendarEvent } from "../types/McpCalendarEvent"
import { McpCalendarInfo } from "../types/McpCalendarInfo"
import { McpTimeSlot } from "../types/McpTimeSlot"
import { McpCreateEventInput } from "../types/McpCreateEventInput"
import { McpUpdateEventInput } from "../types/McpUpdateEventInput"
import { McpContactSummary } from "../types/McpContactSummary"
import { McpContactDetails } from "../types/McpContactDetails"
import { McpCreateContactInput } from "../types/McpCreateContactInput"
import { McpDriveItem } from "../types/McpDriveItem"
import { McpDriveFileContent } from "../types/McpDriveFileContent"
import { McpUpdateDriveFileInput } from "../types/McpUpdateDriveFileInput"
import { McpDocumentTextResult } from "../types/McpDocumentTextResult"
import { McpDailyBriefing } from "../types/McpDailyBriefing"
/**
 * Typed bridge invoked by the Desktop MCP server to access decrypted Mail, Calendar, Contacts, and Drive data in the active unlocked session.
 */
export interface McpBridgeFacade {
	/**
	 * Search emails and return typed summary items.
	 */
	searchEmails(query: string, folderName: string | null, limit: number): Promise<ReadonlyArray<McpMailSummary>>

	/**
	 * Get decrypted email thread messages with sanitized plain text bodies.
	 */
	getEmailThread(mailId: string): Promise<McpMailThread>

	/**
	 * Save a reply draft without sending.
	 */
	createDraftReply(mailId: string, bodyText: string): Promise<McpDraftResult>

	/**
	 * List accessible mail folders and labels with unread counts.
	 */
	listMailFolders(): Promise<ReadonlyArray<McpMailFolder>>

	/**
	 * List recent emails from a folder (defaults to Inbox when folderId is null).
	 */
	listRecentEmails(folderId: string | null, unreadOnly: boolean, limit: number): Promise<ReadonlyArray<McpMailSummary>>

	/**
	 * Create a new email draft in Drafts without sending.
	 */
	createDraftEmail(to: ReadonlyArray<string>, cc: ReadonlyArray<string>, subject: string, bodyText: string): Promise<McpDraftResult>

	/**
	 * Update subject, recipients, or body of an existing draft in Drafts without creating duplicates or sending.
	 */
	updateDraftEmail(input: McpUpdateDraftInput): Promise<McpDraftResult>

	/**
	 * List available Tuta mail labels with IDs, names, and colors.
	 */
	listLabels(): Promise<ReadonlyArray<McpMailLabel>>

	/**
	 * Apply or remove a label on a specified email ID reversibly.
	 */
	applyMailLabel(mailId: string, labelId: string, remove: boolean): Promise<boolean>

	/**
	 * Extract readable plain text from an email attachment via the shared client-side extractor.
	 */
	readEmailAttachmentText(mailId: string, attachmentId: string): Promise<McpAttachmentTextResult>

	/**
	 * List current email drafts in Drafts.
	 */
	listDrafts(limit: number): Promise<ReadonlyArray<McpDraftSummary>>

	/**
	 * List decrypted calendar events in an ISO timestamp range.
	 */
	listCalendarEvents(startIso: string, endIso: string): Promise<ReadonlyArray<McpCalendarEvent>>

	/**
	 * List accessible calendars with names and colors.
	 */
	listCalendars(): Promise<ReadonlyArray<McpCalendarInfo>>

	/**
	 * Compute free intervals across user calendars within the requested window.
	 */
	checkAvailability(startIso: string, endIso: string, minDurationMinutes: number): Promise<ReadonlyArray<McpTimeSlot>>

	/**
	 * Create a non-recurring calendar event.
	 */
	createCalendarEvent(input: McpCreateEventInput): Promise<McpCalendarEvent>

	/**
	 * Search decrypted calendar events by keyword or attendee across a bounded date range.
	 */
	searchCalendarEvents(query: string, startIso: string | null, endIso: string | null, limit: number): Promise<ReadonlyArray<McpCalendarEvent>>

	/**
	 * Update title, time, location, or description on an existing non-recurring calendar event.
	 */
	updateCalendarEvent(input: McpUpdateEventInput): Promise<McpCalendarEvent>

	/**
	 * Search decrypted contacts by name, email address, or company.
	 */
	searchContacts(query: string, limit: number): Promise<ReadonlyArray<McpContactSummary>>

	/**
	 * Get full decrypted fields for a contact by ID.
	 */
	getContactDetails(contactId: string): Promise<McpContactDetails>

	/**
	 * Create a new contact in Tuta Contacts.
	 */
	createContact(input: McpCreateContactInput): Promise<McpContactDetails>

	/**
	 * Search Drive files by filename or MIME type.
	 */
	searchDriveFiles(query: string, limit: number): Promise<ReadonlyArray<McpDriveItem>>

	/**
	 * Read a UTF-8 text/markdown/CSV/JSON Drive file under 512 KB.
	 */
	readDriveFile(fileId: string): Promise<McpDriveFileContent>

	/**
	 * List files and subfolders in Drive root (when folderId is null) or a specified folder.
	 */
	listDriveFolder(folderId: string | null): Promise<ReadonlyArray<McpDriveItem>>

	/**
	 * Create a new UTF-8 text/markdown/JSON/CSV file under 512 KB without overwriting.
	 */
	createDriveTextFile(folderId: string | null, filename: string, content: string): Promise<McpDriveItem>

	/**
	 * Replace or append content in an existing UTF-8 text/markdown/JSON/CSV Drive file under 512 KB.
	 */
	updateDriveTextFile(input: McpUpdateDriveFileInput): Promise<McpDriveItem>

	/**
	 * Create a subfolder in Drive root or under parentFolderId without path traversal or overwriting.
	 */
	createDriveFolder(parentFolderId: string | null, name: string): Promise<McpDriveItem>

	/**
	 * Extract readable plain text from .pdf, .docx, .xlsx, and UTF-8 text Drive files.
	 */
	readDriveDocumentText(fileId: string): Promise<McpDocumentTextResult>

	/**
	 * List recently modified Drive files.
	 */
	listRecentDriveFiles(limit: number): Promise<ReadonlyArray<McpDriveItem>>

	/**
	 * Get today's calendar events and unread inbox headers for briefing.
	 */
	getDailyBriefing(maxUnread: number): Promise<McpDailyBriefing>
}
