import o from "@tutao/otest"
import { zipSync } from "fflate"
import {
	decodeDocument,
	docxBytesToSafeHtml,
	encodeDocument,
	htmlToDocxBytes,
	htmlToMarkdown,
	markdownToSafeHtml,
	sanitizeDocHtml,
} from "../../../src/applications/drive-app/drive/editor/docs/DriveDocCodecs"

o.spec("DriveDocCodecs", function () {
	o.test("sanitizes dangerous HTML and javascript URLs", function () {
		const dirty = `<h1>Hello</h1><script>alert(1)</script><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">bad</a><a href="https://tuta.com">good</a><iframe src="https://evil.com"></iframe>`
		const clean = sanitizeDocHtml(dirty)
		o.check(clean.includes("<script")).equals(false)
		o.check(clean.includes("onerror")).equals(false)
		o.check(clean.includes("javascript:")).equals(false)
		o.check(clean.includes("<iframe")).equals(false)
		o.check(clean.includes("https://tuta.com")).equals(true)
	})

	o.test("markdown <-> html round-trip preserves headings, lists, checklists, and tables", function () {
		const md = [
			"# Heading 1",
			"",
			"Paragraph with **bold**, *italic*, and [link](https://tuta.com).",
			"",
			"- [x] Done task",
			"- [ ] Open task",
			"",
			"| Name | Score |",
			"| --- | --- |",
			"| Alice | 10 |",
		].join("\n")

		const html = markdownToSafeHtml(md)
		o.check(html.includes("<h1>Heading 1</h1>")).equals(true)
		o.check(html.includes("<strong>bold</strong>")).equals(true)
		o.check(html.includes(`data-type="taskList"`)).equals(true)
		o.check(html.includes("<table>")).equals(true)

		const roundTripped = htmlToMarkdown(html)
		o.check(roundTripped.includes("# Heading 1")).equals(true)
		o.check(roundTripped.includes("**bold**")).equals(true)
		o.check(roundTripped.includes("- [x] Done task")).equals(true)
		o.check(roundTripped.includes("- [ ] Open task")).equals(true)
		o.check(roundTripped.includes("| Alice | 10 |")).equals(true)
	})

	o.test("docx export -> import round-trip preserves structure and detects complex formatting", function () {
		const html = `<h1>Project Plan</h1><p>This is <strong>bold</strong> and <em>italic</em>.</p><ul><li><p>First</p></li><li><p>Second</p></li></ul><table><tbody><tr><td><p>A1</p></td><td><p>B1</p></td></tr></tbody></table>`
		const bytes = htmlToDocxBytes(html)
		const decoded = docxBytesToSafeHtml(bytes)
		o.check(decoded.hasComplexFormatting).equals(false)
		o.check(decoded.html.includes("Project Plan")).equals(true)
		o.check(decoded.html.includes("<strong>bold</strong>")).equals(true)
		o.check(decoded.html.includes("<em>italic</em>")).equals(true)
		o.check(decoded.html.includes("First")).equals(true)
		o.check(decoded.html.includes("A1")).equals(true)

		// Complex docx with header XML triggers banner flag
		const complexZip = zipSync({
			"word/document.xml": new TextEncoder().encode(
				`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Body</w:t></w:r></w:p></w:body></w:document>`,
			),
			"word/header1.xml": new TextEncoder().encode(`<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`),
		})
		const complexDecoded = decodeDocument(complexZip, ".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
		o.check(complexDecoded.hasComplexFormatting).equals(true)
		o.check(complexDecoded.html.includes("Body")).equals(true)

		const encodedMd = encodeDocument("<p>Hello</p>", "md")
		o.check(new TextDecoder().decode(encodedMd).trim()).equals("Hello")
	})
})
