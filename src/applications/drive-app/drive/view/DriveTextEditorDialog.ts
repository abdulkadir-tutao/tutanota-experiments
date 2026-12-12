import m from "mithril"
import { DriveFile } from "@tutao/entities/drive"
import { Dialog } from "../../../../ui/base/Dialog.js"
import { ButtonType } from "../../../../ui/base/Button.js"
import { PrimaryButton, SecondaryButton } from "../../../../ui/base/buttons/VariantButtons.js"
import { IconButton } from "../../../../ui/base/IconButton.js"
import { ButtonSize } from "../../../../ui/base/ButtonSize.js"
import { Icon, progressIcon } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { MessageBanner } from "../../../../ui/base/MessageBanner.js"
import { theme } from "../../../../ui/theme.js"
import { px } from "../../../../ui/size.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { createAiComposeProvider } from "../../../common/ai/AiComposeProviderImpl.js"

interface AssistPreset {
	readonly id: string
	readonly label: string
	readonly prompt: string
}

const NOTE_PRESETS: readonly AssistPreset[] = [
	{
		id: "improve",
		label: "Improve Writing",
		prompt: "Improve clarity, structure, and flow while preserving original meaning.",
	},
	{
		id: "grammar",
		label: "Fix Grammar",
		prompt: "Fix grammar, spelling, and punctuation while keeping the original meaning.",
	},
	{
		id: "shorten",
		label: "Shorten",
		prompt: "Condense this text cleanly while preserving key details.",
	},
	{
		id: "outline",
		label: "Outline",
		prompt: "Organize these notes into a clean markdown outline with headings and bullet points.",
	},
	{
		id: "action_items",
		label: "Action Items",
		prompt: "Convert these raw notes into structured, actionable checklist items (- [ ] ...).",
	},
]

/**
 * Editable UTF-8 text / markdown Drive note dialog with an inline, non-blocking AI Sparkle
 * assist panel (selection rewrites, outlining, grammar fixes, action items, preview-before-insert).
 */
export function showDriveTextEditorDialog(
	file: DriveFile,
	initialContent: string,
	onSaveFile: (file: DriveFile, updatedContent: string) => Promise<void>,
): void {
	let content = initialContent
	let selectionStart = initialContent.length
	let selectionEnd = initialContent.length
	let showAssist = false
	let customPrompt = ""
	let previewText = ""
	let isGenerating = false
	let isSaving = false
	let errorText: string | null = null
	let statusFeedback: string | null = null
	let hadSelectionWhenStarted = false
	let capturedStart = 0
	let capturedEnd = 0
	let controller: AbortController | null = null
	let textareaDom: HTMLTextAreaElement | null = null
	let dialog: Dialog

	const updateSelection = () => {
		if (!textareaDom) return
		selectionStart = textareaDom.selectionStart ?? content.length
		selectionEnd = textareaDom.selectionEnd ?? content.length
	}

	const runAssist = async (instruction: string) => {
		const trimmed = instruction.trim()
		if (!trimmed || isGenerating) return

		controller?.abort()
		controller = new AbortController()
		isGenerating = true
		errorText = null
		statusFeedback = null
		previewText = ""

		capturedStart = Math.min(selectionStart, selectionEnd)
		capturedEnd = Math.max(selectionStart, selectionEnd)
		const selectedSlice = content.slice(capturedStart, capturedEnd)
		hadSelectionWhenStarted = selectedSlice.trim().length > 0
		m.redraw()

		try {
			const provider = createAiComposeProvider()
			const context = hadSelectionWhenStarted
				? { mode: "selection" as const, subject: file.name, selectedText: selectedSlice }
				: { mode: "compose" as const, subject: file.name, quotedText: content.slice(0, 6000) }
			for await (const chunk of provider.generate(trimmed, context, controller.signal)) {
				if (controller.signal.aborted) break
				previewText += chunk
				m.redraw()
			}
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

	const applyGenerated = (mode: "replace" | "cursor" | "append") => {
		if (!previewText.trim()) return
		if (mode === "replace" && hadSelectionWhenStarted) {
			content = content.slice(0, capturedStart) + previewText + content.slice(capturedEnd)
		} else if (mode === "cursor") {
			const pos = capturedStart
			content = content.slice(0, pos) + previewText + content.slice(pos)
		} else {
			const sep = content.length === 0 || content.endsWith("\n") ? "" : "\n\n"
			content = content + sep + previewText
		}
		previewText = ""
		statusFeedback = "Inserted preview into editor (not yet saved to Drive)."
		m.redraw()
	}

	const saveChanges = async () => {
		if (isSaving || isGenerating) return
		isSaving = true
		errorText = null
		statusFeedback = null
		m.redraw()
		try {
			await onSaveFile(file, content)
			dialog.close()
		} catch (e) {
			errorText = e instanceof Error ? e.message : String(e)
		} finally {
			isSaving = false
			m.redraw()
		}
	}

	dialog = Dialog.largeDialog(
		{
			left: [
				{
					label: "cancel_action",
					click: () => {
						controller?.abort()
						dialog.close()
					},
					type: ButtonType.Secondary,
				},
			],
			middle: lang.makeTranslation("aiDriveEditor_title", `Edit: ${file.name}`),
			right: [
				{
					label: lang.makeTranslation("aiDriveSave_action", "Save"),
					click: () => void saveChanges(),
					type: ButtonType.Primary,
				},
			],
		},
		{
			view: () =>
				m(".flex.flex-column.gap-12.pt-16.pb-16", [
					m(".flex.items-center.justify-between.gap-8", [
						m("span.small", { style: { color: theme.on_surface_variant } }, "Select text to transform a section, or generate from the whole note."),
						m(IconButton, {
							label: lang.makeTranslation("aiDriveToggleAssist_action", "AI Sparkle"),
							icon: Icons.Sparkle,
							size: ButtonSize.Compact,
							click: () => {
								updateSelection()
								showAssist = !showAssist
							},
						}),
					]),
					showAssist
						? m(
								".p-12.border-radius-8.flex.flex-column.gap-8",
								{
									style: {
										backgroundColor: theme.surface_container,
										border: `1px solid ${theme.outline_variant}`,
									},
								},
								[
									m(".flex.items-center.justify-between", [
										m(".flex.items-center.gap-8", [
											m(Icon, { icon: Icons.Sparkle, style: { fill: theme.primary } }),
											m("span.b.small", "AI Inline Assist"),
											isGenerating ? progressIcon() : null,
										]),
										isGenerating
											? m(SecondaryButton, {
													label: lang.makeTranslation("aiDriveStopEdit_action", "Cancel"),
													size: "sm",
													width: "flex",
													onclick: () => controller?.abort(),
												})
											: null,
									]),
									m(".flex.row.wrap.gap-8", [
										NOTE_PRESETS.map((preset) =>
											m(SecondaryButton, {
												label: lang.makeTranslation(`aiNotePreset_${preset.id}`, preset.label),
												size: "sm",
												width: "flex",
												disabled: isGenerating,
												onclick: () => void runAssist(preset.prompt),
											}),
										),
									]),
									m(".flex.items-center.gap-8", [
										m("input.border-radius-8.plr-12.pt-8.pb-8.flex-grow", {
											type: "text",
											value: customPrompt,
											placeholder: "Custom instruction (e.g., Turn into meeting notes)...",
											disabled: isGenerating,
											oninput: (e: InputEvent) => {
												customPrompt = (e.target as HTMLInputElement).value
											},
											onkeydown: (e: KeyboardEvent) => {
												if (e.key === "Enter" && !e.shiftKey) {
													e.preventDefault()
													void runAssist(customPrompt)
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
										m(PrimaryButton, {
											label: lang.makeTranslation("aiDriveRunAssist_action", "Run"),
											size: "sm",
											width: "flex",
											disabled: isGenerating || !customPrompt.trim(),
											onclick: () => void runAssist(customPrompt),
										}),
									]),
									previewText
										? [
												m(
													".p-8.border-radius-8.scroll.selectable",
													{
														style: {
															backgroundColor: theme.surface,
															border: `1px solid ${theme.outline_variant}`,
															color: theme.on_surface,
															whiteSpace: "pre-wrap",
															maxHeight: "180px",
															fontSize: px(13),
														},
													},
													previewText,
												),
												m(".flex.row.wrap.gap-8.justify-end", [
													hadSelectionWhenStarted
														? m(PrimaryButton, {
																label: lang.makeTranslation("aiNoteReplace_action", "Replace Selection"),
																size: "sm",
																width: "flex",
																disabled: isGenerating,
																onclick: () => applyGenerated("replace"),
															})
														: m(PrimaryButton, {
																label: lang.makeTranslation("aiNoteInsert_action", "Insert at Cursor"),
																size: "sm",
																width: "flex",
																disabled: isGenerating,
																onclick: () => applyGenerated("cursor"),
															}),
													m(SecondaryButton, {
														label: lang.makeTranslation("aiNoteAppend_action", "Append"),
														size: "sm",
														width: "flex",
														disabled: isGenerating,
														onclick: () => applyGenerated("append"),
													}),
													m(SecondaryButton, {
														label: lang.makeTranslation("aiNoteDiscard_action", "Discard"),
														size: "sm",
														width: "flex",
														disabled: isGenerating,
														onclick: () => {
															previewText = ""
														},
													}),
												]),
											]
										: null,
								],
							)
						: null,
					m("textarea.border-radius-8.p-12", {
						value: content,
						disabled: isSaving,
						oncreate: (vnode) => {
							textareaDom = vnode.dom as HTMLTextAreaElement
						},
						oninput: (e: InputEvent) => {
							content = (e.target as HTMLTextAreaElement).value
							updateSelection()
						},
						onmouseup: () => updateSelection(),
						onkeyup: () => updateSelection(),
						style: {
							backgroundColor: theme.surface,
							color: theme.on_surface,
							border: `1px solid ${theme.outline_variant}`,
							fontFamily: "monospace",
							fontSize: px(13),
							minHeight: "280px",
							width: "100%",
							resize: "vertical",
						},
					}),
					errorText
						? m(MessageBanner, {
								type: "error",
								translation: lang.makeTranslation("aiDriveEditErr_msg", errorText),
							})
						: null,
					statusFeedback
						? m(MessageBanner, {
								type: "base",
								translation: lang.makeTranslation("aiDriveEditStatus_msg", statusFeedback),
							})
						: null,
				]),
		},
	)
		.setCloseHandler(() => {
			controller?.abort()
			dialog.close()
		})
		.show()
}
