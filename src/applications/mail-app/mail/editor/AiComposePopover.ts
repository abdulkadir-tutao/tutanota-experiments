import m, { Children, VnodeDOM } from "mithril"
import { px } from "../../../../ui/size.js"
import { theme } from "../../../../ui/theme.js"
import { modal, ModalComponent } from "../../../../ui/base/Modal.js"
import { isKeyPressed, Shortcut } from "../../../../ui/utils/KeyManager.js"
import { Keys } from "../../../../ui/utils/KeyboardKeys.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { PosRect } from "../../../../ui/utils/PosRect.js"
import { Icon, IconSize } from "../../../../ui/base/Icon.js"
import { IconButton } from "../../../../ui/base/IconButton.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { ButtonSize } from "../../../../ui/base/ButtonSize.js"
import { PrimaryButton, SecondaryButton, TertiaryButton } from "../../../../ui/base/buttons/VariantButtons.js"
import { MessageBanner } from "../../../../ui/base/MessageBanner.js"
import { BannerType, InfoBanner } from "../../../../ui/base/InfoBanner.js"
import { WindowFacadeSingleton } from "../../../common/misc/WindowFacade.js"
import { WindowSizeListener } from "../../../../ui/utils/WindowUtils.js"
import { AiComposeContext, AiComposeProvider } from "../../../common/ai/AiComposeTypes.js"
import { buildPreSendSanityCheckPrompt, collectAiResponse, ParsedAiPreSendCheck, parseAiPreSendCheckResponse } from "../../../common/ai/AiCrossAppUtils.js"

interface QuickActionPreset {
	readonly id: string
	readonly label: string
	readonly prompt: string
	readonly modeOverride?: "reply" | "compose"
	readonly outputKind?: "body" | "subject"
}

const SELECTION_ACTIONS: readonly QuickActionPreset[] = [
	{
		id: "improve_writing",
		label: "Improve Writing",
		prompt: "Improve clarity, flow, and readability while keeping the original intent intact.",
	},
	{
		id: "fix_grammar",
		label: "Fix Grammar",
		prompt: "Fix grammar, spelling, and punctuation while preserving the original meaning and tone.",
	},
	{
		id: "shorten",
		label: "Shorten",
		prompt: "Make this text more concise while keeping all key information.",
	},
	{
		id: "formal",
		label: "Make Formal",
		prompt: "Rewrite this text in a polite, formal professional tone.",
	},
	{
		id: "friendly",
		label: "Make Friendly",
		prompt: "Rewrite this text in a warm, friendly, approachable tone.",
	},
]

const COMPOSE_DRAFT_ACTION: QuickActionPreset = {
	id: "draft_email",
	label: "Draft Email",
	prompt: "Draft a clear, well-structured email based on the subject and context. Write only the email body.",
	modeOverride: "compose",
	outputKind: "body",
}

const REPLY_ACTION: QuickActionPreset = {
	id: "reply_to_thread",
	label: "Reply to Thread",
	prompt: "Draft a helpful, concise reply addressing the points in the quoted email thread. Write only the reply body.",
	modeOverride: "reply",
	outputKind: "body",
}

const SUBJECT_ACTION: QuickActionPreset = {
	id: "suggest_subject",
	label: "Suggest Subject Line",
	prompt: "Suggest one concise, clear email subject line based on the email context. Return only the subject line with no quotes or prefixes.",
	modeOverride: "compose",
	outputKind: "subject",
}

const TRANSLATE_LANGUAGES = ["English", "German", "French", "Spanish", "Italian", "Portuguese", "Japanese"] as const

type PopoverState = "idle" | "streaming" | "done" | "stopped" | "error"
export type AiApplyMode = "replace" | "cursor" | "below"

export interface AiComposePopoverAttrs {
	anchorRect: PosRect
	callingElement: HTMLElement | null
	context: AiComposeContext
	hasQuotedContent: boolean
	isConfigured: boolean
	provider: AiComposeProvider
	endpointInfo: { isLoopback: boolean; hostname: string } | null
	draftBodyText?: string
	attachmentNames?: readonly string[]
	onApply: (plainText: string, mode: AiApplyMode) => void
	onApplySubject: (subject: string) => void
	onOpenSettings: () => void
	onGeneratingChange: (generating: boolean) => void
}

export class AiComposePopover implements ModalComponent {
	private state: PopoverState = "idle"
	private outputKind: "body" | "subject" = "body"
	private promptInput: string = ""
	private refineInput: string = ""
	private lastPrompt: string = ""
	private lastModeOverride: "reply" | "compose" | undefined = undefined
	private lastContextOverride: AiComposeContext | null = null
	private streamedText: string = ""
	private errorMessage: string | null = null
	private translateOpen: boolean = false
	private abortController: AbortController | null = null
	private previewDom: HTMLElement | null = null
	private inputDom: HTMLInputElement | null = null
	private sanityCheckBusy: boolean = false
	private sanityCheckResult: ParsedAiPreSendCheck | null = null
	private readonly resizeListener: WindowSizeListener
	private readonly modalShortcuts: Shortcut[]

	constructor(private readonly attrs: AiComposePopoverAttrs) {
		this.resizeListener = () => {
			this.close()
		}
		this.modalShortcuts = [
			{
				key: Keys.ESC,
				enabled: () => true,
				exec: () => {
					this.close()
					return false
				},
				help: "close_alt",
			},
		]
	}

	show(): void {
		modal.display(this, false)
	}

	close(): void {
		this.abortActiveStream()
		modal.remove(this)
	}

	hideAnimation(): Promise<void> {
		return Promise.resolve()
	}

	onClose(): void {
		this.abortActiveStream()
	}

	shortcuts(): Shortcut[] {
		return this.modalShortcuts
	}

	backgroundClick(_e: MouseEvent): void {
		this.close()
	}

	popState(_e: Event): boolean {
		this.close()
		return false
	}

	callingElement(): HTMLElement | null {
		return this.attrs.callingElement
	}

	private abortActiveStream(): void {
		if (this.abortController) {
			this.abortController.abort()
			this.abortController = null
		}
		if (this.state === "streaming") {
			this.state = this.streamedText.length > 0 ? "stopped" : "idle"
			this.attrs.onGeneratingChange(false)
		}
	}

	private stopGeneration(): void {
		this.abortActiveStream()
		m.redraw()
	}

	private async startGeneration(
		prompt: string,
		modeOverride?: "reply" | "compose",
		outputKind: "body" | "subject" = "body",
		contextOverride?: AiComposeContext | null,
	): Promise<void> {
		const trimmedPrompt = prompt.trim()
		if (!trimmedPrompt || !this.attrs.isConfigured) {
			return
		}

		this.abortActiveStream()

		const controller = new AbortController()
		this.abortController = controller
		this.lastPrompt = trimmedPrompt
		this.lastModeOverride = modeOverride
		this.outputKind = outputKind
		this.lastContextOverride = contextOverride ?? null
		this.streamedText = ""
		this.errorMessage = null
		this.state = "streaming"
		this.attrs.onGeneratingChange(true)
		if (this.previewDom) {
			this.previewDom.textContent = ""
		}
		m.redraw()

		const baseContext = contextOverride ?? this.attrs.context
		const effectiveContext: AiComposeContext = {
			...baseContext,
			...(modeOverride ? { mode: modeOverride } : {}),
		}

		try {
			for await (const chunk of this.attrs.provider.generate(trimmedPrompt, effectiveContext, controller.signal)) {
				if (controller.signal.aborted) {
					break
				}
				this.streamedText += chunk
				// Update preview DOM directly during streaming to avoid full-editor Mithril redraws per token
				if (this.previewDom) {
					this.previewDom.textContent = this.streamedText
					this.previewDom.scrollTop = this.previewDom.scrollHeight
				}
			}

			if (controller.signal.aborted) {
				this.state = this.streamedText.trim().length > 0 ? "stopped" : "idle"
			} else if (this.streamedText.trim().length === 0) {
				this.state = "error"
				this.errorMessage = "The provider returned an empty response."
			} else {
				this.state = "done"
			}
		} catch (e) {
			if (controller.signal.aborted || (e instanceof Error && e.name === "AbortError")) {
				this.state = this.streamedText.trim().length > 0 ? "stopped" : "idle"
			} else {
				this.state = "error"
				this.errorMessage = e instanceof Error ? e.message : String(e)
			}
		} finally {
			if (this.abortController === controller) {
				this.abortController = null
			}
			this.attrs.onGeneratingChange(false)
			m.redraw()
		}
	}

	private computePopoverPosition(): { top: number; left: number; width: number; maxHeight: number } {
		const viewportWidth = window.innerWidth || 800
		const viewportHeight = window.innerHeight || 600
		const margin = 12
		const width = Math.min(480, Math.max(280, viewportWidth - margin * 2))
		const estimatedHeight = 420

		let left = this.attrs.anchorRect.right - width
		if (left < margin) {
			left = margin
		}
		if (left + width > viewportWidth - margin) {
			left = viewportWidth - margin - width
		}

		let top = this.attrs.anchorRect.bottom + 6
		if (top + estimatedHeight > viewportHeight - margin && this.attrs.anchorRect.top > estimatedHeight + margin) {
			top = Math.max(margin, this.attrs.anchorRect.top - estimatedHeight - 6)
		}
		const maxHeight = Math.max(240, viewportHeight - top - margin)

		return { top, left, width, maxHeight }
	}

	view(): Children {
		const pos = this.computePopoverPosition()
		const isSelection = this.attrs.context.mode === "selection"
		const isStreaming = this.state === "streaming"
		const hasOutput = this.streamedText.trim().length > 0
		const canAccept = (this.state === "done" || this.state === "stopped") && hasOutput

		return m(
			".flex.flex-column.abs.elevated-bg.border-radius-12.dropdown-shadow.border.p-16.scroll",
			{
				style: {
					top: px(pos.top),
					left: px(pos.left),
					width: px(pos.width),
					maxHeight: px(pos.maxHeight),
					borderColor: theme.outline_variant,
				},
				onclick: (e: MouseEvent) => e.stopPropagation(),
				oncreate: () => {
					WindowFacadeSingleton.windowFacade.addResizeListener(this.resizeListener)
					requestAnimationFrame(() => this.inputDom?.focus())
				},
				onremove: () => {
					WindowFacadeSingleton.windowFacade.removeResizeListener(this.resizeListener)
					this.abortActiveStream()
				},
			},
			[
				this.renderHeader(),
				!this.attrs.isConfigured
					? this.renderZeroConfigState()
					: [
							this.renderQuickActions(isSelection, isStreaming),
							this.translateOpen && isSelection ? this.renderTranslatePicker(isStreaming) : null,
							this.renderPromptInput(isSelection, isStreaming),
							this.errorMessage
								? m(MessageBanner, {
										type: "error",
										translation: lang.makeTranslation("aiComposeError_msg", this.errorMessage),
									})
								: null,
							this.state !== "idle" || hasOutput ? this.renderPreviewArea(isStreaming) : null,
							this.sanityCheckResult ? this.renderSanityCheckPills() : null,
							canAccept ? this.renderRefineBar(isStreaming) : null,
							this.renderFooterActions(isSelection, isStreaming, canAccept),
						],
			],
		)
	}

	private renderZeroConfigState(): Children {
		return m(".flex.flex-column.gap-12.mt-4", [
			m(InfoBanner, {
				message: () => "Configure a local (Ollama) or external AI provider in AI & MCP settings before using AI Sparkle actions.",
				icon: Icons.InfoFilled,
				type: BannerType.SettingsInfo,
				buttons: [],
			}),
			m(".flex.justify-end", [
				m(PrimaryButton, {
					label: lang.makeTranslation("openAiSettings_action", "Open AI & MCP Settings"),
					size: "sm",
					width: "flex",
					onclick: () => {
						this.close()
						this.attrs.onOpenSettings()
					},
				}),
			]),
		])
	}

	private renderHeader(): Children {
		const endpointLabel = this.attrs.endpointInfo ? (this.attrs.endpointInfo.isLoopback ? "Local" : this.attrs.endpointInfo.hostname) : null

		return m(".flex.items-center.justify-between.mb-8", [
			m(".flex.items-center.gap-8", [
				m(Icon, {
					icon: Icons.Sparkle,
					size: IconSize.PX20,
					style: { fill: theme.primary },
				}),
				m("span.b", "AI Sparkle"),
				endpointLabel
					? m(
							"span.smaller.plr-8.border-radius-8",
							{
								style: {
									background: theme.surface_container,
									color: this.attrs.endpointInfo?.isLoopback ? theme.on_surface_variant : theme.warning,
									paddingTop: "2px",
									paddingBottom: "2px",
								},
							},
							endpointLabel,
						)
					: null,
			]),
			m(IconButton, {
				icon: Icons.X,
				label: "close_alt",
				size: ButtonSize.Compact,
				click: () => this.close(),
			}),
		])
	}

	private renderQuickActions(isSelection: boolean, isStreaming: boolean): Children {
		const actions: QuickActionPreset[] = isSelection
			? [...SELECTION_ACTIONS]
			: this.attrs.hasQuotedContent
				? [REPLY_ACTION, COMPOSE_DRAFT_ACTION, SUBJECT_ACTION]
				: [COMPOSE_DRAFT_ACTION, SUBJECT_ACTION]

		return m(".flex.row.wrap.gap-8.mb-12", [
			actions.map((action) =>
				this.renderChip(action.label, isStreaming, () => {
					this.translateOpen = false
					this.promptInput = action.label
					void this.startGeneration(action.prompt, action.modeOverride, action.outputKind ?? "body")
				}),
			),
			isSelection
				? this.renderChip(
						"Translate",
						isStreaming,
						() => {
							this.translateOpen = !this.translateOpen
						},
						this.translateOpen,
					)
				: null,
			this.attrs.draftBodyText != null
				? this.renderChip(
						this.sanityCheckBusy ? "Checking..." : "Check Before Sending",
						isStreaming || this.sanityCheckBusy,
						() => {
							void this.runPreSendSanityCheck()
						},
						this.sanityCheckResult != null,
					)
				: null,
		])
	}

	private async runPreSendSanityCheck(): Promise<void> {
		if (this.sanityCheckBusy) return
		this.abortActiveStream()
		const controller = new AbortController()
		this.abortController = controller
		this.sanityCheckBusy = true
		this.sanityCheckResult = null
		this.errorMessage = null
		this.attrs.onGeneratingChange(true)
		m.redraw()

		try {
			const raw = await collectAiResponse(
				this.attrs.provider,
				buildPreSendSanityCheckPrompt(this.attrs.context.subject ?? "", this.attrs.attachmentNames ?? []),
				{
					mode: "compose",
					subject: this.attrs.context.subject ?? "",
					quotedText: this.attrs.draftBodyText ?? "",
				},
				controller.signal,
			)
			if (!controller.signal.aborted) {
				this.sanityCheckResult = parseAiPreSendCheckResponse(raw)
			}
		} catch (e) {
			if (!(controller.signal.aborted || (e instanceof Error && e.name === "AbortError"))) {
				this.errorMessage = e instanceof Error ? e.message : String(e)
			}
		} finally {
			if (this.abortController === controller) {
				this.abortController = null
			}
			this.sanityCheckBusy = false
			this.attrs.onGeneratingChange(false)
			m.redraw()
		}
	}

	private renderSanityCheckPills(): Children {
		const result = this.sanityCheckResult
		if (!result) return null
		if (result.issues.length === 0) {
			return m(
				".p-8.border-radius-8.mb-12.small",
				{
					style: {
						backgroundColor: theme.surface_container,
						border: `1px solid ${theme.outline_variant}`,
						color: theme.primary,
					},
				},
				"Pre-send check: No missing attachments or clarity issues detected.",
			)
		}
		return m(
			".flex.flex-column.gap-6.mb-12",
			result.issues.map((issue) =>
				m(
					".p-8.border-radius-8.small",
					{
						style: {
							backgroundColor: issue.severity === "warning" ? theme.secondary_container : theme.surface_container,
							border: `1px solid ${theme.outline_variant}`,
							color: issue.severity === "warning" ? theme.on_secondary_container : theme.on_surface,
						},
					},
					[m("span.b", `${issue.title}: `), m("span", issue.detail)],
				),
			),
		)
	}

	private renderChip(label: string, disabled: boolean, onclick: () => void, active: boolean = false): Children {
		return m(
			"button.border-radius-8.pt-4.pb-4.plr-12.smaller.font-weight-500.state-bg-2.border",
			{
				type: "button",
				disabled,
				style: {
					borderColor: active ? theme.primary : theme.outline_variant,
					color: active ? theme.primary : theme.on_surface,
					background: theme.surface_container,
					opacity: disabled ? "0.6" : "1",
					cursor: disabled ? "default" : "pointer",
				},
				onclick,
			},
			label,
		)
	}

	private renderTranslatePicker(isStreaming: boolean): Children {
		return m(
			".flex.row.wrap.items-center.gap-4.mb-12.p-8.border-radius-8",
			{
				style: {
					background: theme.surface_container,
					border: `1px solid ${theme.outline_variant}`,
				},
			},
			[
				m("span.smaller.mr-4", { style: { color: theme.on_surface_variant } }, "Translate to:"),
				TRANSLATE_LANGUAGES.map((language) =>
					this.renderChip(language, isStreaming, () => {
						this.translateOpen = false
						this.promptInput = `Translate to ${language}`
						void this.startGeneration(
							`Translate this text accurately into ${language}, preserving formatting and tone. Return only the translated text.`,
						)
					}),
				),
			],
		)
	}

	private renderPromptInput(isSelection: boolean, isStreaming: boolean): Children {
		const placeholder = isSelection ? "Ask AI how to edit selection..." : "Describe the email to draft (Ctrl+J to toggle)..."
		return m(".flex.items-center.gap-8.mb-8", [
			m("input.input.flex-grow.border.border-radius-8.plr-12.pt-8.pb-8", {
				type: "text",
				value: this.promptInput,
				disabled: isStreaming,
				placeholder,
				style: {
					borderColor: theme.outline_variant,
					background: theme.surface,
					color: theme.on_surface,
				},
				oncreate: (vnode: VnodeDOM) => {
					this.inputDom = vnode.dom as HTMLInputElement
				},
				oninput: (e: InputEvent) => {
					this.promptInput = (e.target as HTMLInputElement).value
				},
				onkeydown: (e: KeyboardEvent) => {
					if (isKeyPressed(e.key, Keys.RETURN) && !isStreaming && this.promptInput.trim().length > 0) {
						e.preventDefault()
						void this.startGeneration(this.promptInput)
					}
				},
			}),
			m(PrimaryButton, {
				label: lang.makeTranslation("aiGenerate_action", "Generate"),
				disabled: isStreaming || this.promptInput.trim().length === 0,
				size: "sm",
				width: "flex",
				onclick: () => {
					void this.startGeneration(this.promptInput)
				},
			}),
		])
	}

	private renderPreviewArea(isStreaming: boolean): Children {
		const label = isStreaming ? "Generating..." : this.outputKind === "subject" ? "Suggested Subject" : "Preview"
		return m(".mt-8.mb-8", [
			m(".smaller.mb-4", { style: { color: theme.on_surface_variant } }, label),
			m(".selectable.border.border-radius-8.p-12.scroll", {
				style: {
					whiteSpace: "pre-wrap",
					wordBreak: "break-word",
					minHeight: this.outputKind === "subject" ? "36px" : "72px",
					maxHeight: "220px",
					background: theme.surface_container,
					borderColor: theme.outline_variant,
					color: theme.on_surface,
				},
				oncreate: (vnode: VnodeDOM) => {
					this.previewDom = vnode.dom as HTMLElement
					this.previewDom.textContent = this.streamedText
				},
				onupdate: () => {
					if (this.previewDom && this.state !== "streaming") {
						this.previewDom.textContent = this.streamedText
					}
				},
			}),
		])
	}

	private renderRefineBar(isStreaming: boolean): Children {
		if (this.outputKind === "subject") {
			return null
		}
		return m(".flex.items-center.gap-8.mb-12", [
			m("input.input.flex-grow.border.border-radius-8.plr-12.pt-4.pb-4.smaller", {
				type: "text",
				value: this.refineInput,
				disabled: isStreaming,
				placeholder: "Refine output (e.g. shorter, add greeting)...",
				style: {
					borderColor: theme.outline_variant,
					background: theme.surface,
					color: theme.on_surface,
				},
				oninput: (e: InputEvent) => {
					this.refineInput = (e.target as HTMLInputElement).value
				},
				onkeydown: (e: KeyboardEvent) => {
					if (isKeyPressed(e.key, Keys.RETURN) && !isStreaming && this.refineInput.trim().length > 0) {
						e.preventDefault()
						this.runRefinement()
					}
				},
			}),
			m(SecondaryButton, {
				label: lang.makeTranslation("aiRefine_action", "Refine"),
				disabled: isStreaming || this.refineInput.trim().length === 0,
				size: "sm",
				width: "flex",
				onclick: () => this.runRefinement(),
			}),
		])
	}

	private runRefinement(): void {
		const instruction = this.refineInput.trim()
		if (!instruction) {
			return
		}
		const previousOutput = this.streamedText.trim()
		this.refineInput = ""
		void this.startGeneration(`Revise the draft according to this instruction: ${instruction}. Return only the revised email text.`, "compose", "body", {
			mode: "selection",
			subject: this.attrs.context.subject,
			selectedText: previousOutput,
		})
	}

	private renderFooterActions(isSelection: boolean, isStreaming: boolean, canAccept: boolean): Children {
		if (!isStreaming && !canAccept && !(this.state === "error" && this.lastPrompt.length > 0)) {
			return null
		}

		return m(".flex.row.wrap.justify-end.gap-8.mt-4", [
			isStreaming
				? m(SecondaryButton, {
						label: lang.makeTranslation("aiStop_action", "Cancel"),
						icon: Icons.StopOutline,
						size: "sm",
						width: "flex",
						onclick: () => this.stopGeneration(),
					})
				: null,
			!isStreaming && this.lastPrompt.length > 0
				? m(TertiaryButton, {
						label: lang.makeTranslation("aiRetry_action", "Regenerate"),
						size: "sm",
						width: "flex",
						onclick: () => {
							void this.startGeneration(this.lastPrompt, this.lastModeOverride, this.outputKind, this.lastContextOverride)
						},
					})
				: null,
			canAccept
				? m(TertiaryButton, {
						label: lang.makeTranslation("aiDiscard_action", "Discard"),
						size: "sm",
						width: "flex",
						onclick: () => this.close(),
					})
				: null,
			canAccept && this.outputKind === "subject"
				? m(PrimaryButton, {
						label: lang.makeTranslation("aiApplySubject_action", "Apply Subject"),
						size: "sm",
						width: "flex",
						onclick: () => {
							const cleanSubject = this.streamedText.trim().replace(/^Subject:\s*/i, "")
							this.close()
							this.attrs.onApplySubject(cleanSubject)
						},
					})
				: null,
			canAccept && this.outputKind === "body"
				? [
						m(SecondaryButton, {
							label: lang.makeTranslation("aiInsertBelow_action", "Insert Below"),
							size: "sm",
							width: "flex",
							onclick: () => {
								const text = this.streamedText
								this.close()
								this.attrs.onApply(text, "below")
							},
						}),
						m(PrimaryButton, {
							label: lang.makeTranslation("aiApply_action", isSelection ? "Replace Selection" : "Insert at Cursor"),
							size: "sm",
							width: "flex",
							onclick: () => {
								const text = this.streamedText
								this.close()
								this.attrs.onApply(text, isSelection ? "replace" : "cursor")
							},
						}),
					]
				: null,
		])
	}
}
