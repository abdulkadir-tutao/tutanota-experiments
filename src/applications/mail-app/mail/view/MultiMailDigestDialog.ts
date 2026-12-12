import m from "mithril"
import { Mail } from "@tutao/entities/tutanota"
import { promiseMap } from "@tutao/utils"
import { MailState } from "../../../../entities/tutanota/Utils"
import { Dialog } from "../../../../ui/base/Dialog.js"
import { ButtonType } from "../../../../ui/base/Button.js"
import { SecondaryButton } from "../../../../ui/base/buttons/VariantButtons.js"
import { MessageBanner } from "../../../../ui/base/MessageBanner.js"
import { BannerType, InfoBanner } from "../../../../ui/base/InfoBanner.js"
import { Icon, progressIcon } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../ui/theme.js"
import { px } from "../../../../ui/size.js"
import { copyToClipboard } from "../../../../ui/utils/ClipboardUtils.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { getMailBodyText } from "../../../common/api/common/CommonMailUtils.js"
import { locator } from "../../../common/api/main/CommonLocator.js"
import { createAiComposeProvider } from "../../../common/ai/AiComposeProviderImpl.js"
import { htmlToCleanPlainText } from "../../../common/ai/AiContextSanitizer.js"
import {
	AI_MULTI_MAIL_DIGEST_LIMIT,
	buildMultiMailDigestPrompt,
	capDigestEmails,
	collectAiResponse,
	DigestMailInput,
} from "../../../common/ai/AiCrossAppUtils.js"

/**
 * Generates an opt-in digest and action-items list for up to 15 selected emails.
 */
export async function showMultiMailDigestDialog(selectedMails: readonly Mail[]): Promise<void> {
	const { items: cappedMails, capped } = capDigestEmails(selectedMails)
	let loading = true
	let generating = false
	let digestText = ""
	let errorText: string | null = null
	let copiedFeedback = false
	let controller: AbortController | null = null
	let dialog: Dialog

	const runDigest = async () => {
		controller?.abort()
		controller = new AbortController()
		loading = true
		generating = false
		errorText = null
		digestText = ""
		m.redraw()

		try {
			const digestInputs: DigestMailInput[] = await promiseMap(
				cappedMails,
				async (mail) => {
					const details =
						mail.state === MailState.DRAFT
							? await locator.mailFacade.loadMailDetailsDraft(mail)
							: await locator.mailFacade.loadMailDetailsBlob(mail)
					const bodyHtml = getMailBodyText(details.body)
					const snippet = htmlToCleanPlainText(bodyHtml, 800)
					const sender = mail.sender.name ? `${mail.sender.name} <${mail.sender.address}>` : mail.sender.address
					return {
						subject: mail.subject || "(no subject)",
						sender,
						dateIso: mail.receivedDate.toISOString().slice(0, 10),
						snippet,
					}
				},
				{ concurrency: 3 },
			)

			if (controller.signal.aborted) {
				return
			}

			loading = false
			generating = true
			m.redraw()

			const { prompt, contextText } = buildMultiMailDigestPrompt(digestInputs)
			const provider = createAiComposeProvider()
			digestText = await collectAiResponse(
				provider,
				prompt,
				{
					mode: "compose",
					subject: `Digest of ${digestInputs.length} emails`,
					quotedText: contextText,
				},
				controller.signal,
				(acc) => {
					digestText = acc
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
			middle: lang.makeTranslation("aiDigestDialog_title", `Summarize ${cappedMails.length} Emails`),
			right: [],
		},
		{
			view: () =>
				m(".flex.flex-column.gap-12.pt-16.pb-16", [
					m(".flex.items-center.justify-between.gap-8", [
						m(".flex.items-center.gap-8", [m(Icon, { icon: Icons.Sparkle, style: { fill: theme.primary } }), m("span.b", "Multi-Email Digest")]),
						generating
							? m(SecondaryButton, {
									label: lang.makeTranslation("aiDigestStop_action", "Cancel"),
									size: "sm",
									width: "flex",
									onclick: () => controller?.abort(),
								})
							: null,
					]),
					capped
						? m(InfoBanner, {
								message: () =>
									`Showing the first ${AI_MULTI_MAIL_DIGEST_LIMIT} of ${selectedMails.length} selected emails to stay within local context limits.`,
								icon: Icons.InfoFilled,
								type: BannerType.SettingsInfo,
								buttons: [],
							})
						: null,
					loading
						? m(".flex.items-center.gap-8", [progressIcon(), m(".small", "Preparing selected email bodies locally...")])
						: generating && !digestText
							? m(".flex.items-center.gap-8", [progressIcon(), m(".small", "Generating grouped digest...")])
							: null,
					errorText
						? m(MessageBanner, {
								type: "error",
								translation: lang.makeTranslation("aiDigestErr_msg", errorText),
							})
						: null,
					digestText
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
								digestText,
							)
						: null,
					digestText && !generating
						? m(".flex.justify-end.items-center.gap-8", [
								copiedFeedback ? m("span.small", { style: { color: theme.primary } }, "Copied to clipboard") : null,
								m(SecondaryButton, {
									label: lang.makeTranslation("aiDigestCopy_action", "Copy"),
									size: "sm",
									width: "flex",
									onclick: () => {
										void copyToClipboard(digestText).then(() => {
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

	void runDigest()
}
