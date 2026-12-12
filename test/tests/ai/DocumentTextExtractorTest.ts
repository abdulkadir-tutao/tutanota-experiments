import o from "@tutao/otest"
import pako from "pako"
import {
	extractDocumentText,
	isSupportedDocumentForTextExtraction,
	MAX_DOCUMENT_EXTRACT_BYTES,
	MAX_EXTRACTED_TEXT_CHARS,
} from "../../../src/applications/common/ai/DocumentTextExtractor.js"

function encodeUtf8(text: string): Uint8Array {
	return new TextEncoder().encode(text)
}

async function makeDocxBytes(documentXml: string): Promise<Uint8Array> {
	const jsZip = await import("jszip")
	const zip = new jsZip.default()
	zip.file("word/document.xml", documentXml)
	return new Uint8Array(await zip.generateAsync({ type: "uint8array" }))
}

async function makeXlsxBytes(sharedStringsXml: string, sheet1Xml: string): Promise<Uint8Array> {
	const jsZip = await import("jszip")
	const zip = new jsZip.default()
	zip.file("xl/sharedStrings.xml", sharedStringsXml)
	zip.file("xl/worksheets/sheet1.xml", sheet1Xml)
	return new Uint8Array(await zip.generateAsync({ type: "uint8array" }))
}

function makeUncompressedPdfBytes(streamBody: string): Uint8Array {
	const pdf = `%PDF-1.4
1 0 obj
<< /Length ${streamBody.length} >>
stream
${streamBody}
endstream
endobj
%%EOF`
	return encodeUtf8(pdf)
}

function makeFlatePdfBytes(streamBody: string): Uint8Array {
	const compressed = pako.deflate(encodeUtf8(streamBody))
	const prefix = encodeUtf8(`%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`)
	const suffix = encodeUtf8("\nendstream\nendobj\n%%EOF")
	const out = new Uint8Array(prefix.length + compressed.length + suffix.length)
	out.set(prefix, 0)
	out.set(compressed, prefix.length)
	out.set(suffix, prefix.length + compressed.length)
	return out
}

o.spec("DocumentTextExtractor", function () {
	o("detects supported formats", function () {
		o(isSupportedDocumentForTextExtraction("notes.md")).equals(true)
		o(isSupportedDocumentForTextExtraction("report.pdf")).equals(true)
		o(isSupportedDocumentForTextExtraction("proposal.docx")).equals(true)
		o(isSupportedDocumentForTextExtraction("budget.xlsx")).equals(true)
		o(isSupportedDocumentForTextExtraction("photo.png", "image/png")).equals(false)
		o(isSupportedDocumentForTextExtraction("archive.zip", "application/zip")).equals(false)
	})

	o("extracts plain UTF-8 text and caps output at 64 KB with [Truncated] marker", async function () {
		const small = await extractDocumentText(encodeUtf8("Hello\r\nWorld\n\n\nNext line"), "note.md", "text/markdown")
		o(small.ok).equals(true)
		if (small.ok) {
			o(small.format).equals("plain")
			o(small.truncated).equals(false)
			o(small.text).equals("Hello\nWorld\n\nNext line")
		}

		const oversizedText = "A".repeat(MAX_EXTRACTED_TEXT_CHARS + 500)
		const capped = await extractDocumentText(encodeUtf8(oversizedText), "huge.txt", "text/plain")
		o(capped.ok).equals(true)
		if (capped.ok) {
			o(capped.truncated).equals(true)
			o(capped.text.length <= MAX_EXTRACTED_TEXT_CHARS).equals(true)
			o(capped.text.endsWith("[Truncated]")).equals(true)
		}
	})

	o("rejects raw files larger than 10 MB", async function () {
		const tooLarge = new Uint8Array(MAX_DOCUMENT_EXTRACT_BYTES + 1)
		const res = await extractDocumentText(tooLarge, "giant.pdf", "application/pdf")
		o(res.ok).equals(false)
		if (!res.ok) {
			o(res.code).equals("too_large")
		}
	})

	o("extracts DOCX paragraphs and decodes XML entities", async function () {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document><w:body>
  <w:p><w:r><w:t>Hello &amp; Welcome</w:t></w:r></w:p>
  <w:p><w:r><w:t>Q4 Plan &lt;Draft&gt;</w:t></w:r></w:p>
</w:body></w:document>`
		const docxBytes = await makeDocxBytes(xml)
		const res = await extractDocumentText(docxBytes, "plan.docx")
		o(res.ok).equals(true)
		if (res.ok) {
			o(res.format).equals("docx")
			o(res.text.includes("Hello & Welcome")).equals(true)
			o(res.text.includes("Q4 Plan <Draft>")).equals(true)
		}
	})

	o("extracts XLSX sharedStrings and numeric/inline cells", async function () {
		const ss = `<sst><si><t>Item</t></si><si><t>Cost</t></si><si><t>Laptop</t></si></sst>`
		const sheet = `<worksheet><sheetData>
			<row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row>
			<row><c t="s"><v>2</v></c><c><v>1299</v></c></row>
		</sheetData></worksheet>`
		const xlsxBytes = await makeXlsxBytes(ss, sheet)
		const res = await extractDocumentText(xlsxBytes, "budget.xlsx")
		o(res.ok).equals(true)
		if (res.ok) {
			o(res.format).equals("xlsx")
			o(res.text.includes("Item\tCost")).equals(true)
			o(res.text.includes("Laptop\t1299")).equals(true)
		}
	})

	o("extracts text from uncompressed and FlateDecode PDFs", async function () {
		const rawPdf = makeUncompressedPdfBytes("BT\n/F1 12 Tf\n(Hello PDF \\(World\\)) Tj\n[(Part ) -250 (Two)] TJ\nET")
		const res1 = await extractDocumentText(rawPdf, "doc.pdf")
		o(res1.ok).equals(true)
		if (res1.ok) {
			o(res1.format).equals("pdf")
			o(res1.text.includes("Hello PDF (World)")).equals(true)
			o(res1.text.includes("Part Two")).equals(true)
		}

		const flatePdf = makeFlatePdfBytes("BT\n(Compressed Flate Content) Tj\nET")
		const res2 = await extractDocumentText(flatePdf, "compressed.pdf")
		o(res2.ok).equals(true)
		if (res2.ok) {
			o(res2.format).equals("pdf")
			o(res2.text.includes("Compressed Flate Content")).equals(true)
		}
	})

	o("returns structured encrypted and unsupported errors", async function () {
		const encryptedPdf = encodeUtf8("%PDF-1.7\n1 0 obj\n<< /Encrypt 2 0 R >>\nendobj")
		const pdfRes = await extractDocumentText(encryptedPdf, "locked.pdf")
		o(pdfRes.ok).equals(false)
		if (!pdfRes.ok) {
			o(pdfRes.code).equals("encrypted")
		}

		const ole2EncryptedDocx = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00])
		const docxRes = await extractDocumentText(ole2EncryptedDocx, "locked.docx")
		o(docxRes.ok).equals(false)
		if (!docxRes.ok) {
			o(docxRes.code).equals("encrypted")
		}

		const unsupported = await extractDocumentText(new Uint8Array([1, 2, 3, 4]), "binary.exe")
		o(unsupported.ok).equals(false)
		if (!unsupported.ok) {
			o(unsupported.code).equals("unsupported")
		}
	})
})
