import { deviceConfig } from "../misc/DeviceConfig.js"
import { AiComposeContext, AiComposeProvider } from "./AiComposeTypes.js"
import { validateAiBaseUrl } from "./AiUrlUtils.js"

export const AI_CROSS_APP_MAX_DOC_CHARS = 12000
export const AI_MULTI_MAIL_DIGEST_LIMIT = 15

export interface ParsedAiCalendarEvent {
	readonly summary: string
	readonly startIso: string
	readonly endIso: string
	readonly location: string
	readonly description: string
	readonly isAllDay: boolean
}

export interface ParsedAiSearchFilter {
	readonly query: string
	readonly startDateIso: string | null
	readonly endDateIso: string | null
	readonly folderName: string | null
	readonly hasAttachment: boolean | null
}

export interface ParsedAiInboxRule {
	readonly name: string
	readonly conditionType: "from" | "to" | "cc" | "subject" | "body" | "header"
	readonly conditionValue: string
	readonly actionType: "move" | "label"
	readonly targetName: string
}

export interface ParsedAiContact {
	readonly firstName: string
	readonly lastName: string
	readonly company: string
	readonly role: string
	readonly mailAddress: string
	readonly phoneNumber: string
	readonly address: string
	readonly comment: string
}

export interface ParsedAiPreSendIssue {
	readonly severity: "warning" | "info"
	readonly title: string
	readonly detail: string
}

export interface ParsedAiPreSendCheck {
	readonly issues: readonly ParsedAiPreSendIssue[]
}

export interface DigestMailInput {
	readonly subject: string
	readonly sender: string
	readonly dateIso: string
	readonly snippet: string
}

/**
 * Returns true only when the user has opted in (AI Sparkle enabled) and configured
 * a valid provider Base URL and non-empty Model ID.
 */
export function isAiAssistantReady(): boolean {
	const settings = deviceConfig.getAiComposeSettings()
	if (!settings.enabled || settings.modelId.trim().length === 0) {
		return false
	}
	return validateAiBaseUrl(settings.baseUrl).valid
}

/**
 * Streams an AI response to completion and returns the accumulated text.
 */
export async function collectAiResponse(
	provider: AiComposeProvider,
	prompt: string,
	context: AiComposeContext,
	signal: AbortSignal,
	onChunk?: (accumulated: string) => void,
): Promise<string> {
	let accumulated = ""
	for await (const chunk of provider.generate(prompt, context, signal)) {
		if (signal.aborted) {
			break
		}
		accumulated += chunk
		onChunk?.(accumulated)
	}
	return accumulated.trim()
}

export function buildEmailSummaryPrompt(): string {
	return [
		"Summarize this email concisely for quick reading.",
		"Format with:",
		"- 2–3 bullet Key Takeaways",
		"- Bullet Action Items (if any, or 'None')",
		"Stay strictly factual to the provided email text.",
	].join("\n")
}

export function buildSmartReplyPrompt(intent: string): string {
	return [
		`Draft a clear, natural email reply with this intent: ${intent.trim()}`,
		"Write only the reply body text without a subject line or extra commentary.",
	].join("\n")
}

export function buildExtractEventPrompt(referenceDate: Date = new Date()): string {
	return [
		`Extract the single most prominent calendar event or meeting mentioned in this email.`,
		`Current local reference timestamp: ${referenceDate.toISOString()}.`,
		`Respond ONLY with a valid JSON object using these exact keys:`,
		`{"summary": string, "startIso": string (ISO-8601), "endIso": string (ISO-8601), "location": string, "description": string, "isAllDay": boolean}`,
		`If no meeting/event date is found, return {"summary": ""}`,
	].join("\n")
}

export function buildCalendarQuickAddPrompt(naturalLanguageInput: string, referenceDate: Date = new Date()): string {
	return [
		`Parse the following natural-language calendar request into a structured event.`,
		`Current reference timestamp: ${referenceDate.toISOString()}.`,
		`Request: "${naturalLanguageInput.trim()}"`,
		`Respond ONLY with a valid JSON object using these exact keys:`,
		`{"summary": string, "startIso": string (ISO-8601), "endIso": string (ISO-8601), "location": string, "description": string, "isAllDay": boolean}`,
		`If duration is omitted, default to 1 hour. If no time of day is given, set isAllDay to true.`,
	].join("\n")
}

export function buildDriveDocumentPrompt(filename: string, question: string | null): string {
	const instruction = question?.trim()
		? `Answer the following question about the document "${filename}":\n${question.trim()}`
		: `Provide a concise, structured summary of the document "${filename}", highlighting key topics and takeaways.`
	return instruction
}

export function capAiDocumentText(text: string, maxChars: number = AI_CROSS_APP_MAX_DOC_CHARS): string {
	const trimmed = text.trim()
	if (trimmed.length <= maxChars) {
		return trimmed
	}
	return trimmed.slice(0, maxChars - 1) + "…"
}

/**
 * Extracts and validates structured calendar event JSON from plain, markdown-fenced,
 * or prose-wrapped LLM responses. Returns null if invalid or missing a summary/start.
 */
export function parseAiCalendarEventJson(rawText: string, referenceDate: Date = new Date()): ParsedAiCalendarEvent | null {
	const jsonCandidate = extractFirstJsonObject(rawText)
	if (jsonCandidate == null) {
		return null
	}

	let parsed: Record<string, unknown>
	try {
		const rawParsed = JSON.parse(jsonCandidate)
		if (rawParsed == null || typeof rawParsed !== "object" || Array.isArray(rawParsed)) {
			return null
		}
		parsed = rawParsed as Record<string, unknown>
	} catch {
		return null
	}

	const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : ""
	if (summary.length === 0) {
		return null
	}

	const rawStart = typeof parsed.startIso === "string" ? parsed.startIso.trim() : ""
	let startMs = Date.parse(rawStart)
	if (!Number.isFinite(startMs)) {
		return null
	}

	// Guard against obviously invalid negative/far-past years
	if (new Date(startMs).getFullYear() < 1970) {
		const fallback = new Date(referenceDate.getTime())
		startMs = fallback.getTime()
	}

	const rawEnd = typeof parsed.endIso === "string" ? parsed.endIso.trim() : ""
	let endMs = Date.parse(rawEnd)
	if (!Number.isFinite(endMs) || endMs <= startMs) {
		endMs = startMs + 60 * 60 * 1000
	}

	const isAllDay = Boolean(parsed.isAllDay)
	const location = typeof parsed.location === "string" ? parsed.location.trim() : ""
	const description = typeof parsed.description === "string" ? parsed.description.trim() : ""

	return {
		summary,
		startIso: new Date(startMs).toISOString(),
		endIso: new Date(endMs).toISOString(),
		location,
		description,
		isAllDay,
	}
}

function extractFirstJsonObject(raw: string): string | null {
	const trimmed = raw.trim()
	if (!trimmed) {
		return null
	}

	const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
	if (fencedMatch && fencedMatch[1]) {
		const inner = fencedMatch[1].trim()
		if (inner.startsWith("{") && inner.endsWith("}")) {
			return inner
		}
	}

	const firstBrace = trimmed.indexOf("{")
	const lastBrace = trimmed.lastIndexOf("}")
	if (firstBrace !== -1 && lastBrace > firstBrace) {
		return trimmed.slice(firstBrace, lastBrace + 1)
	}
	return null
}

function parseJsonRecord(rawText: string): Record<string, unknown> | null {
	const jsonCandidate = extractFirstJsonObject(rawText)
	if (jsonCandidate == null) {
		return null
	}
	try {
		const rawParsed = JSON.parse(jsonCandidate)
		if (rawParsed == null || typeof rawParsed !== "object" || Array.isArray(rawParsed)) {
			return null
		}
		return rawParsed as Record<string, unknown>
	} catch {
		return null
	}
}

export function buildNlSearchQueryPrompt(userQuery: string, scope: "mail" | "drive", referenceDate: Date = new Date()): string {
	return [
		`Convert the user's natural-language ${scope} search request into structured search filters.`,
		`Current reference date: ${referenceDate.toISOString().slice(0, 10)}.`,
		`User request: "${userQuery.trim()}"`,
		`Respond ONLY with a valid JSON object using these exact keys:`,
		`{"query": string, "startDateIso": string | null (YYYY-MM-DD), "endDateIso": string | null (YYYY-MM-DD), "folderName": string | null, "hasAttachment": boolean | null}`,
		`Keep "query" concise with the core keywords (avoid filler words like "from", "last quarter", "emails", or "files").`,
	].join("\n")
}

export function parseAiSearchFilterResponse(rawText: string, fallbackQuery: string = ""): ParsedAiSearchFilter {
	const parsed = parseJsonRecord(rawText)
	if (!parsed) {
		return {
			query: fallbackQuery.trim(),
			startDateIso: null,
			endDateIso: null,
			folderName: null,
			hasAttachment: null,
		}
	}
	const query = typeof parsed.query === "string" && parsed.query.trim().length > 0 ? parsed.query.trim() : fallbackQuery.trim()
	const startDateIso = normalizeDateOnlyIso(parsed.startDateIso)
	const endDateIso = normalizeDateOnlyIso(parsed.endDateIso)
	const folderName = typeof parsed.folderName === "string" && parsed.folderName.trim().length > 0 ? parsed.folderName.trim() : null
	const hasAttachment = typeof parsed.hasAttachment === "boolean" ? parsed.hasAttachment : null

	return { query, startDateIso, endDateIso, folderName, hasAttachment }
}

function normalizeDateOnlyIso(value: unknown): string | null {
	if (typeof value !== "string" || value.trim().length === 0) {
		return null
	}
	const trimmed = value.trim()
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		return Number.isFinite(Date.parse(trimmed)) ? trimmed : null
	}
	const ms = Date.parse(trimmed)
	if (!Number.isFinite(ms)) {
		return null
	}
	return new Date(ms).toISOString().slice(0, 10)
}

export function buildInboxRulePrompt(instruction: string, availableFolders: readonly string[], availableLabels: readonly string[]): string {
	return [
		`Convert this plain-language inbox rule into structured fields.`,
		`Instruction: "${instruction.trim()}"`,
		availableFolders.length > 0 ? `Available folders: ${availableFolders.join(", ")}` : `Available folders: Archive, Trash, Inbox`,
		availableLabels.length > 0 ? `Available labels: ${availableLabels.join(", ")}` : `Available labels: none`,
		`Respond ONLY with a valid JSON object using these exact keys:`,
		`{"name": string, "conditionType": "from" | "to" | "cc" | "subject" | "body" | "header", "conditionValue": string, "actionType": "move" | "label", "targetName": string}`,
	].join("\n")
}

export function parseAiInboxRuleResponse(rawText: string): ParsedAiInboxRule | null {
	const parsed = parseJsonRecord(rawText)
	if (!parsed) {
		return null
	}
	const conditionValue = typeof parsed.conditionValue === "string" ? parsed.conditionValue.trim() : ""
	const targetName = typeof parsed.targetName === "string" ? parsed.targetName.trim() : ""
	if (conditionValue.length === 0 && targetName.length === 0) {
		return null
	}
	const rawCondition = typeof parsed.conditionType === "string" ? parsed.conditionType.trim().toLowerCase() : "from"
	const conditionType: ParsedAiInboxRule["conditionType"] =
		rawCondition === "to" || rawCondition === "cc" || rawCondition === "subject" || rawCondition === "body" || rawCondition === "header"
			? rawCondition
			: "from"
	const rawAction = typeof parsed.actionType === "string" ? parsed.actionType.trim().toLowerCase() : "move"
	const actionType: ParsedAiInboxRule["actionType"] = rawAction === "label" ? "label" : "move"
	const name = typeof parsed.name === "string" && parsed.name.trim().length > 0 ? parsed.name.trim() : conditionValue || targetName || "AI Rule"

	return {
		name,
		conditionType,
		conditionValue,
		actionType,
		targetName,
	}
}

export function buildExtractContactPrompt(senderName: string, senderAddress: string): string {
	return [
		`Extract contact details for the sender from this email and its signature.`,
		`Sender hint: name="${senderName.trim()}", email="${senderAddress.trim()}".`,
		`Respond ONLY with a valid JSON object using these exact keys:`,
		`{"firstName": string, "lastName": string, "company": string, "role": string, "mailAddress": string, "phoneNumber": string, "address": string, "comment": string}`,
		`Leave any unknown field as an empty string "".`,
	].join("\n")
}

export function parseAiContactResponse(rawText: string, fallbackName: string = "", fallbackEmail: string = ""): ParsedAiContact | null {
	const parsed = parseJsonRecord(rawText)
	if (!parsed) {
		return null
	}
	const nameParts = fallbackName.trim().split(/\s+/).filter(Boolean)
	const defaultFirst = nameParts[0] ?? ""
	const defaultLast = nameParts.length > 1 ? nameParts.slice(1).join(" ") : ""

	const firstName = typeof parsed.firstName === "string" && parsed.firstName.trim() ? parsed.firstName.trim() : defaultFirst
	const lastName = typeof parsed.lastName === "string" && parsed.lastName.trim() ? parsed.lastName.trim() : defaultLast
	const mailAddress = typeof parsed.mailAddress === "string" && parsed.mailAddress.trim() ? parsed.mailAddress.trim() : fallbackEmail.trim()
	const company = typeof parsed.company === "string" ? parsed.company.trim() : ""
	const role = typeof parsed.role === "string" ? parsed.role.trim() : ""
	const phoneNumber = typeof parsed.phoneNumber === "string" ? parsed.phoneNumber.trim() : ""
	const address = typeof parsed.address === "string" ? parsed.address.trim() : ""
	const comment = typeof parsed.comment === "string" ? parsed.comment.trim() : ""

	if (!firstName && !lastName && !mailAddress) {
		return null
	}

	return {
		firstName,
		lastName,
		company,
		role,
		mailAddress,
		phoneNumber,
		address,
		comment,
	}
}

export function buildPreSendSanityCheckPrompt(subject: string, attachmentNames: readonly string[]): string {
	const attachmentList = attachmentNames.length > 0 ? attachmentNames.join(", ") : "none"
	return [
		`Perform a quick pre-send sanity check on the provided email draft.`,
		`Subject: "${subject.trim() || "(empty)"}"`,
		`Attached files: ${attachmentList}`,
		`Check specifically for:`,
		`1. Mentions of attachments/files when "Attached files" is "none" (or mismatched filenames).`,
		`2. Empty/missing subject line, unresolved placeholders (like [TBD], TODO, <name>), or unclear asks.`,
		`3. Accidental harsh/abrupt tone or missing clear call-to-action.`,
		`Respond ONLY with a valid JSON object using this exact schema:`,
		`{"issues": [{"severity": "warning" | "info", "title": string, "detail": string}]}`,
		`Return {"issues": []} if the draft looks ready to send.`,
	].join("\n")
}

export function parseAiPreSendCheckResponse(rawText: string): ParsedAiPreSendCheck {
	const parsed = parseJsonRecord(rawText)
	if (!parsed || !Array.isArray(parsed.issues)) {
		return { issues: [] }
	}
	const issues: ParsedAiPreSendIssue[] = []
	for (const raw of parsed.issues) {
		if (raw == null || typeof raw !== "object") continue
		const item = raw as Record<string, unknown>
		const title = typeof item.title === "string" ? item.title.trim() : ""
		const detail = typeof item.detail === "string" ? item.detail.trim() : ""
		if (!title && !detail) continue
		const severity: "warning" | "info" = item.severity === "warning" ? "warning" : "info"
		issues.push({
			severity,
			title: title || (severity === "warning" ? "Warning" : "Suggestion"),
			detail,
		})
	}
	return { issues }
}

export function capDigestEmails<T>(emails: readonly T[]): { items: readonly T[]; capped: boolean } {
	if (emails.length <= AI_MULTI_MAIL_DIGEST_LIMIT) {
		return { items: emails, capped: false }
	}
	return { items: emails.slice(0, AI_MULTI_MAIL_DIGEST_LIMIT), capped: true }
}

export function buildMultiMailDigestPrompt(emails: readonly DigestMailInput[]): { prompt: string; contextText: string; capped: boolean } {
	const { items, capped } = capDigestEmails(emails)
	const contextSections = items.map((mail, idx) => {
		const snippet = capAiDocumentText(mail.snippet, 650)
		return `[#${idx + 1}] Date: ${mail.dateIso}\nFrom: ${mail.sender}\nSubject: ${mail.subject}\n${snippet}`
	})
	const prompt = [
		`Create a grouped digest of these ${items.length} selected emails.`,
		`Format cleanly with:`,
		`- Executive Summary (2-3 sentences)`,
		`- Action Items & Replies Needed`,
		`- Key Topics / Decisions`,
		`Stay strictly grounded in the provided emails.`,
	].join("\n")

	return {
		prompt,
		contextText: contextSections.join("\n\n---\n\n"),
		capped,
	}
}

export function buildMeetingPrepPrompt(
	eventTitle: string,
	startIso: string,
	attendees: readonly string[],
	relatedEmailsCount: number,
	relatedFilesCount: number,
): string {
	return [
		`Synthesize a concise meeting prep brief for "${eventTitle}" (${startIso}).`,
		attendees.length > 0 ? `Attendees: ${attendees.join(", ")}` : `Attendees: none listed`,
		`Using the provided ${relatedEmailsCount} related email excerpt(s) and ${relatedFilesCount} related Drive file(s), summarize:`,
		`1. Past Discussion Points & Context`,
		`2. Open Questions / Decisions to Confirm`,
		`3. Suggested Agenda Talking Points`,
	].join("\n")
}
