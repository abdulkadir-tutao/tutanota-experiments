import m from "mithril"
import { CalendarEvent, Mail, MailSetEntryTypeRef, MailSetTypeRef, MailTypeRef } from "@tutao/entities/tutanota"
import { DriveFile, DriveFileTypeRef, DriveGroupRootTypeRef } from "@tutao/entities/drive"
import { CUSTOM_MAX_ID, GENERATED_MAX_ID, idToElementId, isSameId } from "@tutao/meta"
import { first, isEmpty, ofClass, promiseMap } from "@tutao/utils"
import { NotFoundError } from "@tutao/rest-client/error"
import { MailSetKind, MailState } from "../../../../../entities/tutanota/Utils"
import { Dialog } from "../../../../../ui/base/Dialog.js"
import { ButtonType } from "../../../../../ui/base/Button.js"
import { SecondaryButton } from "../../../../../ui/base/buttons/VariantButtons.js"
import { MessageBanner } from "../../../../../ui/base/MessageBanner.js"
import { Icon, progressIcon } from "../../../../../ui/base/Icon.js"
import { Icons } from "../../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../../ui/theme.js"
import { px } from "../../../../../ui/size.js"
import { copyToClipboard } from "../../../../../ui/utils/ClipboardUtils.js"
import { lang } from "../../../../../ui/utils/LanguageViewModel.js"
import { getMailBodyText } from "../../../../common/api/common/CommonMailUtils.js"
import { locator } from "../../../../common/api/main/CommonLocator.js"
import { loadMultipleFromLists } from "../../../../../platform-kit/network/EntityClient"
import { createAiComposeProvider } from "../../../../common/ai/AiComposeProviderImpl.js"
import { htmlToCleanPlainText } from "../../../../common/ai/AiContextSanitizer.js"
import { buildMeetingPrepPrompt, capAiDocumentText, collectAiResponse } from "../../../../common/ai/AiCrossAppUtils.js"

const MAX_RELEVANT_EMAILS = 5
const MAX_RELEVANT_DRIVE_FILES = 5

/**
 * Generates an opt-in Meeting Prep Brief by searching local Tuta emails and Drive files
 * matching the calendar event's title/attendees (capped strictly to top relevant items).
 */
export async function showMeetingPrepDialog(event: CalendarEvent): Promise<void> {
	let loading = true
	let generating = false
	let briefText = ""
	let errorText: string | null = null
	let copiedFeedback = false
	let matchedEmailCount = 0
	let matchedFileCount = 0
	let controller: AbortController | null = null
	let dialog: Dialog

	const extractKeywords = (): string[] => {
		const stopWords = new Set(["with", "meeting", "call", "sync", "review", "update", "the", "and", "for", "from"])
		const titleWords = event.summary
			.toLowerCase()
			.split(/[^a-z0-9äöüß]+/i)
			.filter((w) => w.length >= 3 && !stopWords.has(w))
		const attendeeWords = event.attendees
			.flatMap((a) => [a.address.address.toLowerCase(), ...a.address.name.toLowerCase().split(/\s+/)])
			.filter((w) => w.length >= 3 && !stopWords.has(w))
		return Array.from(new Set([...titleWords, ...attendeeWords])).slice(0, 8)
	}

	const findMatchingEmails = async (keywords: readonly string[]): Promise<string[]> => {
		if (keywords.length === 0) return []
		try {
			const mailbox = await locator.mailboxModel.getUserMailboxDetails()
			const mailSetsList = mailbox.mailbox.mailSets?.mailSets
			if (mailSetsList == null) return []
			const mailSets = await locator.entityClient.loadAll(MailSetTypeRef, mailSetsList)
			const inbox = mailSets.find((s) => s.folderType === MailSetKind.INBOX)
			if (inbox == null) return []

			const entries = await locator.entityClient.loadRange(MailSetEntryTypeRef, inbox.entries, CUSTOM_MAX_ID, 60, true)
			if (isEmpty(entries)) return []
			const mails = await loadMultipleFromLists(
				MailTypeRef,
				locator.entityClient,
				entries.map((e) => e.mail),
			).catch(ofClass(NotFoundError, () => [] as Mail[]))

			const matched = mails
				.filter((mail) => {
					const hay = `${mail.subject} ${mail.sender.name} ${mail.sender.address}`.toLowerCase()
					return keywords.some((kw) => hay.includes(kw))
				})
				.sort((a, b) => b.receivedDate.getTime() - a.receivedDate.getTime())
				.slice(0, MAX_RELEVANT_EMAILS)

			return promiseMap(
				matched,
				async (mail) => {
					const details =
						mail.state === MailState.DRAFT
							? await locator.mailFacade.loadMailDetailsDraft(mail)
							: await locator.mailFacade.loadMailDetailsBlob(mail)
					const body = htmlToCleanPlainText(getMailBodyText(details.body), 600)
					return `[Email] ${mail.receivedDate.toISOString().slice(0, 10)} | From: ${mail.sender.address} | Subject: ${mail.subject}\n${body}`
				},
				{ concurrency: 3 },
			)
		} catch {
			return []
		}
	}

	const findMatchingDriveFiles = async (keywords: readonly string[]): Promise<string[]> => {
		if (keywords.length === 0) return []
		try {
			const fileGroup = first(locator.logins.getUserController().getFileGroupMemberships())
			if (fileGroup == null) return []
			const groupRoot = await locator.entityClient.load(DriveGroupRootTypeRef, idToElementId(fileGroup.group)).catch(ofClass(NotFoundError, () => null))
			if (groupRoot == null) return []

			const matched: DriveFile[] = []
			for (const fileBag of groupRoot.fileBags) {
				const chunk = await locator.entityClient.loadRange(DriveFileTypeRef, fileBag.files, GENERATED_MAX_ID, 100, true)
				if (isEmpty(chunk)) continue
				for (const file of chunk) {
					if (groupRoot.trash != null && isSameId(file.folder, groupRoot.trash)) continue
					const lowerName = file.name.toLowerCase()
					if (keywords.some((kw) => lowerName.includes(kw))) {
						matched.push(file)
					}
				}
			}

			return matched
				.sort((a, b) => b.updatedDate.getTime() - a.updatedDate.getTime())
				.slice(0, MAX_RELEVANT_DRIVE_FILES)
				.map((f) => `[Drive File] ${f.name} (${f.mimeType || "file"}, modified ${f.updatedDate.toISOString().slice(0, 10)})`)
		} catch {
			return []
		}
	}

	const runPrep = async () => {
		controller?.abort()
		controller = new AbortController()
		loading = true
		generating = false
		errorText = null
		briefText = ""
		m.redraw()

		try {
			const keywords = extractKeywords()
			const [emailSnippets, fileSnippets] = await Promise.all([findMatchingEmails(keywords), findMatchingDriveFiles(keywords)])
			if (controller.signal.aborted) return

			matchedEmailCount = emailSnippets.length
			matchedFileCount = fileSnippets.length
			loading = false
			generating = true
			m.redraw()

			const attendeeList = event.attendees.map((a) => (a.address.name ? `${a.address.name} <${a.address.address}>` : a.address.address))
			const contextPieces = [
				event.location ? `Location: ${event.location}` : "",
				event.description ? `Event Description:\n${capAiDocumentText(event.description, 1500)}` : "",
				...emailSnippets,
				...fileSnippets,
			].filter(Boolean)

			const prompt = buildMeetingPrepPrompt(event.summary || "Meeting", event.startTime.toISOString(), attendeeList, matchedEmailCount, matchedFileCount)
			const provider = createAiComposeProvider()
			briefText = await collectAiResponse(
				provider,
				prompt,
				{
					mode: "compose",
					subject: event.summary,
					quotedText: capAiDocumentText(contextPieces.join("\n\n---\n\n")),
				},
				controller.signal,
				(acc) => {
					briefText = acc
					m.redraw()
				},
			)
		} catch (e) {
			if (!(controller.signal.aborted || (e instanceof Error && e.name === "AbortError"))) {
				errorText = e instanceof Error ? e.message : String(e)
			}
		} finally {
			loading = false
			generating = false
			controller = null
			m.redraw()
		}
	}

	dialog = Dialog.largeDialog(
		{
			left: [
				{
					label: "close_alt",
					click: () => {
						controller?.abort()
						dialog.close()
					},
					type: ButtonType.Secondary,
				},
			],
			middle: lang.makeTranslation("aiMeetingPrep_title", `Prepare Brief: ${event.summary || "Event"}`),
			right: [],
		},
		{
			view: () =>
				m(".flex.flex-column.gap-12.pt-16.pb-16", [
					m(".flex.items-center.justify-between.gap-8", [
						m(".flex.items-center.gap-8", [m(Icon, { icon: Icons.Sparkle, style: { fill: theme.primary } }), m("span.b", "Meeting Prep Brief")]),
						generating
							? m(SecondaryButton, {
									label: lang.makeTranslation("aiPrepStop_action", "Cancel"),
									size: "sm",
									width: "flex",
									onclick: () => controller?.abort(),
								})
							: m(
									"span.smaller",
									{ style: { color: theme.on_surface_variant } },
									`Context: ${matchedEmailCount} emails • ${matchedFileCount} Drive files`,
								),
					]),
					loading
						? m(".flex.items-center.gap-8", [progressIcon(), m(".small", "Gathering relevant local emails and Drive files...")])
						: generating && !briefText
							? m(".flex.items-center.gap-8", [progressIcon(), m(".small", "Synthesizing meeting brief...")])
							: null,
					errorText
						? m(MessageBanner, {
								type: "error",
								translation: lang.makeTranslation("aiPrepErr_msg", errorText),
							})
						: null,
					briefText
						? m(
								".p-12.border-radius-8.scroll.selectable",
								{
									style: {
										backgroundColor: theme.surface_container,
										border: `1px solid ${theme.outline_variant}`,
										color: theme.on_surface,
										whiteSpace: "pre-wrap",
										maxHeight: "340px",
										fontSize: px(13),
									},
								},
								briefText,
							)
						: null,
					briefText && !generating
						? m(".flex.justify-end.items-center.gap-8", [
								copiedFeedback ? m("span.small", { style: { color: theme.primary } }, "Copied to clipboard") : null,
								m(SecondaryButton, {
									label: lang.makeTranslation("aiPrepCopy_action", "Copy"),
									size: "sm",
									width: "flex",
									onclick: () => {
										void copyToClipboard(briefText).then(() => {
											copiedFeedback = true
											m.redraw()
										})
									},
								}),
							])
						: null,
				]),
		},
	)
		.setCloseHandler(() => {
			controller?.abort()
			dialog.close()
		})
		.show()

	void runPrep()
}
