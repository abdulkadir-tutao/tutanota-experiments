import m from "mithril"
import { DriveFile } from "@tutao/entities/drive"
import { ArchiveDataType } from "../../../../entities/sys/Utils"
import { createReferencingInstance } from "../../../../entities/storage/BlobUtils"
import { Dialog } from "../../../../ui/base/Dialog.js"
import { ButtonType } from "../../../../ui/base/Button.js"
import { PrimaryButton, SecondaryButton } from "../../../../ui/base/buttons/VariantButtons.js"
import { MessageBanner } from "../../../../ui/base/MessageBanner.js"
import { Icon, progressIcon } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../ui/theme.js"
import { copyToClipboard } from "../../../../ui/utils/ClipboardUtils.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { locator } from "../../../common/api/main/CommonLocator.js"
import { validateDriveFileForMcpRead } from "../../../common/mcp/McpDriveFilter.js"
import { buildDriveDocumentPrompt, capAiDocumentText, collectAiResponse } from "../../../common/ai/AiCrossAppUtils.js"
import { createAiComposeProvider } from "../../../common/ai/AiComposeProviderImpl.js"
import { extractDocumentText, isSupportedDocumentForTextExtraction, MAX_DOCUMENT_EXTRACT_BYTES } from "../../../common/ai/DocumentTextExtractor.js"
import { showDriveTextEditorDialog } from "./DriveTextEditorDialog.js"

/**
 * Opens an opt-in AI dialog to summarize or answer questions about a supported Drive file (.pdf, .docx, .xlsx, .txt, .md, .csv, .json).
 */
export async function showDriveAiDialog(file: DriveFile, onSaveUpdatedText?: (file: DriveFile, updatedContent: string) => Promise<void>): Promise<void> {
	if (Number(file.size) > MAX_DOCUMENT_EXTRACT_BYTES) {
		await Dialog.message(lang.makeTranslation("aiDriveTooLarge_msg", `File "${file.name}" exceeds the 10 MB size limit.`))
		return
	}
	if (!isSupportedDocumentForTextExtraction(file.name, file.mimeType)) {
		await Dialog.message(
			lang.makeTranslation(
				"aiDriveUnsupported_msg",
				`Unsupported file format for "${file.name}". Supported: .pdf, .docx, .xlsx, .csv, .json, .txt, .md.`,
			),
		)
		return
	}

	const isEditablePlainText = validateDriveFileForMcpRead({
		name: file.name,
		mimeType: file.mimeType,
		size: file.size,
	}).ok

	let loadingFile = true
	let rawEditableText = ""
	let decryptedText = ""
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
			const bytes = await locator.blobFacade.downloadAndDecrypt(ArchiveDataType.DriveFile, createReferencingInstance(file), transferId)
			const extracted = await extractDocumentText(bytes, file.name, file.mimeType)
			if (!extracted.ok) {
				errorText = extracted.error
			} else {
				extractedFormat = extracted.format.toUpperCase()
				wasTruncated = extracted.truncated
				decryptedText = capAiDocumentText(extracted.text)
				if (isEditablePlainText && extracted.format === "plain") {
					rawEditableText = extracted.text
				}
			}
		} catch (e) {
			errorText = e instanceof Error ? e.message : String(e)
		} finally {
			loadingFile = false
			m.redraw()
		}
	}

	const runAi = async (question: string | null) => {
		if (loadingFile || isGenerating || !decryptedText) {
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
				buildDriveDocumentPrompt(file.name, question),
				{
					mode: "compose",
					subject: file.name,
					quotedText: decryptedText,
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
			middle: lang.makeTranslation("aiDriveDialog_title", file.name),
			right: [],
		},
		{
			view: () =>
				m(".flex.flex-column.gap-12.pt-16.pb-16", [
					m(".flex.items-center.justify-between.gap-8", [
						m(".flex.items-center.gap-8", [
							m(Icon, { icon: Icons.Sparkle, style: { fill: theme.primary } }),
							m("span.b", "AI Document Assistant"),
							loadingFile || isGenerating ? progressIcon() : null,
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
						? m(".small", { style: { color: theme.on_surface_variant } }, "Decrypting & extracting document locally...")
						: [
								m(".flex.row.wrap.gap-8", [
									m(PrimaryButton, {
										label: lang.makeTranslation("aiSummarizeDrive_action", "Summarize Document"),
										size: "sm",
										width: "flex",
										disabled: isGenerating || !decryptedText,
										onclick: () => void runAi(null),
									}),
									isEditablePlainText && onSaveUpdatedText != null && decryptedText
										? m(SecondaryButton, {
												label: lang.makeTranslation("aiEditNoteWithAi_action", "Edit Note with AI"),
												size: "sm",
												width: "flex",
												disabled: isGenerating,
												onclick: () => {
													controller?.abort()
													dialog.close()
													showDriveTextEditorDialog(file, rawEditableText, onSaveUpdatedText)
												},
											})
										: null,
								]),
								m(".flex.items-center.gap-8", [
									m("input.input.flex-grow.border.border-radius-8.plr-12.pt-8.pb-8", {
										type: "text",
										value: questionInput,
										disabled: isGenerating || !decryptedText,
										placeholder: "Ask a question about this file...",
										style: {
											borderColor: theme.outline_variant,
											background: theme.surface,
											color: theme.on_surface,
										},
										oninput: (e: InputEvent) => {
											questionInput = (e.target as HTMLInputElement).value
										},
										onkeydown: (e: KeyboardEvent) => {
											if (e.key === "Enter" && !isGenerating && questionInput.trim().length > 0) {
												e.preventDefault()
												void runAi(questionInput)
											}
										},
									}),
									m(SecondaryButton, {
										label: lang.makeTranslation("aiAskDrive_action", "Ask"),
										size: "sm",
										width: "flex",
										disabled: isGenerating || !decryptedText || questionInput.trim().length === 0,
										onclick: () => void runAi(questionInput),
									}),
								]),
							],
					errorText
						? m(MessageBanner, {
								type: "error",
								translation: lang.makeTranslation("aiDriveError_msg", errorText),
							})
						: null,
					answerText || isGenerating
						? m(
								".selectable.border.border-radius-8.p-12.scroll",
								{
									style: {
										whiteSpace: "pre-wrap",
										minHeight: "140px",
										maxHeight: "320px",
										background: theme.surface_container,
										borderColor: theme.outline_variant,
										color: theme.on_surface,
									},
								},
								answerText || "Thinking...",
							)
						: null,
					m(".flex.row.justify-end.gap-8", [
						isGenerating
							? m(SecondaryButton, {
									label: lang.makeTranslation("aiDriveCancel_action", "Cancel"),
									size: "sm",
									width: "flex",
									onclick: () => {
										controller?.abort()
									},
								})
							: null,
						!isGenerating && answerText.trim().length > 0
							? m(PrimaryButton, {
									label: lang.makeTranslation("aiDriveCopy_action", copiedFeedback ? "Copied" : "Copy"),
									size: "sm",
									width: "flex",
									onclick: async () => {
										await copyToClipboard(answerText)
										copiedFeedback = true
										m.redraw()
									},
								})
							: null,
					]),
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
