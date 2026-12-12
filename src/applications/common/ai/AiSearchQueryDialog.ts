import m from "mithril"
import { Dialog } from "../../../ui/base/Dialog.js"
import { ButtonType } from "../../../ui/base/Button.js"
import { PrimaryButton } from "../../../ui/base/buttons/VariantButtons.js"
import { MessageBanner } from "../../../ui/base/MessageBanner.js"
import { Icon, progressIcon } from "../../../ui/base/Icon.js"
import { Icons } from "../../../ui/base/icons/Icons.js"
import { theme } from "../../../ui/theme.js"
import { px } from "../../../ui/size.js"
import { lang } from "../../../ui/utils/LanguageViewModel.js"
import { SearchCategoryType } from "../api/worker/search/SearchTypes.js"
import type { SearchQuery } from "../search/SearchUtils.js"
import { createAiComposeProvider } from "./AiComposeProviderImpl.js"
import { buildNlSearchQueryPrompt, collectAiResponse, parseAiSearchFilterResponse } from "./AiCrossAppUtils.js"

/**
 * Prompts the user for a natural-language search query, converts it into a structured
 * Tuta SearchQuery (only the query string is sent to the LLM), and runs the search locally.
 */
export function showAiSearchQueryDialog(scope: "mail" | "drive", initialQuery: string, onExecuteSearch: (searchQuery: SearchQuery) => void): void {
	let nlInput = initialQuery
	let busy = false
	let errorText: string | null = null
	let controller: AbortController | null = null
	let dialog: Dialog

	const runSearch = async () => {
		const trimmed = nlInput.trim()
		if (trimmed.length === 0 || busy) {
			return
		}
		controller?.abort()
		controller = new AbortController()
		busy = true
		errorText = null
		m.redraw()

		try {
			const provider = createAiComposeProvider()
			const raw = await collectAiResponse(
				provider,
				buildNlSearchQueryPrompt(trimmed, scope),
				{
					mode: "compose",
					subject: "",
				},
				controller.signal,
			)
			if (controller.signal.aborted) {
				return
			}
			const parsed = parseAiSearchFilterResponse(raw, trimmed)
			const startMs = parsed.startDateIso ? Date.parse(`${parsed.startDateIso}T00:00:00.000Z`) : null
			const endMs = parsed.endDateIso ? Date.parse(`${parsed.endDateIso}T23:59:59.999Z`) : null

			const structuredQuery: SearchQuery = {
				query: parsed.query || trimmed,
				restriction: {
					type: scope === "mail" ? SearchCategoryType.mail : SearchCategoryType.drive,
					start: startMs != null && Number.isFinite(startMs) ? startMs : null,
					end: endMs != null && Number.isFinite(endMs) ? endMs : null,
					field: null,
					attributeIds: null,
					folderIds: [],
					eventSeries: null,
				},
				maxResults: null,
			}
			dialog.close()
			onExecuteSearch(structuredQuery)
		} catch (e) {
			if (!(controller.signal.aborted || (e instanceof Error && e.name === "AbortError"))) {
				errorText = e instanceof Error ? e.message : String(e)
			}
		} finally {
			busy = false
			controller = null
			m.redraw()
		}
	}

	const placeholder = scope === "mail" ? "e.g., PDF invoices from Hetzner last quarter" : "e.g., Architecture notes modified in December"

	dialog = Dialog.largeDialog(
		{
			left: [
				{
					label: "cancel_action",
					type: ButtonType.Secondary,
					click: () => {
						controller?.abort()
						dialog.close()
					},
				},
			],
			middle: lang.makeTranslation("aiNlSearch_title", scope === "mail" ? "AI Mail Search" : "AI Drive Search"),
			right: [],
		},
		{
			view: () =>
				m(".flex.flex-column.gap-12.pt-16.pb-16", [
					m(".flex.items-center.gap-8", [
						m(Icon, { icon: Icons.Sparkle, style: { fill: theme.primary } }),
						m("span.b", "Natural-Language Query Builder"),
					]),
					m(
						".small",
						{ style: { color: theme.on_surface_variant } },
						"Only your search text is converted into keywords and date filters. Searching runs 100% locally against your encrypted index.",
					),
					m("input.border-radius-8.plr-12.pt-8.pb-8", {
						type: "text",
						value: nlInput,
						placeholder,
						disabled: busy,
						oninput: (e: InputEvent) => {
							nlInput = (e.target as HTMLInputElement).value
						},
						onkeydown: (e: KeyboardEvent) => {
							if (e.key === "Enter" && !e.shiftKey) {
								e.preventDefault()
								void runSearch()
							}
						},
						style: {
							backgroundColor: theme.surface,
							color: theme.on_surface,
							border: `1px solid ${theme.outline_variant}`,
							fontSize: px(14),
							width: "100%",
						},
					}),
					errorText
						? m(MessageBanner, {
								type: "error",
								translation: lang.makeTranslation("aiNlSearchErr_msg", errorText),
							})
						: null,
					m(".flex.items-center.gap-12", [
						m(PrimaryButton, {
							label: lang.makeTranslation("aiRunLocalSearch_action", busy ? "Building Query..." : "Search Locally"),
							disabled: busy || nlInput.trim().length === 0,
							width: "flex",
							onclick: () => void runSearch(),
						}),
						busy ? progressIcon() : null,
					]),
				]),
		},
	)
	dialog.show()
}
