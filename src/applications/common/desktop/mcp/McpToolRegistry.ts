import { McpBridgeFacade, McpToolInvocationLog } from "@tutao/native-bridge/generatedIpc/types"
import {
	assertAllowedKeys,
	assertArgsObject,
	InvalidParamsError,
	optionalBoolean,
	optionalBoundedInt,
	optionalEnum,
	optionalString,
	optionalStringArray,
	requireString,
	requireStringArray,
} from "./McpSchemaValidators.js"

export const LOCKED_SESSION_ERROR_MESSAGE = "Tuta Desktop is locked or logged out. Unlock the app to use Tuta MCP tools."

const MAX_LOG_ENTRIES = 50
const MAX_ERROR_SUMMARY_LENGTH = 160

/**
 * In-memory ring buffer recording MCP tool invocation metadata (timestamp, tool name,
 * and status/error code). Decrypted email, calendar, or Drive contents are never logged.
 */
export class McpInvocationLogBuffer {
	private readonly entries: McpToolInvocationLog[] = []

	constructor(private readonly maxEntries: number = MAX_LOG_ENTRIES) {}

	record(toolName: string, status: "success" | "error", errorSummary?: string | null): void {
		const sanitizedSummary = errorSummary ? sanitizeErrorSummary(errorSummary) : null
		this.entries.push({
			timestamp: Date.now(),
			toolName,
			status,
			errorSummary: sanitizedSummary,
		})
		if (this.entries.length > this.maxEntries) {
			this.entries.splice(0, this.entries.length - this.maxEntries)
		}
	}

	getEntries(): McpToolInvocationLog[] {
		return [...this.entries].reverse()
	}
}

export interface McpToolRegistryDeps {
	getBridge: () => McpBridgeFacade | null
	logBuffer: McpInvocationLogBuffer
	serverVersion: string
}

export interface McpToolAnnotations {
	readonly readOnlyHint: boolean
	readonly destructiveHint: boolean
	readonly idempotentHint: boolean
	readonly openWorldHint: boolean
}

export interface McpToolCallResult {
	readonly isError?: boolean
	readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>
	readonly structuredContent?: Record<string, unknown>
}

export interface McpToolDefinition {
	readonly name: string
	readonly title: string
	readonly description: string
	readonly inputSchema: Record<string, unknown>
	readonly annotations: McpToolAnnotations
	readonly execute: (rawArgs: unknown) => Promise<McpToolCallResult>
}

export interface McpResourceDefinition {
	readonly name: string
	readonly uri: string
	readonly title: string
	readonly description: string
	readonly mimeType: string
	readonly read: () => Promise<{ readonly contents: ReadonlyArray<{ readonly uri: string; readonly mimeType: string; readonly text: string }> }>
}

export interface McpPromptArgument {
	readonly name: string
	readonly description: string
	readonly required: boolean
}

export interface McpPromptDefinition {
	readonly name: string
	readonly title: string
	readonly description: string
	readonly arguments: readonly McpPromptArgument[]
	readonly get: (rawArgs: unknown) => {
		readonly description: string
		readonly messages: ReadonlyArray<{
			readonly role: "user"
			readonly content: { readonly type: "text"; readonly text: string }
		}>
	}
}

export interface McpRegistry {
	readonly serverName: string
	readonly serverVersion: string
	readonly tools: readonly McpToolDefinition[]
	readonly toolsByName: ReadonlyMap<string, McpToolDefinition>
	readonly resources: readonly McpResourceDefinition[]
	readonly resourcesByUri: ReadonlyMap<string, McpResourceDefinition>
	readonly prompts: readonly McpPromptDefinition[]
	readonly promptsByName: ReadonlyMap<string, McpPromptDefinition>
}

function makeToolAnnotations(readOnly: boolean, idempotent: boolean): McpToolAnnotations {
	return {
		readOnlyHint: readOnly,
		destructiveHint: false,
		idempotentHint: idempotent,
		openWorldHint: false,
	}
}

function emptySchema(): Record<string, unknown> {
	return {
		type: "object",
		properties: {},
		additionalProperties: false,
	}
}

/**
 * Builds Tuta Desktop's zero-dependency MCP registry: 26 safe tools, 3 read-only resources, and 3 prompts.
 * Never registers send_email, delete_email, delete_drive_file, or delete_calendar_event tools.
 */
export function createTutaMcpRegistry(deps: McpToolRegistryDeps): McpRegistry {
	async function invokeBridgeTool<T, A>(
		toolName: string,
		rawArgs: unknown,
		parseArgs: (obj: Record<string, unknown>) => A,
		call: (bridge: McpBridgeFacade, parsedArgs: A) => Promise<T>,
	): Promise<McpToolCallResult> {
		// Argument schema validation throws InvalidParamsError -> mapped to JSON-RPC -32602.
		const argsObj = assertArgsObject(rawArgs)
		const parsedArgs = parseArgs(argsObj)

		const bridge = deps.getBridge()
		if (bridge == null) {
			deps.logBuffer.record(toolName, "error", "Session locked or logged out")
			return {
				isError: true,
				content: [{ type: "text", text: LOCKED_SESSION_ERROR_MESSAGE }],
			}
		}

		try {
			const result = await call(bridge, parsedArgs)
			deps.logBuffer.record(toolName, "success", null)
			const structuredContent: Record<string, unknown> = Array.isArray(result)
				? { items: result, count: result.length }
				: (result as Record<string, unknown>)
			return {
				content: [{ type: "text", text: JSON.stringify(result) }],
				structuredContent,
			}
		} catch (e) {
			const rawMessage = e instanceof Error ? e.message : String(e)
			const normalizedMessage = isLockedSessionError(rawMessage) ? LOCKED_SESSION_ERROR_MESSAGE : rawMessage
			deps.logBuffer.record(toolName, "error", normalizedMessage)
			return {
				isError: true,
				content: [{ type: "text", text: normalizedMessage }],
			}
		}
	}

	async function invokeBridgeResource<T>(resourceName: string, uri: string, call: (bridge: McpBridgeFacade) => Promise<T>) {
		const bridge = deps.getBridge()
		if (bridge == null) {
			deps.logBuffer.record(`resource:${resourceName}`, "error", "Session locked or logged out")
			throw new Error(LOCKED_SESSION_ERROR_MESSAGE)
		}
		try {
			const result = await call(bridge)
			deps.logBuffer.record(`resource:${resourceName}`, "success", null)
			return {
				contents: [
					{
						uri,
						mimeType: "application/json",
						text: JSON.stringify(result),
					},
				],
			}
		} catch (e) {
			const rawMessage = e instanceof Error ? e.message : String(e)
			const normalizedMessage = isLockedSessionError(rawMessage) ? LOCKED_SESSION_ERROR_MESSAGE : rawMessage
			deps.logBuffer.record(`resource:${resourceName}`, "error", normalizedMessage)
			throw new Error(normalizedMessage)
		}
	}

	const tools: McpToolDefinition[] = [
		// ---- Mail tools ----
		{
			name: "search_emails",
			title: "Search Emails",
			description: "Search decrypted emails in the active unlocked Tuta Mail session.",
			inputSchema: {
				type: "object",
				properties: {
					query: { type: "string", minLength: 1, maxLength: 500, description: "Search query text." },
					folderName: { type: "string", maxLength: 200, description: "Optional folder name or system folder (e.g. inbox, sent, drafts)." },
					limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum results to return (default 10, max 50)." },
				},
				required: ["query"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"search_emails",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["query", "folderName", "limit"])
						return {
							query: requireString(obj, "query", { minLength: 1, maxLength: 500 }),
							folderName: optionalString(obj, "folderName", { maxLength: 200 }),
							limit: optionalBoundedInt(obj, "limit", 1, 50, 10),
						}
					},
					(bridge, args) => bridge.searchEmails(args.query, args.folderName, args.limit),
				),
		},
		{
			name: "list_mail_folders",
			title: "List Mail Folders",
			description: "List Tuta Mail folders and labels with IDs, folder types, and unread counts.",
			inputSchema: emptySchema(),
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"list_mail_folders",
					raw,
					(obj) => {
						assertAllowedKeys(obj, [])
						return {}
					},
					(bridge) => bridge.listMailFolders(),
				),
		},
		{
			name: "list_recent_emails",
			title: "List Recent Emails",
			description: "List recent emails in a folder (defaults to Inbox when folderId is omitted).",
			inputSchema: {
				type: "object",
				properties: {
					folderId: { type: "string", maxLength: 200, description: "Optional folder ID '<listId>/<elementId>' or folder name. Defaults to Inbox." },
					unreadOnly: { type: "boolean", description: "When true, only return unread emails." },
					limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum emails to return (default 20, max 50)." },
				},
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"list_recent_emails",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["folderId", "unreadOnly", "limit"])
						return {
							folderId: optionalString(obj, "folderId", { maxLength: 200 }),
							unreadOnly: optionalBoolean(obj, "unreadOnly", false),
							limit: optionalBoundedInt(obj, "limit", 1, 50, 20),
						}
					},
					(bridge, args) => bridge.listRecentEmails(args.folderId, args.unreadOnly, args.limit),
				),
		},
		{
			name: "get_email_thread",
			title: "Get Email Thread",
			description: "Retrieve a decrypted email conversation thread with plain-text bodies by mail ID (<listId>/<elementId>).",
			inputSchema: {
				type: "object",
				properties: {
					mailId: { type: "string", minLength: 1, maxLength: 200, description: "Mail ID in '<listId>/<elementId>' format." },
				},
				required: ["mailId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"get_email_thread",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["mailId"])
						return { mailId: requireString(obj, "mailId", { minLength: 1, maxLength: 200 }) }
					},
					(bridge, args) => bridge.getEmailThread(args.mailId),
				),
		},
		{
			name: "create_draft_reply",
			title: "Create Draft Reply",
			description: "Save a reply draft to Tuta Mail Drafts for human review without sending.",
			inputSchema: {
				type: "object",
				properties: {
					mailId: { type: "string", minLength: 1, maxLength: 200, description: "Target mail ID to reply to in '<listId>/<elementId>' format." },
					bodyText: { type: "string", minLength: 1, maxLength: 50000, description: "Plain-text reply body to save into the draft." },
				},
				required: ["mailId", "bodyText"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, false),
			execute: (raw) =>
				invokeBridgeTool(
					"create_draft_reply",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["mailId", "bodyText"])
						return {
							mailId: requireString(obj, "mailId", { minLength: 1, maxLength: 200 }),
							bodyText: requireString(obj, "bodyText", { minLength: 1, maxLength: 50000 }),
						}
					},
					(bridge, args) => bridge.createDraftReply(args.mailId, args.bodyText),
				),
		},
		{
			name: "create_draft_email",
			title: "Create Draft Email",
			description: "Save a new email draft to Tuta Mail Drafts for human review without sending.",
			inputSchema: {
				type: "object",
				properties: {
					to: {
						type: "array",
						items: { type: "string", minLength: 3, maxLength: 320 },
						minItems: 1,
						maxItems: 50,
						description: "Primary recipient email addresses.",
					},
					cc: {
						type: "array",
						items: { type: "string", minLength: 3, maxLength: 320 },
						maxItems: 50,
						description: "Optional CC recipient email addresses.",
					},
					subject: { type: "string", maxLength: 500, description: "Email subject line." },
					bodyText: { type: "string", minLength: 1, maxLength: 50000, description: "Plain-text email body to save into the draft." },
				},
				required: ["to", "subject", "bodyText"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, false),
			execute: (raw) =>
				invokeBridgeTool(
					"create_draft_email",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["to", "cc", "subject", "bodyText"])
						return {
							to: requireStringArray(obj, "to", { minItems: 1, maxItems: 50, itemMinLength: 3, itemMaxLength: 320 }),
							cc: optionalStringArray(obj, "cc", { maxItems: 50, itemMinLength: 3, itemMaxLength: 320 }) ?? [],
							subject: requireString(obj, "subject", { maxLength: 500 }),
							bodyText: requireString(obj, "bodyText", { minLength: 1, maxLength: 50000 }),
						}
					},
					(bridge, args) => bridge.createDraftEmail(args.to, args.cc, args.subject, args.bodyText),
				),
		},
		{
			name: "update_draft_email",
			title: "Update Draft Email",
			description: "Update subject, recipients, or body of an existing draft in Drafts without creating duplicates or sending.",
			inputSchema: {
				type: "object",
				properties: {
					draftId: { type: "string", minLength: 1, maxLength: 200, description: "Draft mail ID in '<listId>/<elementId>' format." },
					subject: { type: "string", maxLength: 500, description: "Updated subject line." },
					to: {
						type: "array",
						items: { type: "string", minLength: 3, maxLength: 320 },
						maxItems: 50,
						description: "Updated primary recipients list.",
					},
					cc: {
						type: "array",
						items: { type: "string", minLength: 3, maxLength: 320 },
						maxItems: 50,
						description: "Updated CC recipients list.",
					},
					bodyText: { type: "string", maxLength: 50000, description: "Updated plain-text draft body." },
				},
				required: ["draftId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, true),
			execute: (raw) =>
				invokeBridgeTool(
					"update_draft_email",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["draftId", "subject", "to", "cc", "bodyText"])
						return {
							draftId: requireString(obj, "draftId", { minLength: 1, maxLength: 200 }),
							subject: optionalString(obj, "subject", { maxLength: 500 }),
							to: optionalStringArray(obj, "to", { maxItems: 50, itemMinLength: 3, itemMaxLength: 320 }),
							cc: optionalStringArray(obj, "cc", { maxItems: 50, itemMinLength: 3, itemMaxLength: 320 }),
							bodyText: optionalString(obj, "bodyText", { maxLength: 50000 }),
						}
					},
					(bridge, args) => bridge.updateDraftEmail(args),
				),
		},
		{
			name: "list_labels",
			title: "List Mail Labels",
			description: "List available Tuta mail labels with IDs, names, and colors.",
			inputSchema: emptySchema(),
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"list_labels",
					raw,
					(obj) => {
						assertAllowedKeys(obj, [])
						return {}
					},
					(bridge) => bridge.listLabels(),
				),
		},
		{
			name: "apply_mail_label",
			title: "Apply Mail Label",
			description: "Reversibly apply or remove a Tuta mail label on an email.",
			inputSchema: {
				type: "object",
				properties: {
					mailId: { type: "string", minLength: 1, maxLength: 200, description: "Target email ID in '<listId>/<elementId>' format." },
					labelId: { type: "string", minLength: 1, maxLength: 200, description: "Target label ID '<listId>/<elementId>' or exact label name." },
					remove: { type: "boolean", description: "When true, removes the label instead of applying it (default false)." },
				},
				required: ["mailId", "labelId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, true),
			execute: (raw) =>
				invokeBridgeTool(
					"apply_mail_label",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["mailId", "labelId", "remove"])
						return {
							mailId: requireString(obj, "mailId", { minLength: 1, maxLength: 200 }),
							labelId: requireString(obj, "labelId", { minLength: 1, maxLength: 200 }),
							remove: optionalBoolean(obj, "remove", false),
						}
					},
					async (bridge, args) => ({
						ok: await bridge.applyMailLabel(args.mailId, args.labelId, args.remove),
						mailId: args.mailId,
						labelId: args.labelId,
						action: args.remove ? "removed" : "applied",
					}),
				),
		},
		{
			name: "read_email_attachment_text",
			title: "Read Email Attachment Text",
			description: "Extract readable plain text from an email attachment (.pdf, .docx, .xlsx, .csv, .txt, .md, .json) up to 10 MB / 64 KB text.",
			inputSchema: {
				type: "object",
				properties: {
					mailId: { type: "string", minLength: 1, maxLength: 200, description: "Email ID in '<listId>/<elementId>' format." },
					attachmentId: { type: "string", minLength: 1, maxLength: 200, description: "Attachment file ID in '<listId>/<elementId>' format." },
				},
				required: ["mailId", "attachmentId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"read_email_attachment_text",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["mailId", "attachmentId"])
						return {
							mailId: requireString(obj, "mailId", { minLength: 1, maxLength: 200 }),
							attachmentId: requireString(obj, "attachmentId", { minLength: 1, maxLength: 200 }),
						}
					},
					(bridge, args) => bridge.readEmailAttachmentText(args.mailId, args.attachmentId),
				),
		},

		// ---- Calendar tools ----
		{
			name: "list_calendars",
			title: "List Calendars",
			description: "List accessible Tuta calendars with IDs, names, colors, and sharing state.",
			inputSchema: emptySchema(),
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"list_calendars",
					raw,
					(obj) => {
						assertAllowedKeys(obj, [])
						return {}
					},
					(bridge) => bridge.listCalendars(),
				),
		},
		{
			name: "list_calendar_events",
			title: "List Calendar Events",
			description: "List decrypted calendar events within an ISO-8601 date/time window.",
			inputSchema: {
				type: "object",
				properties: {
					startIso: { type: "string", minLength: 1, maxLength: 64, description: "Inclusive window start in ISO-8601 format." },
					endIso: { type: "string", minLength: 1, maxLength: 64, description: "Inclusive window end in ISO-8601 format." },
				},
				required: ["startIso", "endIso"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"list_calendar_events",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["startIso", "endIso"])
						return {
							startIso: requireString(obj, "startIso", { minLength: 1, maxLength: 64 }),
							endIso: requireString(obj, "endIso", { minLength: 1, maxLength: 64 }),
						}
					},
					(bridge, args) => bridge.listCalendarEvents(args.startIso, args.endIso),
				),
		},
		{
			name: "check_availability",
			title: "Check Calendar Availability",
			description: "Compute free intervals across user calendars within the requested ISO-8601 time window.",
			inputSchema: {
				type: "object",
				properties: {
					startIso: { type: "string", minLength: 1, maxLength: 64, description: "Window start in ISO-8601 format." },
					endIso: { type: "string", minLength: 1, maxLength: 64, description: "Window end in ISO-8601 format." },
					minDurationMinutes: { type: "integer", minimum: 1, maximum: 1440, description: "Minimum free slot duration in minutes (default 30)." },
				},
				required: ["startIso", "endIso"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"check_availability",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["startIso", "endIso", "minDurationMinutes"])
						return {
							startIso: requireString(obj, "startIso", { minLength: 1, maxLength: 64 }),
							endIso: requireString(obj, "endIso", { minLength: 1, maxLength: 64 }),
							minDurationMinutes: optionalBoundedInt(obj, "minDurationMinutes", 1, 1440, 30),
						}
					},
					(bridge, args) => bridge.checkAvailability(args.startIso, args.endIso, args.minDurationMinutes),
				),
		},
		{
			name: "create_calendar_event",
			title: "Create Calendar Event",
			description: "Create a non-recurring event in the specified calendar (or default primary calendar).",
			inputSchema: {
				type: "object",
				properties: {
					calendarId: { type: "string", maxLength: 200, description: "Target calendar ID (defaults to primary writable calendar)." },
					summary: { type: "string", minLength: 1, maxLength: 500, description: "Event title / summary." },
					startIso: { type: "string", minLength: 1, maxLength: 64, description: "Start timestamp in ISO-8601 format." },
					endIso: { type: "string", minLength: 1, maxLength: 64, description: "End timestamp in ISO-8601 format." },
					location: { type: "string", maxLength: 500, description: "Optional event location." },
					description: { type: "string", maxLength: 10000, description: "Optional event description." },
					isAllDay: { type: "boolean", description: "Whether this is an all-day event." },
				},
				required: ["summary", "startIso", "endIso"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, false),
			execute: (raw) =>
				invokeBridgeTool(
					"create_calendar_event",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["calendarId", "summary", "startIso", "endIso", "location", "description", "isAllDay"])
						return {
							calendarId: optionalString(obj, "calendarId", { maxLength: 200 }),
							summary: requireString(obj, "summary", { minLength: 1, maxLength: 500 }),
							startIso: requireString(obj, "startIso", { minLength: 1, maxLength: 64 }),
							endIso: requireString(obj, "endIso", { minLength: 1, maxLength: 64 }),
							location: optionalString(obj, "location", { maxLength: 500 }),
							description: optionalString(obj, "description", { maxLength: 10000 }),
							isAllDay: optionalBoolean(obj, "isAllDay", null),
						}
					},
					(bridge, args) => bridge.createCalendarEvent(args),
				),
		},
		{
			name: "search_calendar_events",
			title: "Search Calendar Events",
			description: "Search decrypted calendar events by keyword or attendee across a bounded date range (defaults to ±90 days).",
			inputSchema: {
				type: "object",
				properties: {
					query: { type: "string", minLength: 1, maxLength: 200, description: "Keyword or attendee name/email to match." },
					startIso: { type: "string", maxLength: 64, description: "Optional ISO-8601 window start (defaults to 90 days ago)." },
					endIso: { type: "string", maxLength: 64, description: "Optional ISO-8601 window end (defaults to 90 days ahead)." },
					limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum matching events to return (default 25, max 50)." },
				},
				required: ["query"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"search_calendar_events",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["query", "startIso", "endIso", "limit"])
						return {
							query: requireString(obj, "query", { minLength: 1, maxLength: 200 }),
							startIso: optionalString(obj, "startIso", { maxLength: 64 }),
							endIso: optionalString(obj, "endIso", { maxLength: 64 }),
							limit: optionalBoundedInt(obj, "limit", 1, 50, 25),
						}
					},
					(bridge, args) => bridge.searchCalendarEvents(args.query, args.startIso, args.endIso, args.limit),
				),
		},
		{
			name: "update_calendar_event",
			title: "Update Calendar Event",
			description: "Update title, start/end time, location, or description on an existing non-recurring event.",
			inputSchema: {
				type: "object",
				properties: {
					eventId: { type: "string", minLength: 1, maxLength: 200, description: "Existing event ID in '<listId>/<elementId>' format." },
					summary: { type: "string", minLength: 1, maxLength: 500, description: "Updated event title / summary." },
					startIso: { type: "string", maxLength: 64, description: "Updated start timestamp in ISO-8601 format." },
					endIso: { type: "string", maxLength: 64, description: "Updated end timestamp in ISO-8601 format." },
					location: { type: "string", maxLength: 500, description: "Updated event location." },
					description: { type: "string", maxLength: 10000, description: "Updated event description." },
					isAllDay: { type: "boolean", description: "Updated all-day flag." },
				},
				required: ["eventId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, true),
			execute: (raw) =>
				invokeBridgeTool(
					"update_calendar_event",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["eventId", "summary", "startIso", "endIso", "location", "description", "isAllDay"])
						return {
							eventId: requireString(obj, "eventId", { minLength: 1, maxLength: 200 }),
							summary: optionalString(obj, "summary", { minLength: 1, maxLength: 500 }),
							startIso: optionalString(obj, "startIso", { maxLength: 64 }),
							endIso: optionalString(obj, "endIso", { maxLength: 64 }),
							location: optionalString(obj, "location", { maxLength: 500 }),
							description: optionalString(obj, "description", { maxLength: 10000 }),
							isAllDay: optionalBoolean(obj, "isAllDay", null),
						}
					},
					(bridge, args) => bridge.updateCalendarEvent(args),
				),
		},

		// ---- Contacts tools ----
		{
			name: "search_contacts",
			title: "Search Contacts",
			description: "Search decrypted contacts by name, email address, or company.",
			inputSchema: {
				type: "object",
				properties: {
					query: { type: "string", minLength: 1, maxLength: 200, description: "Name, email, or company query." },
					limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum contacts to return (default 20, max 50)." },
				},
				required: ["query"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"search_contacts",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["query", "limit"])
						return {
							query: requireString(obj, "query", { minLength: 1, maxLength: 200 }),
							limit: optionalBoundedInt(obj, "limit", 1, 50, 20),
						}
					},
					(bridge, args) => bridge.searchContacts(args.query, args.limit),
				),
		},
		{
			name: "get_contact_details",
			title: "Get Contact Details",
			description: "Return full decrypted contact fields (emails, phones, addresses, company, role, notes) by contact ID.",
			inputSchema: {
				type: "object",
				properties: {
					contactId: { type: "string", minLength: 1, maxLength: 200, description: "Contact ID in '<listId>/<elementId>' format." },
				},
				required: ["contactId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"get_contact_details",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["contactId"])
						return { contactId: requireString(obj, "contactId", { minLength: 1, maxLength: 200 }) }
					},
					(bridge, args) => bridge.getContactDetails(args.contactId),
				),
		},
		{
			name: "create_contact",
			title: "Create Contact",
			description: "Create a new contact in Tuta Contacts.",
			inputSchema: {
				type: "object",
				properties: {
					firstName: { type: "string", maxLength: 200, description: "Contact first name." },
					lastName: { type: "string", maxLength: 200, description: "Contact last name." },
					company: { type: "string", maxLength: 200, description: "Company or organization." },
					role: { type: "string", maxLength: 200, description: "Job title or role." },
					mailAddresses: {
						type: "array",
						items: { type: "string", minLength: 3, maxLength: 320 },
						maxItems: 20,
						description: "Email addresses.",
					},
					phoneNumbers: {
						type: "array",
						items: { type: "string", minLength: 1, maxLength: 100 },
						maxItems: 20,
						description: "Phone numbers.",
					},
					addresses: {
						type: "array",
						items: { type: "string", minLength: 1, maxLength: 500 },
						maxItems: 10,
						description: "Postal addresses.",
					},
					comment: { type: "string", maxLength: 5000, description: "Notes or comments." },
				},
				required: ["firstName", "lastName", "mailAddresses"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, false),
			execute: (raw) =>
				invokeBridgeTool(
					"create_contact",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["firstName", "lastName", "company", "role", "mailAddresses", "phoneNumbers", "addresses", "comment"])
						return {
							firstName: requireString(obj, "firstName", { maxLength: 200 }),
							lastName: requireString(obj, "lastName", { maxLength: 200 }),
							company: optionalString(obj, "company", { maxLength: 200 }),
							role: optionalString(obj, "role", { maxLength: 200 }),
							mailAddresses: requireStringArray(obj, "mailAddresses", { maxItems: 20, itemMinLength: 3, itemMaxLength: 320 }),
							phoneNumbers: optionalStringArray(obj, "phoneNumbers", { maxItems: 20, itemMinLength: 1, itemMaxLength: 100 }),
							addresses: optionalStringArray(obj, "addresses", { maxItems: 10, itemMinLength: 1, itemMaxLength: 500 }),
							comment: optionalString(obj, "comment", { maxLength: 5000 }),
						}
					},
					(bridge, args) => bridge.createContact(args),
				),
		},

		// ---- Drive tools ----
		{
			name: "list_drive_folder",
			title: "List Drive Folder",
			description: "List files and subfolders in Tuta Drive root (when folderId is omitted) or in a specified folder ID.",
			inputSchema: {
				type: "object",
				properties: {
					folderId: { type: "string", maxLength: 200, description: "Optional folder ID '<listId>/<elementId>'. Omit for Drive root." },
				},
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"list_drive_folder",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["folderId"])
						return { folderId: optionalString(obj, "folderId", { maxLength: 200 }) }
					},
					(bridge, args) => bridge.listDriveFolder(args.folderId),
				),
		},
		{
			name: "search_drive_files",
			title: "Search Drive Files",
			description: "Search Tuta Drive files by filename or MIME type.",
			inputSchema: {
				type: "object",
				properties: {
					query: { type: "string", minLength: 1, maxLength: 500, description: "Filename or MIME type search query." },
					limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum results to return (default 20, max 50)." },
				},
				required: ["query"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"search_drive_files",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["query", "limit"])
						return {
							query: requireString(obj, "query", { minLength: 1, maxLength: 500 }),
							limit: optionalBoundedInt(obj, "limit", 1, 50, 20),
						}
					},
					(bridge, args) => bridge.searchDriveFiles(args.query, args.limit),
				),
		},
		{
			name: "read_drive_file",
			title: "Read Drive File",
			description: "Read a decrypted UTF-8 text, markdown, CSV, or JSON Drive file under 512 KB.",
			inputSchema: {
				type: "object",
				properties: {
					fileId: { type: "string", minLength: 1, maxLength: 200, description: "Drive file ID in '<listId>/<elementId>' format." },
				},
				required: ["fileId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"read_drive_file",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["fileId"])
						return { fileId: requireString(obj, "fileId", { minLength: 1, maxLength: 200 }) }
					},
					(bridge, args) => bridge.readDriveFile(args.fileId),
				),
		},
		{
			name: "create_drive_text_file",
			title: "Create Drive Text File",
			description: "Create a new UTF-8 text/markdown/JSON/CSV file under 512 KB in Tuta Drive without overwriting existing files.",
			inputSchema: {
				type: "object",
				properties: {
					folderId: { type: "string", maxLength: 200, description: "Target folder ID '<listId>/<elementId>'. Omit for Drive root." },
					filename: { type: "string", minLength: 1, maxLength: 255, description: "Filename ending in .txt, .md, .markdown, .json, .csv, or .tsv." },
					content: { type: "string", maxLength: 524288, description: "UTF-8 text content (max 512 KB)." },
				},
				required: ["filename", "content"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, false),
			execute: (raw) =>
				invokeBridgeTool(
					"create_drive_text_file",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["folderId", "filename", "content"])
						return {
							folderId: optionalString(obj, "folderId", { maxLength: 200 }),
							filename: requireString(obj, "filename", { minLength: 1, maxLength: 255 }),
							content: requireString(obj, "content", { maxLength: 524288 }),
						}
					},
					(bridge, args) => bridge.createDriveTextFile(args.folderId, args.filename, args.content),
				),
		},
		{
			name: "update_drive_text_file",
			title: "Update Drive Text File",
			description: "Append to or replace content in an existing UTF-8 text/markdown/JSON/CSV Drive file (max 512 KB).",
			inputSchema: {
				type: "object",
				properties: {
					fileId: { type: "string", minLength: 1, maxLength: 200, description: "Existing Drive file ID in '<listId>/<elementId>' format." },
					content: { type: "string", maxLength: 524288, description: "Text content to write or append." },
					mode: { type: "string", enum: ["replace", "append"], description: "Whether to replace entire content or append to it (default replace)." },
				},
				required: ["fileId", "content"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, false),
			execute: (raw) =>
				invokeBridgeTool(
					"update_drive_text_file",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["fileId", "content", "mode"])
						return {
							fileId: requireString(obj, "fileId", { minLength: 1, maxLength: 200 }),
							content: requireString(obj, "content", { maxLength: 524288 }),
							mode: optionalEnum(obj, "mode", ["replace", "append"] as const, "replace"),
						}
					},
					(bridge, args) => bridge.updateDriveTextFile(args),
				),
		},
		{
			name: "create_drive_folder",
			title: "Create Drive Folder",
			description: "Create a subfolder under parentFolderId (or Drive root when omitted) without overwriting existing items.",
			inputSchema: {
				type: "object",
				properties: {
					parentFolderId: { type: "string", maxLength: 200, description: "Parent folder ID '<listId>/<elementId>'. Omit for Drive root." },
					name: { type: "string", minLength: 1, maxLength: 255, description: "New folder name (must not contain '/', '\\', or '..')." },
				},
				required: ["name"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(false, false),
			execute: (raw) =>
				invokeBridgeTool(
					"create_drive_folder",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["parentFolderId", "name"])
						return {
							parentFolderId: optionalString(obj, "parentFolderId", { maxLength: 200 }),
							name: requireString(obj, "name", { minLength: 1, maxLength: 255 }),
						}
					},
					(bridge, args) => bridge.createDriveFolder(args.parentFolderId, args.name),
				),
		},
		{
			name: "read_drive_document_text",
			title: "Read Drive Document Text",
			description: "Extract readable plain text from .pdf, .docx, .xlsx, and UTF-8 plain-text Drive files (up to 10 MB raw / 64 KB text).",
			inputSchema: {
				type: "object",
				properties: {
					fileId: { type: "string", minLength: 1, maxLength: 200, description: "Drive file ID in '<listId>/<elementId>' format." },
				},
				required: ["fileId"],
				additionalProperties: false,
			},
			annotations: makeToolAnnotations(true, true),
			execute: (raw) =>
				invokeBridgeTool(
					"read_drive_document_text",
					raw,
					(obj) => {
						assertAllowedKeys(obj, ["fileId"])
						return { fileId: requireString(obj, "fileId", { minLength: 1, maxLength: 200 }) }
					},
					(bridge, args) => bridge.readDriveDocumentText(args.fileId),
				),
		},
	]

	const resources: McpResourceDefinition[] = [
		{
			name: "briefing_today",
			uri: "tuta://briefing/today",
			title: "Today's Briefing",
			description: "Today's decrypted calendar events and unread inbox headers (max 25 unread emails).",
			mimeType: "application/json",
			read: () => invokeBridgeResource("briefing_today", "tuta://briefing/today", (bridge) => bridge.getDailyBriefing(25)),
		},
		{
			name: "mail_drafts",
			uri: "tuta://mail/drafts",
			title: "Current Email Drafts",
			description: "Current drafts in Tuta Mail Drafts (ID, subject, recipients, modified timestamp).",
			mimeType: "application/json",
			read: () => invokeBridgeResource("mail_drafts", "tuta://mail/drafts", (bridge) => bridge.listDrafts(25)),
		},
		{
			name: "drive_recent",
			uri: "tuta://drive/recent",
			title: "Recent Drive Files",
			description: "Recently modified files in Tuta Drive (max 25 items).",
			mimeType: "application/json",
			read: () => invokeBridgeResource("drive_recent", "tuta://drive/recent", (bridge) => bridge.listRecentDriveFiles(25)),
		},
	]

	const prompts: McpPromptDefinition[] = [
		{
			name: "daily_briefing",
			title: "Daily Briefing",
			description: "Read tuta://briefing/today and produce a concise morning schedule + priority inbox summary.",
			arguments: [],
			get: (raw) => {
				const args = assertArgsObject(raw)
				assertAllowedKeys(args, [])
				return {
					description: "Read tuta://briefing/today and produce a concise morning schedule + priority inbox summary.",
					messages: [
						{
							role: "user",
							content: {
								type: "text",
								text: [
									"Read the MCP resource `tuta://briefing/today` (and call `get_email_thread` for any urgent unread emails if needed).",
									"Produce a concise daily briefing with:",
									"1. Today's schedule (chronological times, locations, attendees).",
									"2. Priority unread emails grouped by action required vs. FYI.",
									"3. Suggested next actions or draft replies to prepare.",
								].join("\n"),
							},
						},
					],
				}
			},
		},
		{
			name: "triage_inbox",
			title: "Triage Inbox",
			description: "Inspect unread inbox emails, group by urgency, and propose labels or draft replies without sending.",
			arguments: [],
			get: (raw) => {
				const args = assertArgsObject(raw)
				assertAllowedKeys(args, [])
				return {
					description: "Inspect unread inbox emails, group by urgency, and propose labels or draft replies without sending.",
					messages: [
						{
							role: "user",
							content: {
								type: "text",
								text: [
									"Use `list_recent_emails` (with `unreadOnly: true`) and `list_labels` to review the user's unread inbox messages.",
									"Group messages into: Urgent / Needs Reply Today, Follow-Up This Week, and Low Priority / Newsletters.",
									"Propose appropriate labels (`apply_mail_label`) or draft replies (`create_draft_reply` / `create_draft_email`). Never claim an email has been sent; all drafts stay in Drafts for human review.",
								].join("\n"),
							},
						},
					],
				}
			},
		},
		{
			name: "prep_for_meeting",
			title: "Prepare for Meeting",
			description: "Locate a matching calendar event, pull related emails and Drive files, and synthesize a pre-meeting brief.",
			arguments: [
				{
					name: "eventQuery",
					description: "Event title, topic, or attendee name to prepare for.",
					required: true,
				},
			],
			get: (raw) => {
				const args = assertArgsObject(raw)
				assertAllowedKeys(args, ["eventQuery"])
				const eventQuery = requireString(args, "eventQuery", { minLength: 1 })
				return {
					description: "Locate a matching calendar event, pull related emails and Drive files, and synthesize a pre-meeting brief.",
					messages: [
						{
							role: "user",
							content: {
								type: "text",
								text: [
									`Prepare a concise pre-meeting brief for "${eventQuery}".`,
									"1. Call `search_calendar_events` to find the matching event and attendees.",
									"2. Use `search_emails` and `search_drive_files` (plus `get_email_thread` / `read_drive_document_text` where helpful) for relevant prior context.",
									"3. Summarize meeting logistics, key background context, open questions, and recommended talking points.",
								].join("\n"),
							},
						},
					],
				}
			},
		},
	]

	return {
		serverName: "tuta-desktop",
		serverVersion: deps.serverVersion,
		tools,
		toolsByName: new Map(tools.map((t) => [t.name, t])),
		resources,
		resourcesByUri: new Map(resources.map((r) => [r.uri, r])),
		prompts,
		promptsByName: new Map(prompts.map((p) => [p.name, p])),
	}
}

function isLockedSessionError(message: string): boolean {
	const lower = message.toLowerCase()
	return (
		message === LOCKED_SESSION_ERROR_MESSAGE ||
		lower.includes("locked or logged out") ||
		lower.includes("not fully logged in") ||
		lower.includes("webcontents was destroyed")
	)
}

function sanitizeErrorSummary(raw: string): string {
	const singleLine = raw.replace(/\s+/g, " ").trim()
	if (singleLine.length <= MAX_ERROR_SUMMARY_LENGTH) {
		return singleLine
	}
	return singleLine.slice(0, MAX_ERROR_SUMMARY_LENGTH - 3) + "..."
}

export { InvalidParamsError }
