import o from "@tutao/otest"
import { CellValueType, IWorkbookData, LocaleType } from "@univerjs/core"
import {
	columnIndexToLetters,
	columnLettersToIndex,
	csvBytesToWorkbookData,
	workbookDataToCsvBytes,
	workbookDataToXlsxBytes,
	xlsxBytesToWorkbookData,
} from "../../../src/applications/drive-app/drive/editor/sheets/DriveSheetCodecs"

o.spec("DriveSheetCodecs", function () {
	o.test("converts column indices and letters accurately", function () {
		o.check(columnIndexToLetters(0)).equals("A")
		o.check(columnIndexToLetters(25)).equals("Z")
		o.check(columnIndexToLetters(26)).equals("AA")
		o.check(columnLettersToIndex("A")).equals(0)
		o.check(columnLettersToIndex("AA")).equals(26)
	})

	o.test("csv parse and serialize handles quotes, numbers, booleans, and formulas", function () {
		const csv = `Name,Amount,Note\r\n"Smith, Ada",42,"Line 1"\r\nTotal,=SUM(B2:B2),TRUE`
		const wb = csvBytesToWorkbookData(new TextEncoder().encode(csv), "budget.csv")
		const sheet = wb.sheets[wb.sheetOrder[0]]
		o.check(sheet.cellData?.[1]?.[0]?.v).equals("Smith, Ada")
		o.check(sheet.cellData?.[1]?.[1]?.v).equals(42)
		o.check(sheet.cellData?.[1]?.[1]?.t).equals(CellValueType.NUMBER)
		o.check(sheet.cellData?.[2]?.[1]?.f).equals("=SUM(B2:B2)")
		o.check(sheet.cellData?.[2]?.[2]?.v).equals(1)
		o.check(sheet.cellData?.[2]?.[2]?.t).equals(CellValueType.BOOLEAN)

		const exported = new TextDecoder().decode(workbookDataToCsvBytes(wb))
		o.check(exported.includes(`"Smith, Ada",42,Line 1`)).equals(true)
		o.check(exported.includes(`Total,=SUM(B2:B2),TRUE`)).equals(true)
	})

	o.test("xlsx round-trip preserves sheets, cell types, formulas, and merged cells", function () {
		const workbook: IWorkbookData = {
			id: "wb-1",
			name: "Report.xlsx",
			appVersion: "0.1.0",
			locale: LocaleType.EN_US,
			styles: {},
			sheetOrder: ["sheet-1", "sheet-2"],
			sheets: {
				"sheet-1": {
					id: "sheet-1",
					name: "Summary",
					rowCount: 100,
					columnCount: 26,
					mergeData: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }],
					cellData: {
						0: {
							0: { v: "Quarter 1", t: CellValueType.STRING },
						},
						1: {
							0: { v: 10, t: CellValueType.NUMBER },
							1: { v: 25, t: CellValueType.NUMBER },
						},
						2: {
							0: { f: "=SUM(A2:B2)", v: 35, t: CellValueType.NUMBER },
							1: { v: 1, t: CellValueType.BOOLEAN },
						},
					},
				},
				"sheet-2": {
					id: "sheet-2",
					name: "Notes",
					rowCount: 100,
					columnCount: 26,
					cellData: {
						0: {
							0: { v: "Second sheet", t: CellValueType.STRING },
						},
					},
				},
			},
		}

		const xlsxBytes = workbookDataToXlsxBytes(workbook)
		const parsed = xlsxBytesToWorkbookData(xlsxBytes, "Report.xlsx")

		o.check(parsed.sheetOrder.length).equals(2)
		const s1 = parsed.sheets[parsed.sheetOrder[0]]
		const s2 = parsed.sheets[parsed.sheetOrder[1]]
		o.check(s1.name).equals("Summary")
		o.check(s2.name).equals("Notes")
		o.check(s1.cellData?.[0]?.[0]?.v).equals("Quarter 1")
		o.check(s1.cellData?.[1]?.[0]?.v).equals(10)
		o.check(s1.cellData?.[1]?.[1]?.v).equals(25)
		o.check(s1.cellData?.[2]?.[0]?.f).equals("=SUM(A2:B2)")
		o.check(s1.cellData?.[2]?.[0]?.v).equals(35)
		o.check(s1.cellData?.[2]?.[1]?.v).equals(1)
		o.check(s1.cellData?.[2]?.[1]?.t).equals(CellValueType.BOOLEAN)
		o.check(s1.mergeData).deepEquals([{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }])
		o.check(s2.cellData?.[0]?.[0]?.v).equals("Second sheet")
	})
})
