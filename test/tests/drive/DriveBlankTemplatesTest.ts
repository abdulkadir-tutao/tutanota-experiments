import o from "@tutao/otest"
import JSZip from "jszip"
import { createBlankDriveFile } from "../../../src/applications/drive-app/drive/workspace/DriveBlankTemplates"

o.spec("DriveBlankTemplates", function () {
	o.test("creates empty UTF-8 text file", async function () {
		const file = await createBlankDriveFile("txt")
		o.check(file.name).equals("Untitled.txt")
		o.check(file.mimeType).equals("text/plain")
		o.check(file.data.byteLength).equals(0)
	})

	o.test("creates valid OOXML archives for docx, xlsx, pptx", async function () {
		const docx = await createBlankDriveFile("docx", "Spec.docx")
		const docxZip = await JSZip.loadAsync(docx.data)
		o.check(docx.name).equals("Spec.docx")
		o.check(docxZip.file("[Content_Types].xml") != null).equals(true)
		o.check(docxZip.file("word/document.xml") != null).equals(true)

		const xlsx = await createBlankDriveFile("xlsx")
		const xlsxZip = await JSZip.loadAsync(xlsx.data)
		o.check(xlsxZip.file("[Content_Types].xml") != null).equals(true)
		o.check(xlsxZip.file("xl/workbook.xml") != null).equals(true)
		o.check(xlsxZip.file("xl/worksheets/sheet1.xml") != null).equals(true)

		const pptx = await createBlankDriveFile("pptx")
		const pptxZip = await JSZip.loadAsync(pptx.data)
		o.check(pptxZip.file("[Content_Types].xml") != null).equals(true)
		o.check(pptxZip.file("ppt/presentation.xml") != null).equals(true)
		o.check(pptxZip.file("ppt/slides/slide1.xml") != null).equals(true)
	})

	o.test("creates valid ODF archives for odt, ods, odp", async function () {
		for (const [id, expectedMime] of [
			["odt", "application/vnd.oasis.opendocument.text"],
			["ods", "application/vnd.oasis.opendocument.spreadsheet"],
			["odp", "application/vnd.oasis.opendocument.presentation"],
		] as const) {
			const file = await createBlankDriveFile(id)
			o.check(file.mimeType).equals(expectedMime)
			const zip = await JSZip.loadAsync(file.data)
			const mimeContent = await zip.file("mimetype")!.async("string")
			o.check(mimeContent).equals(expectedMime)
			o.check(zip.file("META-INF/manifest.xml") != null).equals(true)
			o.check(zip.file("content.xml") != null).equals(true)
		}
	})
})
