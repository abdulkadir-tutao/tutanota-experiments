import http from "node:http"
import type { AddressInfo } from "node:net"
import o from "@tutao/otest"
import { DesktopConfigKey } from "../../../../src/platform-kit/app-env"
import { McpBridgeFacade } from "../../../../src/app-kit/native-bridge/common/generatedipc/types/McpBridgeFacade.js"
import { AllConfigKeys } from "../../../../src/applications/common/desktop/config/DesktopConfig.js"
import { McpAuthStore, McpSafeStorage, McpTokenConfigStore } from "../../../../src/applications/common/desktop/mcp/McpAuthStore.js"
import { LOCKED_SESSION_ERROR_MESSAGE, McpInvocationLogBuffer } from "../../../../src/applications/common/desktop/mcp/McpToolRegistry.js"
import { DesktopMcpServer, MAX_REQUEST_BODY_BYTES, MCP_ENDPOINT_PATH } from "../../../../src/applications/common/desktop/mcp/DesktopMcpServer.js"

interface HttpResponseResult {
	statusCode: number
	headers: http.IncomingHttpHeaders
	body: string
}

function sendHttpRequest(options: {
	port: number
	path?: string
	method?: string
	headers?: Record<string, string>
	body?: string
}): Promise<HttpResponseResult> {
	return new Promise((resolve, reject) => {
		const bodyBytes = options.body != null ? Buffer.from(options.body, "utf8") : null
		const headers: Record<string, string> = {
			...(options.headers ?? {}),
		}
		if (bodyBytes != null && headers["Content-Length"] == null) {
			headers["Content-Length"] = String(bodyBytes.byteLength)
		}

		const req = http.request(
			{
				hostname: "127.0.0.1",
				port: options.port,
				path: options.path ?? MCP_ENDPOINT_PATH,
				method: options.method ?? "POST",
				headers,
			},
			(res) => {
				const chunks: Buffer[] = []
				res.on("data", (chunk: Buffer) => chunks.push(chunk))
				res.on("end", () => {
					resolve({
						statusCode: res.statusCode ?? 0,
						headers: res.headers,
						body: Buffer.concat(chunks).toString("utf8"),
					})
				})
			},
		)
		req.on("error", reject)
		if (bodyBytes != null) {
			req.write(bodyBytes)
		}
		req.end()
	})
}

function parseJsonRpcResponse(res: HttpResponseResult): any {
	const contentType = String(res.headers["content-type"] ?? "")
	if (contentType.includes("text/event-stream")) {
		const dataLines = res.body
			.split(/\r?\n/)
			.filter((line) => line.startsWith("data: "))
			.map((line) => line.slice("data: ".length).trim())
			.filter((line) => line.length > 0)
		for (let i = dataLines.length - 1; i >= 0; i--) {
			const parsed = JSON.parse(dataLines[i])
			if ("result" in parsed || "error" in parsed) {
				return parsed
			}
		}
		throw new Error(`No JSON-RPC result found in SSE stream: ${res.body}`)
	}
	return JSON.parse(res.body)
}

function createInMemoryConfig(initial: Partial<Record<AllConfigKeys, unknown>> = {}): McpTokenConfigStore & { data: Record<string, unknown> } {
	const data: Record<string, unknown> = { ...initial }
	return {
		data,
		async getVar(key) {
			return data[key] ?? null
		},
		async setVar(key, value) {
			data[key] = value
		},
	}
}

function createMockSafeStorage(available: boolean): McpSafeStorage {
	return {
		isEncryptionAvailable: () => available,
		encryptString: (plainText: string) => Buffer.from(`ENC:${plainText}`, "utf8"),
		decryptString: (encrypted: Buffer) => {
			const str = encrypted.toString("utf8")
			if (!str.startsWith("ENC:")) {
				throw new Error("Invalid mock ciphertext")
			}
			return str.slice(4)
		},
	}
}

function createMockBridge(secretSubject: string): McpBridgeFacade {
	return {
		async searchEmails() {
			return [
				{
					id: "L1/E1",
					subject: secretSubject,
					sender: { name: "Alice", address: "alice@example.com" },
					receivedDateIso: "2026-12-14T10:00:00.000Z",
					unread: true,
					state: "received",
					hasAttachments: false,
				},
			]
		},
		async listMailFolders() {
			return [{ id: "L0/F1", name: "Inbox", folderType: "Inbox", unreadCount: 3 }]
		},
		async listRecentEmails() {
			return [
				{
					id: "L1/E2",
					subject: "Recent Item",
					sender: { name: "Bob", address: "bob@example.com" },
					receivedDateIso: "2026-12-14T11:00:00.000Z",
					unread: true,
					state: "received",
					hasAttachments: true,
				},
			]
		},
		async getEmailThread(mailId) {
			return {
				threadId: "T1",
				subject: "Thread",
				messages: [
					{
						id: mailId,
						subject: "Thread",
						sender: { name: "Alice", address: "alice@example.com" },
						to: [],
						cc: [],
						receivedDateIso: "2026-12-14T10:00:00.000Z",
						unread: false,
						bodyText: "Hello",
						attachments: [],
					},
				],
			}
		},
		async createDraftReply(mailId) {
			return { draftId: "D1/M2", subject: `Re: ${mailId}`, to: ["alice@example.com"], cc: [], status: "saved_to_drafts" }
		},
		async createDraftEmail(to, cc, subject) {
			return { draftId: "D1/M3", subject, to: [...to], cc: [...cc], status: "saved_to_drafts" }
		},
		async listCalendars() {
			return [{ id: "CAL1", name: "Personal", color: "#4f8df7", isShared: false }]
		},
		async listCalendarEvents(startIso, endIso) {
			return [
				{
					id: "CL1/EV1",
					calendarId: "CAL1",
					calendarName: "Personal",
					summary: "Standup",
					description: "",
					location: "Room A",
					startIso,
					endIso,
					isAllDay: false,
					attendees: [],
				},
			]
		},
		async checkAvailability(startIso, endIso) {
			return [{ startIso, endIso, durationMinutes: 60 }]
		},
		async createCalendarEvent(input) {
			return {
				id: "CL1/EV2",
				calendarId: input.calendarId ?? "CAL1",
				calendarName: "Personal",
				summary: input.summary,
				description: input.description ?? "",
				location: input.location ?? "",
				startIso: input.startIso,
				endIso: input.endIso,
				isAllDay: Boolean(input.isAllDay),
				attendees: [],
			}
		},
		async searchContacts() {
			return [{ id: "CT1/C1", firstName: "Alice", lastName: "Smith", company: "Acme", mailAddresses: ["alice@example.com"] }]
		},
		async searchDriveFiles() {
			return [{ id: "DF1/F1", itemType: "file", name: "notes.md", mimeType: "text/markdown", size: 120, updatedDateIso: "2026-12-14T10:00:00.000Z" }]
		},
		async readDriveFile(fileId) {
			return { id: fileId, name: "note.txt", mimeType: "text/plain", size: 5, content: "hello" }
		},
		async listDriveFolder() {
			return [{ id: "DF0/D1", itemType: "folder", name: "Work", mimeType: null, size: 0, updatedDateIso: "2026-12-14T10:00:00.000Z" }]
		},
		async createDriveTextFile(_folderId, filename, content) {
			return {
				id: "DF1/F2",
				itemType: "file",
				name: filename,
				mimeType: "text/markdown",
				size: content.length,
				updatedDateIso: "2026-12-14T12:00:00.000Z",
			}
		},
		async updateDraftEmail(input) {
			return {
				draftId: input.draftId,
				subject: input.subject ?? "Updated",
				to: [...(input.to ?? ["alice@example.com"])],
				cc: [...(input.cc ?? [])],
				status: "updated_in_drafts",
			}
		},
		async listLabels() {
			return [{ id: "LB1/L1", name: "Important", color: "#ff5500" }]
		},
		async applyMailLabel() {
			return true
		},
		async readEmailAttachmentText(mailId, attachmentId) {
			return {
				mailId,
				attachmentId,
				name: "spec.pdf",
				mimeType: "application/pdf",
				size: 1024,
				format: "pdf",
				truncated: false,
				text: "Attachment plain text",
			}
		},
		async listDrafts() {
			return [
				{
					draftId: "D1/M2",
					subject: "Pending Draft",
					to: ["alice@example.com"],
					cc: [],
					modifiedDateIso: "2026-12-14T12:00:00.000Z",
				},
			]
		},
		async searchCalendarEvents(_query) {
			return [
				{
					id: "CL1/EV1",
					calendarId: "CAL1",
					calendarName: "Personal",
					summary: "Architecture Review",
					description: "",
					location: "Room A",
					startIso: "2026-12-14T15:00:00.000Z",
					endIso: "2026-12-14T16:00:00.000Z",
					isAllDay: false,
					attendees: [],
				},
			]
		},
		async updateCalendarEvent(input) {
			return {
				id: input.eventId,
				calendarId: "CAL1",
				calendarName: "Personal",
				summary: input.summary ?? "Updated Event",
				description: input.description ?? "",
				location: input.location ?? "",
				startIso: input.startIso ?? "2026-12-14T15:00:00.000Z",
				endIso: input.endIso ?? "2026-12-14T16:00:00.000Z",
				isAllDay: Boolean(input.isAllDay),
				attendees: [],
			}
		},
		async getContactDetails(contactId) {
			return {
				id: contactId,
				firstName: "Alice",
				lastName: "Smith",
				company: "Acme",
				role: "Engineer",
				birthdayIso: null,
				comment: "Key stakeholder",
				mailAddresses: ["alice@example.com"],
				phoneNumbers: ["+49123456"],
				addresses: ["Munich"],
			}
		},
		async createContact(input) {
			return {
				id: "CT1/C2",
				firstName: input.firstName,
				lastName: input.lastName,
				company: input.company ?? "",
				role: input.role ?? "",
				birthdayIso: null,
				comment: input.comment ?? "",
				mailAddresses: [...input.mailAddresses],
				phoneNumbers: [...(input.phoneNumbers ?? [])],
				addresses: [...(input.addresses ?? [])],
			}
		},
		async updateDriveTextFile(input) {
			return {
				id: input.fileId,
				itemType: "file",
				name: "note.txt",
				mimeType: "text/plain",
				size: input.content.length,
				updatedDateIso: "2026-12-14T13:00:00.000Z",
			}
		},
		async createDriveFolder(_parentFolderId, name) {
			return {
				id: "DF0/D2",
				itemType: "folder",
				name,
				mimeType: null,
				size: 0,
				updatedDateIso: "2026-12-14T13:00:00.000Z",
			}
		},
		async readDriveDocumentText(fileId) {
			return {
				id: fileId,
				name: "report.docx",
				mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
				size: 2048,
				format: "docx",
				truncated: false,
				text: "Extracted DOCX text",
			}
		},
		async listRecentDriveFiles() {
			return [
				{
					id: "DF1/F1",
					itemType: "file",
					name: "notes.md",
					mimeType: "text/markdown",
					size: 120,
					updatedDateIso: "2026-12-14T10:00:00.000Z",
				},
			]
		},
		async getDailyBriefing() {
			return {
				dateIso: "2026-12-14",
				todayEvents: [],
				unreadEmails: [],
				totalUnreadCount: 0,
			}
		},
	}
}

o.spec("DesktopMcpServer", function () {
	o("rejects requests without Bearer token or with invalid Bearer token with 401", async function () {
		const conf = createInMemoryConfig()
		const authStore = new McpAuthStore(conf, createMockSafeStorage(true))
		const logBuffer = new McpInvocationLogBuffer()
		const server = new DesktopMcpServer(conf, authStore, logBuffer, () => null, { preferredPort: 0 })

		await server.start()
		try {
			const status = await server.getStatus()
			o(status.running).equals(true)
			const port = status.port!
			o(status.url).equals(`http://127.0.0.1:${port}/mcp`)

			const missingAuth = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
			})
			o(missingAuth.statusCode).equals(401)
			o(missingAuth.headers["www-authenticate"]).equals("Bearer")

			const wrongAuth = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: "Bearer definitely-wrong-token",
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
			})
			o(wrongAuth.statusCode).equals(401)
		} finally {
			await server.stop()
		}
	})

	o("rejects invalid Host headers and disallowed Origin headers with 403", async function () {
		const conf = createInMemoryConfig()
		const authStore = new McpAuthStore(conf, createMockSafeStorage(true))
		const server = new DesktopMcpServer(conf, authStore, new McpInvocationLogBuffer(), () => null, { preferredPort: 0 })

		await server.start()
		try {
			const port = (await server.getStatus()).port!
			const token = await server.getToken()

			const badHost = await sendHttpRequest({
				port,
				headers: {
					Host: `evil.attacker.example:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			})
			o(badHost.statusCode).equals(403)

			const badOrigin = await sendHttpRequest({
				port,
				headers: {
					Host: `localhost:${port}`,
					Origin: "https://evil.attacker.example",
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			})
			o(badOrigin.statusCode).equals(403)
		} finally {
			await server.stop()
		}
	})

	o("returns locked-session MCP tool error when no unlocked bridge is available", async function () {
		const conf = createInMemoryConfig()
		const authStore = new McpAuthStore(conf, createMockSafeStorage(true))
		const logBuffer = new McpInvocationLogBuffer()
		const server = new DesktopMcpServer(conf, authStore, logBuffer, () => null, { preferredPort: 0 })

		await server.start()
		try {
			const port = (await server.getStatus()).port!
			const token = await server.getToken()

			const callRes = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 2,
					method: "tools/call",
					params: {
						name: "search_emails",
						arguments: { query: "invoice" },
					},
				}),
			})

			o(callRes.statusCode).equals(200)
			const rpc = parseJsonRpcResponse(callRes)
			o(rpc.result.isError).equals(true)
			o(rpc.result.content[0].text).equals(LOCKED_SESSION_ERROR_MESSAGE)

			const logs = await server.getInvocationLogs()
			o(logs.length).equals(1)
			o(logs[0].toolName).equals("search_emails")
			o(logs[0].status).equals("error")
		} finally {
			await server.stop()
		}
	})

	o("lists all 26 safe typed tools, 3 resources, and 3 prompts, executes unlocked IPC calls, and never logs decrypted payloads", async function () {
		const conf = createInMemoryConfig()
		const authStore = new McpAuthStore(conf, createMockSafeStorage(true))
		const logBuffer = new McpInvocationLogBuffer()
		const secretSubject = "TOP_SECRET_DECRYPTED_SUBJECT_MUST_NOT_BE_LOGGED"
		const bridge = createMockBridge(secretSubject)

		const server = new DesktopMcpServer(conf, authStore, logBuffer, () => bridge, { preferredPort: 0 })
		await server.start()
		try {
			const port = (await server.getStatus()).port!
			const token = await server.getToken()

			const listRes = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/list", params: {} }),
			})
			o(listRes.statusCode).equals(200)
			const listRpc = parseJsonRpcResponse(listRes)
			const tools = listRpc.result.tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }>
			const toolNames = tools.map((t) => t.name)
			o(toolNames.length).equals(26)
			o(toolNames.sort()).deepEquals([
				"apply_mail_label",
				"check_availability",
				"create_calendar_event",
				"create_contact",
				"create_draft_email",
				"create_draft_reply",
				"create_drive_folder",
				"create_drive_text_file",
				"get_contact_details",
				"get_email_thread",
				"list_calendar_events",
				"list_calendars",
				"list_drive_folder",
				"list_labels",
				"list_mail_folders",
				"list_recent_emails",
				"read_drive_document_text",
				"read_drive_file",
				"read_email_attachment_text",
				"search_calendar_events",
				"search_contacts",
				"search_drive_files",
				"search_emails",
				"update_calendar_event",
				"update_draft_email",
				"update_drive_text_file",
			])
			for (const forbidden of ["send_email", "delete_email", "delete_drive_file", "delete_calendar_event"]) {
				o(toolNames.includes(forbidden)).equals(false)
			}

			for (const writeTool of [
				"create_draft_reply",
				"create_draft_email",
				"update_draft_email",
				"apply_mail_label",
				"create_calendar_event",
				"update_calendar_event",
				"create_contact",
				"create_drive_text_file",
				"update_drive_text_file",
				"create_drive_folder",
			]) {
				const def = tools.find((t) => t.name === writeTool)
				o(def?.annotations?.readOnlyHint).equals(false)
				o(def?.annotations?.destructiveHint).equals(false)
			}

			const searchTool = tools.find((t) => t.name === "search_emails")
			o(searchTool?.annotations?.readOnlyHint).equals(true)

			const searchRes = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 11,
					method: "tools/call",
					params: { name: "search_emails", arguments: { query: "budget", folderName: "inbox", limit: 5 } },
				}),
			})
			o(searchRes.statusCode).equals(200)
			const searchRpc = parseJsonRpcResponse(searchRes)
			o(searchRpc.result.isError).equals(undefined)
			o(searchRpc.result.content[0].text.includes(secretSubject)).equals(true)
			o(searchRpc.result.structuredContent.count).equals(1)

			// Verify MCP Resources
			const resourcesRes = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 12, method: "resources/list", params: {} }),
			})
			o(resourcesRes.statusCode).equals(200)
			const resourcesRpc = parseJsonRpcResponse(resourcesRes)
			const resourceUris = (resourcesRpc.result.resources as Array<{ uri: string }>).map((r) => r.uri).sort()
			o(resourceUris).deepEquals(["tuta://briefing/today", "tuta://drive/recent", "tuta://mail/drafts"])

			const readBriefingRes = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 13, method: "resources/read", params: { uri: "tuta://briefing/today" } }),
			})
			o(readBriefingRes.statusCode).equals(200)
			const readBriefingRpc = parseJsonRpcResponse(readBriefingRes)
			o(readBriefingRpc.result.contents[0].uri).equals("tuta://briefing/today")
			o(JSON.parse(readBriefingRpc.result.contents[0].text).dateIso).equals("2026-12-14")

			// Verify MCP Prompts
			const promptsRes = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 14, method: "prompts/list", params: {} }),
			})
			o(promptsRes.statusCode).equals(200)
			const promptsRpc = parseJsonRpcResponse(promptsRes)
			const promptNames = (promptsRpc.result.prompts as Array<{ name: string }>).map((p) => p.name).sort()
			o(promptNames).deepEquals(["daily_briefing", "prep_for_meeting", "triage_inbox"])

			const getPromptRes = await sendHttpRequest({
				port,
				headers: {
					Host: `127.0.0.1:${port}`,
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 15,
					method: "prompts/get",
					params: { name: "prep_for_meeting", arguments: { eventQuery: "Architecture Review" } },
				}),
			})
			o(getPromptRes.statusCode).equals(200)
			const getPromptRpc = parseJsonRpcResponse(getPromptRes)
			o(getPromptRpc.result.messages[0].content.text.includes("Architecture Review")).equals(true)

			const logs = await server.getInvocationLogs()
			o(logs.length).equals(2)
			o(logs.some((l) => l.toolName === "search_emails" && l.status === "success")).equals(true)
			o(logs.some((l) => l.toolName === "resource:briefing_today" && l.status === "success")).equals(true)
			o(JSON.stringify(logs).includes(secretSubject)).equals(false)
		} finally {
			await server.stop()
		}
	})

	o("handles Streamable HTTP lifecycle, handshake, HTTP status codes, and JSON-RPC 2.0 error codes", async function () {
		const conf = createInMemoryConfig()
		const authStore = new McpAuthStore(conf, createMockSafeStorage(true))
		const logBuffer = new McpInvocationLogBuffer()
		const bridge = createMockBridge("Subject")
		const server = new DesktopMcpServer(conf, authStore, logBuffer, () => bridge, { preferredPort: 0, serverVersion: "2.3.4" })

		await server.start()
		try {
			const port = (await server.getStatus()).port!
			const token = await server.getToken()
			const authHeaders = {
				Host: `127.0.0.1:${port}`,
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			}

			// 404 for unknown path
			const notFound = await sendHttpRequest({ port, path: "/other", headers: authHeaders, body: "{}" })
			o(notFound.statusCode).equals(404)

			// 405 Method Not Allowed for GET /mcp
			const getRes = await sendHttpRequest({ port, method: "GET", headers: authHeaders })
			o(getRes.statusCode).equals(405)
			o(getRes.headers.allow).equals("POST, DELETE")

			// 204 No Content for DELETE /mcp
			const delRes = await sendHttpRequest({ port, method: "DELETE", headers: authHeaders })
			o(delRes.statusCode).equals(204)

			// 413 Payload Too Large (> 1 MB)
			const oversized = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: "x".repeat(MAX_REQUEST_BODY_BYTES + 128),
			})
			o(oversized.statusCode).equals(413)

			// Handshake: initialize -> notifications/initialized -> ping
			const initRes = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
			})
			o(initRes.statusCode).equals(200)
			o(String(initRes.headers["content-type"])).equals("application/json")
			const initRpc = parseJsonRpcResponse(initRes)
			o(initRpc.result.protocolVersion).equals("2025-06-18")
			o(initRpc.result.serverInfo).deepEquals({ name: "tuta-desktop", version: "2.3.4" })
			o(initRpc.result.capabilities).deepEquals({ tools: {}, resources: {}, prompts: {} })

			const notifRes = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
			})
			o(notifRes.statusCode).equals(202)
			o(notifRes.body).equals("")

			const pingRes = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
			})
			o(pingRes.statusCode).equals(200)
			o(parseJsonRpcResponse(pingRes).result).deepEquals({})

			// JSON-RPC error codes: -32700, -32600, -32601, -32602
			const parseErr = await sendHttpRequest({ port, headers: authHeaders, body: "{not-json" })
			o(parseJsonRpcResponse(parseErr).error.code).equals(-32700)

			const badEnv = await sendHttpRequest({ port, headers: authHeaders, body: JSON.stringify({ jsonrpc: "1.0", id: 3, method: "ping" }) })
			o(parseJsonRpcResponse(badEnv).error.code).equals(-32600)

			const unknownMethod = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "unknown/method" }),
			})
			o(parseJsonRpcResponse(unknownMethod).error.code).equals(-32601)

			const badToolArgs = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "search_emails", arguments: { query: 123 } } }),
			})
			o(parseJsonRpcResponse(badToolArgs).error.code).equals(-32602)

			const badResourceUri = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "resources/read", params: { uri: "tuta://unknown/resource" } }),
			})
			o(parseJsonRpcResponse(badResourceUri).error.code).equals(-32602)

			const missingPromptArg = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "prompts/get", params: { name: "prep_for_meeting", arguments: {} } }),
			})
			o(parseJsonRpcResponse(missingPromptArg).error.code).equals(-32602)

			// Batch JSON-RPC request array
			const batchRes = await sendHttpRequest({
				port,
				headers: authHeaders,
				body: JSON.stringify([
					{ jsonrpc: "2.0", method: "notifications/initialized" },
					{ jsonrpc: "2.0", id: 8, method: "ping" },
				]),
			})
			o(batchRes.statusCode).equals(200)
			const batchRpc = JSON.parse(batchRes.body) as Array<{ jsonrpc: string; id: number; result: unknown }>
			o(batchRpc.length).equals(1)
			o(batchRpc[0]).deepEquals({ jsonrpc: "2.0", id: 8, result: {} })
		} finally {
			await server.stop()
		}
	})

	o("falls back to ephemeral loopback port when preferred port is occupied", async function () {
		const blocker = http.createServer((_req, res) => res.end("busy"))
		await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", () => resolve()))
		const occupiedPort = (blocker.address() as AddressInfo).port

		const conf = createInMemoryConfig()
		const authStore = new McpAuthStore(conf, createMockSafeStorage(false))
		const server = new DesktopMcpServer(conf, authStore, new McpInvocationLogBuffer(), () => null, { preferredPort: occupiedPort })

		try {
			await server.start()
			const status = await server.getStatus()
			o(status.running).equals(true)
			o(status.port !== occupiedPort).equals(true)
			o((status.port ?? 0) > 0).equals(true)
		} finally {
			await server.stop()
			await new Promise<void>((resolve) => blocker.close(() => resolve()))
		}
	})

	o("encrypts token via safeStorage and invalidates old token on regenerate", async function () {
		const conf = createInMemoryConfig()
		const authStore = new McpAuthStore(conf, createMockSafeStorage(true))
		const token1 = await authStore.getOrCreateToken()
		o(token1.length).equals(64)
		o(String(conf.data[DesktopConfigKey.mcpServerToken]).startsWith("safe:")).equals(true)

		o(await authStore.verifyBearerHeader(`Bearer ${token1}`)).equals(true)

		const token2 = await authStore.regenerateToken()
		o(token2.length).equals(64)
		o(token2 !== token1).equals(true)
		o(await authStore.verifyBearerHeader(`Bearer ${token1}`)).equals(false)
		o(await authStore.verifyBearerHeader(`Bearer ${token2}`)).equals(true)
	})
})
