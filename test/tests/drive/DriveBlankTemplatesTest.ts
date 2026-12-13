import o from "@tutao/otest"
import { unzipSync } from "fflate"
import { createBlankDriveFile } from "../../../src/applications/drive-app/drive/editor/DriveBlankTemplates"
import { docxBytesToSafeHtml } from "../../../src/applications/drive-app/drive/editor/docs/DriveDocCodecs"
import { xlsxBytesToWorkbookData } from "../../../src/applications/drive-app/drive/editor/sheets/DriveSheetCodecs"

o.spec("DriveBlankTemplates", function () {
	o.test("creates minimal blank txt and md templates", function () {
		const txt = createBlankDriveFile("txt")
		o.check(txt.fileName).equals("Untitled.txt")
		o.check(txt.mimeType).equals("text/plain")
		o.check(txt.bytes.byteLength).equals(0)

		const md = createBlankDriveFile("md")
		o.check(md.fileName).equals("Untitled.md")
		o.check(md.mimeType).equals("text/markdown")
		const decoded = new TextDecoder().decode(md.bytes)
		o.check(decoded.includes("Untitled Document")).equals(true)
	})

	o.test("creates valid blank docx template", function () {
		const docx = createBlankDriveFile("docx")
		o.check(docx.fileName).equals("Untitled.docx")
		const entries = unzipSync(docx.bytes)
		o.check(entries["word/document.xml"] != null).equals(true)
		o.check(entries["[Content_Types].xml"] != null).equals(true)

		const parsed = docxBytesToSafeHtml(docx.bytes)
		o.check(parsed.hasComplexFormatting).equals(false)
	})

	o.test("creates valid blank xlsx template", function () {
		const xlsx = createBlankDriveFile("xlsx")
		o.check(xlsx.fileName).equals("Untitled.xlsx")
		const entries = unzipSync(xlsx.bytes)
		o.check(entries["xl/workbook.xml"] != null).equals(true)
		o.check(entries["xl/worksheets/sheet1.xml"] != null).equals(true)

		const wb = xlsxBytesToWorkbookData(xlsx.bytes, xlsx.fileName)
		o.check(wb.sheetOrder.length).equals(1)
	})

	o.test("creates valid blank pptx template", function () {
		const pptx = createBlankDriveFile("pptx")
		o.check(pptx.fileName).equals("Untitled.pptx")
		const entries = unzipSync(pptx.bytes)
		o.check(entries["ppt/presentation.xml"] != null).equals(true)
		o.check(entries["ppt/slides/slide1.xml"] != null).equals(true)
		o.check(entries["ppt/slideLayouts/slideLayout1.xml"] != null).equals(true)
		o.check(entries["ppt/slideMasters/slideMaster1.xml"] != null).equals(true)
		o.check(entries["ppt/theme/theme1.xml"] != null).equals(true)
	})
})
