import o from "@tutao/otest"
import { stringToUtf8Uint8Array } from "../../../../../src/platform-kit/utils"
import {
	extractTextFromFile,
	isEligibleTextFile,
	isWithinFileSizeLimit,
	MAX_EXTRACTED_TEXT_LENGTH_DESKTOP,
	MAX_EXTRACTED_TEXT_LENGTH_MOBILE,
	MAX_FILE_SIZE_BYTES_DESKTOP,
	MAX_FILE_SIZE_BYTES_MOBILE,
	UnparseableFileContentError,
} from "../../../../../src/applications/common/api/worker/search/TextFileExtractor.js"

o.spec("TextFileExtractor", () => {
	o.spec("MIME and extension eligibility", () => {
		o.test("accepts supported MIME types including charset parameters", () => {
			o.check(isEligibleTextFile("notes.bin", "text/plain; charset=utf-8")).equals(true)
			o.check(isEligibleTextFile("readme", "text/markdown")).equals(true)
			o.check(isEligibleTextFile("data", "text/csv")).equals(true)
			o.check(isEligibleTextFile("page", "text/html")).equals(true)
			o.check(isEligibleTextFile("payload", "application/json; charset=UTF-8")).equals(true)
			o.check(isEligibleTextFile("config", "application/xml")).equals(true)
			o.check(isEligibleTextFile("feed", "text/xml")).equals(true)
		})

		o.test("accepts supported extensions when MIME is absent or generic", () => {
			for (const ext of [".txt", ".md", ".csv", ".json", ".xml", ".html", ".log", ".yaml", ".yml"]) {
				o.check(isEligibleTextFile(`file${ext}`, null)).equals(true)
				o.check(isEligibleTextFile(`FILE${ext.toUpperCase()}`, "application/octet-stream")).equals(true)
			}
		})

		o.test("rejects binary MIME types even with text extension and rejects unsupported extensions", () => {
			o.check(isEligibleTextFile("fake.txt", "application/pdf")).equals(false)
			o.check(isEligibleTextFile("image.txt", "image/png")).equals(false)
			o.check(isEligibleTextFile("archive.zip", "application/zip")).equals(false)
			o.check(isEligibleTextFile("binary.exe", null)).equals(false)
		})
	})

	o.spec("file size cutoffs", () => {
		o.test("enforces 2 MB mobile cutoff and 5 MB desktop cutoff", () => {
			o.check(isWithinFileSizeLimit(MAX_FILE_SIZE_BYTES_MOBILE, true)).equals(true)
			o.check(isWithinFileSizeLimit(MAX_FILE_SIZE_BYTES_MOBILE + 1, true)).equals(false)
			o.check(isWithinFileSizeLimit(MAX_FILE_SIZE_BYTES_DESKTOP, false)).equals(true)
			o.check(isWithinFileSizeLimit(MAX_FILE_SIZE_BYTES_DESKTOP + 1, false)).equals(false)
		})
	})

	o.spec("extraction and normalization", () => {
		o.test("decodes UTF-8 with BOM removal and tolerates invalid byte sequences (fatal: false)", () => {
			const bomPlusUtf8 = new Uint8Array([0xef, 0xbb, 0xbf, ...stringToUtf8Uint8Array("Hello Café "), 0xff, 0xfe, ...stringToUtf8Uint8Array(" World")])
			const result = extractTextFromFile(bomPlusUtf8, "note.txt", "text/plain", false)
			o.check(result.text.startsWith("Hello Café")).equals(true)
			o.check(result.text.endsWith("World")).equals(true)
			o.check(result.text.includes("\uFFFD")).equals(true)
			o.check(result.truncated).equals(false)
		})

		o.test("strips script, style, comments, tags, and unwraps CDATA for HTML/XML", () => {
			const html = `
				<html>
					<head>
						<style>.hidden { color: red; }</style>
						<script>const secretScriptToken = "doNotIndex";</script>
					</head>
					<body>
						<!-- hidden html comment -->
						<h1>Quarterly &amp; Annual Report</h1>
						<p>Revenue   grew   by &lt;15%&gt;.</p>
					</body>
				</html>
			`
			const result = extractTextFromFile(stringToUtf8Uint8Array(html), "report.html", "text/html", false)
			o.check(result.text).equals("Quarterly & Annual Report Revenue grew by <15%>.")
			o.check(result.text.includes("doNotIndex")).equals(false)
			o.check(result.text.includes("color: red")).equals(false)
			o.check(result.text.includes("hidden html comment")).equals(false)

			const xml = `<root><item><![CDATA[inner payload]]></item></root>`
			const xmlRes = extractTextFromFile(stringToUtf8Uint8Array(xml), "data.xml", "application/xml", false)
			o.check(xmlRes.text).equals("inner payload")
		})

		o.test("normalizes whitespace and caps extracted text length for mobile (100 KB) vs desktop (250 KB)", () => {
			const largeText = "a".repeat(MAX_EXTRACTED_TEXT_LENGTH_DESKTOP + 5000)
			const bytes = stringToUtf8Uint8Array(largeText)

			const mobileResult = extractTextFromFile(bytes, "big.log", "text/plain", true)
			o.check(mobileResult.truncated).equals(true)
			o.check(mobileResult.text.length).equals(MAX_EXTRACTED_TEXT_LENGTH_MOBILE)

			const desktopResult = extractTextFromFile(bytes, "big.log", "text/plain", false)
			o.check(desktopResult.truncated).equals(true)
			o.check(desktopResult.text.length).equals(MAX_EXTRACTED_TEXT_LENGTH_DESKTOP)
		})

		o.test("throws UnparseableFileContentError on binary NUL bytes", () => {
			const binary = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x14])
			let thrown: unknown = null
			try {
				extractTextFromFile(binary, "corrupt.txt", "text/plain", false)
			} catch (e) {
				thrown = e
			}
			o.check(thrown instanceof UnparseableFileContentError).equals(true)
		})
	})
})
