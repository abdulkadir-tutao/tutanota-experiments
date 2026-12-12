import m from "mithril"
import { File } from "@tutao/entities/tutanota"
import { ArchiveDataType } from "../../../../entities/sys/Utils"
import { createReferencingInstance } from "../../../../entities/storage/BlobUtils"
import { Dialog } from "../../../../ui/base/Dialog.js"
import { ButtonType } from "../../../../ui/base/Button.js"
import { PrimaryButton, SecondaryButton } from "../../../../ui/base/buttons/VariantButtons.js"
import { MessageBanner } from "../../../../ui/base/MessageBanner.js"
import { Icon, progressIcon } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../ui/theme.js"
import { px } from "../../../../ui/size.js"
import { copyToClipboard } from "../../../../ui/utils/ClipboardUtils.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { locator } from "../../../common/api/main/CommonLocator.js"
import { createAiComposeProvider } from "../../../common/ai/AiComposeProviderImpl.js"
import { buildDriveDocumentPrompt, capAiDocumentText, collectAiResponse } from "../../../common/ai/AiCrossAppUtils.js"
import { extractDocumentText } from "../../../common/ai/DocumentTextExtractor.js"

/**
 * Decrypts a supported email attachment locally, extracts readable text via DocumentTextExtractor,
 * and opens an opt-in AI Summary & Q&A dialog with copy and cancel support.
 */
export async function showAttachmentAiDialog(attachment: File): Promise<void> {
	let loadingFile = true
	let extractedText = ""
	let extractedFormat = ""
	let wasTruncated = false
	let questionInput = ""
	let answerText = ""
	let errorText: string | null = null
	let copiedFeedback = false
	let isGenerating = false
	let controller: AbortController | null = null
	let dialog: Dialog

	const loadContent = async () => {
		try {
			const transferId = await locator.blobFacade.generateTransferId()
			const bytes = await locator.blobFacade.downloadAndDecrypt(ArchiveDataType.Attachments, createReferencingInstance(attachment), transferId)
			const result = await extractDocumentText(bytes, attachment.name, attachment.mimeType)
			if (!result.ok) {
				errorText = result.error
			} else {
				extractedText = capAiDocumentText(result.text)
				extractedFormat = result.format.toUpperCase()
				wasTruncated = result.truncated
			}
		} catch (e) {
			errorText = e instanceof Error ? e.message : String(e)
		} finally {
			loadingFile = false
			m.redraw()
		}
	}

	const runAi = async (question: string | null) => {
		if (loadingFile || isGenerating || !extractedText) {
			return
		}
		controller?.abort()
		controller = new AbortController()
		isGenerating = true
		errorText = null
		copiedFeedback = false
		answerText = ""
		m.redraw()

		try {
			const provider = createAiComposeProvider()
			answerText = await collectAiResponse(
				provider,
				buildDriveDocumentPrompt(attachment.name, question),
				{
					mode: "compose",
					subject: attachment.name,
					quotedText: extractedText,
				},
				controller.signal,
				(acc) => {
					answerText = acc
					m.redraw()
				},
			)
		} catch (e) {
			if (!(controller.signal.aborted || (e instanceof Error && e.name === "AbortError"))) {
				errorText = e instanceof Error ? e.message : String(e)
			}
		} finally {
			isGenerating = false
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
			middle: lang.makeTranslation("aiAttachmentDialog_title", attachment.name),
			right: [],
		},
		{
			view: () =>
				m(".flex.flex-column.gap-12.pt-16.pb-16", [
					m(".flex.items-center.justify-between.gap-8", [
						m(".flex.items-center.gap-8", [
							m(Icon, { icon: Icons.Sparkle, style: { fill: theme.primary } }),
							m("span.b", "Attachment AI Summary & Q&A"),
						]),
						extractedFormat
							? m(
									"span.smaller.plr-8.border-radius-8",
									{
										style: {
											backgroundColor: theme.surface_container_high,
											color: theme.on_surface_variant,
											paddingTop: "2px",
											paddingBottom: "2px",
										},
									},
									wasTruncated ? `${extractedFormat} • Truncated` : extractedFormat,
								)
							: null,
					]),
					loadingFile
						? m(".flex.items-center.gap-8", [progressIcon(), m(".small", "Decrypting & extracting text locally...")])
						: !errorText
							? [
									m(".flex.row.wrap.gap-8", [
										m(PrimaryButton, {
											label: lang.makeTranslation("aiAttSummarize_action", "Summarize Attachment"),
											size: "sm",
											width: "flex",
											disabled: isGenerating,
											onclick: () => void runAi(null),
										}),
										isGenerating
											? m(SecondaryButton, {
													label: lang.makeTranslation("aiAttStop_action", "Cancel"),
													size: "sm",
													width: "flex",
													onclick: () => {
														controller?.abort()
													},
												})
											: null,
									]),
									m(".flex.row.gap-8.items-center", [
										m("input.border-radius-8.plr-12.pt-8.pb-8.flex-grow", {
											type: "text",
											value: questionInput,
											placeholder: "Ask a question about this attachment...",
											disabled: isGenerating,
											oninput: (e: InputEvent) => {
												questionInput = (e.target as HTMLInputElement).value
											},
											onkeydown: (e: KeyboardEvent) => {
												if (e.key === "Enter" && !e.shiftKey) {
													e.preventDefault()
													void runAi(questionInput)
												}
											},
											style: {
												backgroundColor: theme.surface,
												color: theme.on_surface,
												border: `1px solid ${theme.outline_variant}`,
												fontSize: px(13),
												minWidth: 0,
											},
										}),
										m(SecondaryButton, {
											label: lang.makeTranslation("aiAttAsk_action", "Ask"),
											size: "sm",
											width: "flex",
											disabled: isGenerating || !questionInput.trim(),
											onclick: () => void runAi(questionInput),
										}),
									]),
								]
							: null,
					errorText
						? m(MessageBanner, {
								type: "error",
								translation: lang.makeTranslation("aiAttError_msg", errorText),
							})
						: null,
					answerText
						? m(
								".p-12.border-radius-8.scroll.selectable",
								{
									style: {
										backgroundColor: theme.surface_container,
										border: `1px solid ${theme.outline_variant}`,
										color: theme.on_surface,
										whiteSpace: "pre-wrap",
										maxHeight: "280px",
										fontSize: px(13),
									},
								},
								answerText,
							)
						: null,
					answerText
						? m(".flex.justify-end.items-center.gap-8", [
								copiedFeedback ? m("span.small", { style: { color: theme.primary } }, "Copied to clipboard") : null,
								m(SecondaryButton, {
									label: lang.makeTranslation("aiAttCopy_action", "Copy"),
									size: "sm",
									width: "flex",
									onclick: () => {
										void copyToClipboard(answerText).then(() => {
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

	void loadContent()
}
