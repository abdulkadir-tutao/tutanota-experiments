import o from "@tutao/otest"
import {
	AI_MULTI_MAIL_DIGEST_LIMIT,
	buildMultiMailDigestPrompt,
	parseAiCalendarEventJson,
	parseAiContactResponse,
	parseAiInboxRuleResponse,
	parseAiPreSendCheckResponse,
	parseAiSearchFilterResponse,
} from "../../../src/applications/common/ai/AiCrossAppUtils.js"

o.spec("AiCrossAppUtils", function () {
	o("parses clean JSON calendar event payloads", function () {
		const parsed = parseAiCalendarEventJson(
			JSON.stringify({
				summary: "Lunch with Alex",
				startIso: "2026-12-22T11:30:00.000Z",
				endIso: "2026-12-22T12:30:00.000Z",
				location: "Marienplatz",
				description: "Year-end catch-up",
				isAllDay: false,
			}),
		)
		o(parsed).deepEquals({
			summary: "Lunch with Alex",
			startIso: "2026-12-22T11:30:00.000Z",
			endIso: "2026-12-22T12:30:00.000Z",
			location: "Marienplatz",
			description: "Year-end catch-up",
			isAllDay: false,
		})
	})

	o("extracts markdown-fenced and prose-wrapped JSON and applies 1h fallback when endIso is missing", function () {
		const fenced = ["Here is the event:", "```json", '{"summary": "Project Sync", "startIso": "2026-12-23T14:00:00.000Z"}', "```"].join("\n")

		const parsed = parseAiCalendarEventJson(fenced)
		o(parsed).deepEquals({
			summary: "Project Sync",
			startIso: "2026-12-23T14:00:00.000Z",
			endIso: "2026-12-23T15:00:00.000Z",
			location: "",
			description: "",
			isAllDay: false,
		})
	})

	o("returns null when summary or startIso is missing or invalid", function () {
		o(parseAiCalendarEventJson("")).equals(null)
		o(parseAiCalendarEventJson('{"summary": ""}')).equals(null)
		o(parseAiCalendarEventJson('{"summary": "Invalid date", "startIso": "not-a-date"}')).equals(null)
		o(parseAiCalendarEventJson("No event found in message.")).equals(null)
	})

	o("parses NL search filter JSON with graceful fallback", function () {
		const parsed = parseAiSearchFilterResponse(
			'```json\n{"query": "Hetzner invoice", "startDateIso": "2026-07-01", "endDateIso": "2026-09-30", "folderName": "Archive", "hasAttachment": true}\n```',
			"fallback query",
		)
		o(parsed).deepEquals({
			query: "Hetzner invoice",
			startDateIso: "2026-07-01",
			endDateIso: "2026-09-30",
			folderName: "Archive",
			hasAttachment: true,
		})

		const fallback = parseAiSearchFilterResponse("not json at all", "raw user query")
		o(fallback).deepEquals({
			query: "raw user query",
			startDateIso: null,
			endDateIso: null,
			folderName: null,
			hasAttachment: null,
		})
	})

	o("parses Inbox Rule JSON and returns null for empty rules", function () {
		const parsed = parseAiInboxRuleResponse(
			JSON.stringify({
				name: "GitHub Notifications",
				conditionType: "from",
				conditionValue: "notifications@github.com",
				actionType: "move",
				targetName: "Dev/GitHub",
			}),
		)
		o(parsed).deepEquals({
			name: "GitHub Notifications",
			conditionType: "from",
			conditionValue: "notifications@github.com",
			actionType: "move",
			targetName: "Dev/GitHub",
		})
		o(parseAiInboxRuleResponse('{"conditionType": "from", "conditionValue": ""}')).equals(null)
	})

	o("parses contact extraction response and applies sender fallbacks", function () {
		const parsed = parseAiContactResponse('{"company": "Acme Corp", "role": "CTO", "phoneNumber": "+49 123 456"}', "Jane Doe", "jane@acme.example")
		o(parsed).deepEquals({
			firstName: "Jane",
			lastName: "Doe",
			company: "Acme Corp",
			role: "CTO",
			mailAddress: "jane@acme.example",
			phoneNumber: "+49 123 456",
			address: "",
			comment: "",
		})
	})

	o("parses pre-send sanity check issues and enforces 15-email multi-mail digest cap", function () {
		const check = parseAiPreSendCheckResponse(
			JSON.stringify({
				issues: [{ severity: "warning", title: "Missing Attachment", detail: "You wrote 'see attached' but no file is attached." }],
			}),
		)
		o(check.issues.length).equals(1)
		o(check.issues[0].severity).equals("warning")
		o(parseAiPreSendCheckResponse("invalid").issues).deepEquals([])

		const twentyMails = Array.from({ length: 20 }, (_, i) => ({
			subject: `Mail ${i + 1}`,
			sender: `user${i + 1}@example.com`,
			dateIso: "2026-12-14",
			snippet: "Hello",
		}))
		const digest = buildMultiMailDigestPrompt(twentyMails)
		o(digest.capped).equals(true)
		o(digest.contextText.includes(`[#${AI_MULTI_MAIL_DIGEST_LIMIT}]`)).equals(true)
		o(digest.contextText.includes("[#16]")).equals(false)
	})
})
