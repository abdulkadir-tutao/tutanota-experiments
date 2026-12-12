export type McpToolCategory = "Mail" | "Calendar" | "Contacts" | "Drive"

export type McpToolAccessMode = "read" | "write" | "organize"

export interface McpToolMetadata {
	readonly name: string
	readonly category: McpToolCategory
	readonly description: string
	readonly mode: McpToolAccessMode
}

export interface McpResourceMetadata {
	readonly name: string
	readonly uri: string
	readonly description: string
}

export interface McpPromptMetadata {
	readonly name: string
	readonly description: string
	readonly argsSummary: string
}

export const MCP_TOOL_CATALOG: readonly McpToolMetadata[] = [
	// Mail
	{
		name: "search_emails",
		category: "Mail",
		description: "Search decrypted emails by keyword and optional folder.",
		mode: "read",
	},
	{
		name: "get_email_thread",
		category: "Mail",
		description: "Read a conversation thread with plain-text bodies and attachment metadata.",
		mode: "read",
	},
	{
		name: "list_mail_folders",
		category: "Mail",
		description: "List mail folders and labels with unread counts.",
		mode: "read",
	},
	{
		name: "list_recent_emails",
		category: "Mail",
		description: "List recent emails in Inbox or a chosen folder.",
		mode: "read",
	},
	{
		name: "list_labels",
		category: "Mail",
		description: "List available Tuta mail labels with IDs, names, and colors.",
		mode: "read",
	},
	{
		name: "read_email_attachment_text",
		category: "Mail",
		description: "Extract readable plain text from email attachments (.pdf, .docx, .xlsx, .csv, .txt, .md, .json).",
		mode: "read",
	},
	{
		name: "create_draft_reply",
		category: "Mail",
		description: "Save a reply draft to Drafts for human review (never sends).",
		mode: "write",
	},
	{
		name: "create_draft_email",
		category: "Mail",
		description: "Save a new email draft to Drafts for human review (never sends).",
		mode: "write",
	},
	{
		name: "update_draft_email",
		category: "Mail",
		description: "Update subject, recipients, or body of an existing draft without duplicates or sending.",
		mode: "write",
	},
	{
		name: "apply_mail_label",
		category: "Mail",
		description: "Reversibly apply or remove a Tuta mail label on an email.",
		mode: "organize",
	},
	// Calendar
	{
		name: "list_calendars",
		category: "Calendar",
		description: "List accessible calendars with names, colors, and sharing state.",
		mode: "read",
	},
	{
		name: "list_calendar_events",
		category: "Calendar",
		description: "List decrypted calendar events in an ISO timestamp range.",
		mode: "read",
	},
	{
		name: "search_calendar_events",
		category: "Calendar",
		description: "Search decrypted calendar events by keyword or attendee across a bounded range.",
		mode: "read",
	},
	{
		name: "check_availability",
		category: "Calendar",
		description: "Find free time intervals across calendars in a window.",
		mode: "read",
	},
	{
		name: "create_calendar_event",
		category: "Calendar",
		description: "Create a non-recurring event in a calendar.",
		mode: "write",
	},
	{
		name: "update_calendar_event",
		category: "Calendar",
		description: "Update title, time, location, or description on an existing non-recurring event.",
		mode: "write",
	},
	// Contacts
	{
		name: "search_contacts",
		category: "Contacts",
		description: "Search contacts by name, email address, or company.",
		mode: "read",
	},
	{
		name: "get_contact_details",
		category: "Contacts",
		description: "Return full decrypted fields (emails, phones, addresses, company, notes) for a contact.",
		mode: "read",
	},
	{
		name: "create_contact",
		category: "Contacts",
		description: "Create a new contact in Tuta Contacts.",
		mode: "write",
	},
	// Drive
	{
		name: "list_drive_folder",
		category: "Drive",
		description: "List files and subfolders in Drive root or a folder.",
		mode: "read",
	},
	{
		name: "search_drive_files",
		category: "Drive",
		description: "Search Drive files by filename or MIME type.",
		mode: "read",
	},
	{
		name: "read_drive_file",
		category: "Drive",
		description: "Read UTF-8 text, markdown, CSV, or JSON files under 512 KB.",
		mode: "read",
	},
	{
		name: "read_drive_document_text",
		category: "Drive",
		description: "Extract readable plain text from .pdf, .docx, .xlsx, and UTF-8 Drive files.",
		mode: "read",
	},
	{
		name: "create_drive_text_file",
		category: "Drive",
		description: "Create a new UTF-8 text/markdown/JSON/CSV file under 512 KB without overwriting.",
		mode: "write",
	},
	{
		name: "update_drive_text_file",
		category: "Drive",
		description: "Replace or append content in an existing UTF-8 Drive text/markdown/JSON/CSV file.",
		mode: "write",
	},
	{
		name: "create_drive_folder",
		category: "Drive",
		description: "Create a subfolder under Drive root or parentFolderId without path traversal or collisions.",
		mode: "write",
	},
]

export const MCP_RESOURCE_CATALOG: readonly McpResourceMetadata[] = [
	{
		name: "briefing_today",
		uri: "tuta://briefing/today",
		description: "Today's calendar events and unread inbox headers (max 25).",
	},
	{
		name: "mail_drafts",
		uri: "tuta://mail/drafts",
		description: "Current email drafts in Drafts (ID, subject, recipients, modified timestamp).",
	},
	{
		name: "drive_recent",
		uri: "tuta://drive/recent",
		description: "Recently modified Drive files (max 25 items).",
	},
]

export const MCP_PROMPT_CATALOG: readonly McpPromptMetadata[] = [
	{
		name: "daily_briefing",
		description: "Read tuta://briefing/today and synthesize a morning schedule + priority inbox summary.",
		argsSummary: "No arguments",
	},
	{
		name: "triage_inbox",
		description: "Group unread inbox emails by urgency and propose labels or draft replies (never sending).",
		argsSummary: "No arguments",
	},
	{
		name: "prep_for_meeting",
		description: "Find matching calendar events, pull related emails/Drive files, and prepare a meeting brief.",
		argsSummary: "eventQuery: string",
	},
]
