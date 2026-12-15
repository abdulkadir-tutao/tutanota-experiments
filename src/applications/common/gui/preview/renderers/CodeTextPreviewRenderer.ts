import m, { Children, Component, Vnode } from "mithril"
import { copyToClipboard } from "../../../../../ui/utils/ClipboardUtils.js"
import { parseCsv, ParsedCsv, sortCsvRows } from "../CsvParser.js"
import { PreviewKind } from "../PreviewTypes.js"

export interface CodeTextPreviewRendererAttrs {
	cacheKey: string
	text: string
	kind: PreviewKind
}

export class CodeTextPreviewRenderer implements Component<CodeTextPreviewRendererAttrs> {
	private currentKey: string = ""
	private prettyJson: boolean = true
	private csvTableView: boolean = true
	private wordWrap: boolean = false
	private copied: boolean = false
	private csvSortCol: number | null = null
	private csvSortDir: "asc" | "desc" = "asc"
	private parsedCsv: ParsedCsv | null = null

	oninit(vnode: Vnode<CodeTextPreviewRendererAttrs>) {
		this.resetForKey(vnode.attrs)
	}

	onbeforeupdate(vnode: Vnode<CodeTextPreviewRendererAttrs>) {
		if (vnode.attrs.cacheKey !== this.currentKey) {
			this.resetForKey(vnode.attrs)
		}
	}

	private resetForKey(attrs: CodeTextPreviewRendererAttrs): void {
		this.currentKey = attrs.cacheKey
		this.prettyJson = true
		this.csvTableView = true
		this.copied = false
		this.csvSortCol = null
		this.csvSortDir = "asc"
		this.parsedCsv = attrs.kind === "csv" ? parseCsv(attrs.text) : null
	}

	private getFormattedText(attrs: CodeTextPreviewRendererAttrs): { text: string; jsonError: string | null } {
		if (attrs.kind === "json" && this.prettyJson) {
			try {
				const parsed = JSON.parse(attrs.text)
				return { text: JSON.stringify(parsed, null, 2), jsonError: null }
			} catch (e) {
				return { text: attrs.text, jsonError: e?.message ?? "Invalid JSON" }
			}
		}
		return { text: attrs.text, jsonError: null }
	}

	view({ attrs }: Vnode<CodeTextPreviewRendererAttrs>): Children {
		const { text: displayText, jsonError } = this.getFormattedText(attrs)
		const lines = displayText.split(/\r?\n/)

		return m(".flex.col.flex-grow.overflow-hidden", [
			m(".preview-toolbar", [
				m(".preview-toolbar-group", [
					attrs.kind === "json"
						? m(
								"button.quicklook-btn",
								{
									type: "button",
									onclick: () => {
										this.prettyJson = !this.prettyJson
									},
								},
								this.prettyJson ? "Raw JSON" : "Pretty JSON",
							)
						: null,
					attrs.kind === "csv"
						? m(
								"button.quicklook-btn",
								{
									type: "button",
									onclick: () => {
										this.csvTableView = !this.csvTableView
									},
								},
								this.csvTableView ? "Raw CSV" : "Table View",
							)
						: null,
					attrs.kind !== "csv" || !this.csvTableView
						? m(
								"button.quicklook-btn",
								{
									type: "button",
									onclick: () => {
										this.wordWrap = !this.wordWrap
									},
								},
								this.wordWrap ? "No Wrap" : "Wrap Lines",
							)
						: null,
					jsonError ? m("span.quicklook-meta.ml-8", `Parse warning: ${jsonError}`) : null,
				]),
				m(".preview-toolbar-group", [
					m("span.quicklook-meta.mr-8", `${lines.length} lines`),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								void copyToClipboard(displayText)
								this.copied = true
								setTimeout(() => {
									this.copied = false
									m.redraw()
								}, 1500)
							},
						},
						this.copied ? "Copied" : "Copy",
					),
				]),
			]),
			attrs.kind === "csv" && this.csvTableView && this.parsedCsv != null && this.parsedCsv.headers.length > 0
				? this.renderCsvTable(this.parsedCsv)
				: this.renderMonospaceLines(lines),
		])
	}

	private renderCsvTable(csv: ParsedCsv): Children {
		const rows = this.csvSortCol != null ? sortCsvRows(csv.rows, this.csvSortCol, this.csvSortDir) : csv.rows
		return m(".preview-csv-scroll", [
			csv.truncated ? m(".p-8.quicklook-meta", "Preview truncated to first 5,000 rows.") : null,
			m("table.preview-csv-table", [
				m(
					"thead",
					m(
						"tr",
						csv.headers.map((header, idx) => {
							const indicator = this.csvSortCol === idx ? (this.csvSortDir === "asc" ? " ▲" : " ▼") : ""
							return m(
								"th",
								{
									onclick: () => {
										if (this.csvSortCol === idx) {
											this.csvSortDir = this.csvSortDir === "asc" ? "desc" : "asc"
										} else {
											this.csvSortCol = idx
											this.csvSortDir = "asc"
										}
									},
								},
								`${header}${indicator}`,
							)
						}),
					),
				),
				m(
					"tbody",
					rows.map((row) =>
						m(
							"tr",
							row.map((cell) => m("td", cell)),
						),
					),
				),
			]),
		])
	}

	private renderMonospaceLines(lines: string[]): Children {
		const maxLines = 10000
		const clipped = lines.length > maxLines ? lines.slice(0, maxLines) : lines
		return m(".preview-code-scroll", [
			lines.length > maxLines ? m(".p-8.quicklook-meta", `Showing first ${maxLines} of ${lines.length} lines.`) : null,
			m(
				"table.preview-code-table",
				m(
					"tbody",
					clipped.map((line, idx) =>
						m("tr", [
							m("td.preview-code-ln", String(idx + 1)),
							m("td.preview-code-line", { class: this.wordWrap ? "wrap" : undefined }, line === "" ? " " : line),
						]),
					),
				),
			),
		])
	}
}
