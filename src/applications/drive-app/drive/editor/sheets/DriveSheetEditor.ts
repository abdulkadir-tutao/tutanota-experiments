import m, { Children, ClassComponent, Vnode, VnodeDOM } from "mithril"
import { CommandType, ICommandService, IWorkbookData, LocaleType, mergeLocales, ThemeService, Univer, UniverInstanceType, Workbook } from "@univerjs/core"
import { UniverRenderEnginePlugin } from "@univerjs/engine-render"
import { UniverFormulaEnginePlugin } from "@univerjs/engine-formula"
import { UniverUIPlugin } from "@univerjs/ui"
import { UniverDocsPlugin } from "@univerjs/docs"
import { UniverDocsUIPlugin } from "@univerjs/docs-ui"
import { UniverSheetsPlugin } from "@univerjs/sheets"
import { UniverSheetsUIPlugin } from "@univerjs/sheets-ui"
import { UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula"
import { UniverSheetsFormulaUIPlugin } from "@univerjs/sheets-formula-ui"
import { UniverSheetsNumfmtPlugin } from "@univerjs/sheets-numfmt"
import { UniverSheetsNumfmtUIPlugin } from "@univerjs/sheets-numfmt-ui"

import DesignEnUS from "@univerjs/design/locale/en-US"
import UIEnUS from "@univerjs/ui/locale/en-US"
import DocsUIEnUS from "@univerjs/docs-ui/locale/en-US"
import SheetsEnUS from "@univerjs/sheets/locale/en-US"
import SheetsUIEnUS from "@univerjs/sheets-ui/locale/en-US"
import SheetsFormulaUIEnUS from "@univerjs/sheets-formula-ui/locale/en-US"
import SheetsNumfmtUIEnUS from "@univerjs/sheets-numfmt-ui/locale/en-US"

import "@univerjs/design/lib/index.css"
import "@univerjs/ui/lib/index.css"
import "@univerjs/docs-ui/lib/index.css"
import "@univerjs/sheets-ui/lib/index.css"
import "@univerjs/sheets-formula-ui/lib/index.css"
import "@univerjs/sheets-numfmt-ui/lib/index.css"

import { isDarkTheme, theme } from "../../../../../ui/theme"
import { DriveEditorMountProps } from "../DriveEditorTypes"
import { decodeSheet, encodeSheet, SheetFileFormat } from "./DriveSheetCodecs"

export class DriveSheetEditor implements ClassComponent<DriveEditorMountProps> {
	private univer: Univer | null = null
	private workbook: Workbook | null = null
	private format: SheetFileFormat = "xlsx"
	private commandDisposable: { dispose(): void } | null = null

	oncreate({ dom, attrs }: VnodeDOM<DriveEditorMountProps>): void {
		try {
			const { workbook: workbookData, format } = decodeSheet(attrs.bytes, attrs.extension, attrs.mimeType, attrs.fileName)
			this.format = format

			const hostEl = (dom as HTMLElement).querySelector("[data-univer-host]") as HTMLElement | null
			if (hostEl == null) {
				throw new Error("Missing Univer Sheets host container")
			}

			const univer = new Univer({
				locale: LocaleType.EN_US,
				locales: {
					[LocaleType.EN_US]: mergeLocales(DesignEnUS, UIEnUS, DocsUIEnUS, SheetsEnUS, SheetsUIEnUS, SheetsFormulaUIEnUS, SheetsNumfmtUIEnUS),
				},
				darkMode: isDarkTheme(),
			})

			univer.registerPlugin(UniverRenderEnginePlugin)
			univer.registerPlugin(UniverFormulaEnginePlugin)
			univer.registerPlugin(UniverUIPlugin, {
				container: hostEl,
			})
			univer.registerPlugin(UniverDocsPlugin)
			univer.registerPlugin(UniverDocsUIPlugin)
			univer.registerPlugin(UniverSheetsPlugin)
			univer.registerPlugin(UniverSheetsUIPlugin)
			univer.registerPlugin(UniverSheetsFormulaPlugin)
			univer.registerPlugin(UniverSheetsFormulaUIPlugin)
			univer.registerPlugin(UniverSheetsNumfmtPlugin)
			univer.registerPlugin(UniverSheetsNumfmtUIPlugin)

			this.univer = univer
			this.workbook = univer.createUnit<IWorkbookData, Workbook>(UniverInstanceType.UNIVER_SHEET, workbookData)

			const injector = univer.__getInjector()
			const commandService = injector.get(ICommandService)
			let initialSettled = false
			setTimeout(() => {
				initialSettled = true
			}, 250)

			this.commandDisposable = commandService.onCommandExecuted((command) => {
				if (!initialSettled) return
				if (command.type === CommandType.MUTATION && command.id.startsWith("sheet.mutation.")) {
					attrs.onDirtyChange(true)
				}
			})

			attrs.onRegisterHandle({
				serialize: async () => {
					const wb = this.workbook
					if (wb == null) {
						throw new Error("Spreadsheet is not initialized")
					}
					return encodeSheet(wb.save(), this.format)
				},
				dispose: () => this.disposeUniver(),
				onThemeChange: () => {
					try {
						this.univer?.__getInjector().get(ThemeService).setDarkMode(isDarkTheme())
					} catch {
						// ignore theme sync errors if already disposed
					}
				},
			})
		} catch (e) {
			this.disposeUniver()
			attrs.onFatalError(e)
		}
	}

	onremove(): void {
		this.disposeUniver()
	}

	private disposeUniver(): void {
		const cmd = this.commandDisposable
		this.commandDisposable = null
		if (cmd != null) {
			try {
				cmd.dispose()
			} catch {
				// never block teardown
			}
		}

		const instance = this.univer
		this.univer = null
		this.workbook = null
		if (instance != null) {
			try {
				instance.dispose()
			} catch {
				// never block teardown
			}
		}
	}

	view(): Children {
		return m(
			"div",
			{
				style: {
					flex: "1",
					minHeight: "0",
					width: "100%",
					height: "100%",
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
					background: theme.surface_container,
				},
			},
			m("div", {
				"data-univer-host": "true",
				style: {
					flex: "1",
					minHeight: "0",
					width: "100%",
					height: "100%",
					position: "relative",
					isolation: "isolate",
				},
			}),
		)
	}
}
