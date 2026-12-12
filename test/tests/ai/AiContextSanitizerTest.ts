import o from "@tutao/otest"
import { extractLatestQuotedHtml, htmlToCleanPlainText, plainTextToEditorHtml } from "../../../src/applications/common/ai/AiContextSanitizer.js"

o.spec("AiContextSanitizer", function () {
	o.spec("htmlToCleanPlainText", function () {
		o.test("strips Tuta signatures, third-party signatures, scripts, and collapsed quotes", function () {
			const html = [
				"<div>Hello team,</div>",
				"<div>Please review the attached notes.</div>",
				'<div data-tuta-email-signature="Default">Best,<br>Alice</div>',
				'<div class="gmail_signature">-- Gmail Sig</div>',
				'<div tuta-collapsed-quote="true">Collapsed</div>',
				"<script>alert('xss')</script>",
			].join("")

			const cleaned = htmlToCleanPlainText(html)
			o.check(cleaned).equals("Hello team,\nPlease review the attached notes.")
		})

		o.test("strips deep nested blockquotes and >> plain-text quote lines", function () {
			const html = [
				'<blockquote class="tutanota_quote">',
				"<div>Latest message from Bob</div>",
				'<blockquote class="tutanota_quote"><div>Older nested message from Carol</div></blockquote>',
				"<div>&gt;&gt; Deep plain text quote</div>",
				"</blockquote>",
			].join("")

			const cleaned = htmlToCleanPlainText(html)
			o.check(cleaned.includes("Latest message from Bob")).equals(true)
			o.check(cleaned.includes("Older nested message from Carol")).equals(false)
			o.check(cleaned.includes("Deep plain text quote")).equals(false)
		})

		o.test("strips trailing RFC 3676 plain-text signature delimiter", function () {
			const html = "<div>Let us meet at 3 PM.<br>-- <br>Sent from my phone</div>"
			const cleaned = htmlToCleanPlainText(html)
			o.check(cleaned).equals("Let us meet at 3 PM.")
		})

		o.test("caps output length to configured maximum", function () {
			const longText = "a".repeat(5000)
			const cleaned = htmlToCleanPlainText(`<div>${longText}</div>`, 100)
			o.check(cleaned.length).equals(100)
			o.check(cleaned.endsWith("…")).equals(true)
		})
	})

	o.spec("extractLatestQuotedHtml", function () {
		o.test("extracts latest quote info line and top-level quote without nested quotes or signatures", function () {
			const bodyHtml = [
				"<div><br></div>",
				'<div data-tuta-email-signature="Work">Regards, Alice</div>',
				'<div data-tuta-quote-info-line="true">On Dec 12, Bob wrote:</div>',
				'<blockquote class="tutanota_quote">',
				"<div>Can we move the call to Friday?</div>",
				'<blockquote class="tutanota_quote"><div>Earlier thread</div></blockquote>',
				"</blockquote>",
			].join("")

			const quotedHtml = extractLatestQuotedHtml(bodyHtml)
			o.check(quotedHtml != null).equals(true)
			const plain = htmlToCleanPlainText(quotedHtml!)
			o.check(plain.includes("On Dec 12, Bob wrote:")).equals(true)
			o.check(plain.includes("Can we move the call to Friday?")).equals(true)
			o.check(plain.includes("Earlier thread")).equals(false)
			o.check(plain.includes("Regards, Alice")).equals(false)
		})

		o.test("returns null when no quoted content exists", function () {
			o.check(extractLatestQuotedHtml("<div>Just a fresh draft</div>")).equals(null)
		})
	})

	o.spec("plainTextToEditorHtml", function () {
		o.test("escapes HTML special characters and converts newlines cleanly", function () {
			o.check(plainTextToEditorHtml('Hello <Alice> & "Bob"')).equals("Hello &lt;Alice&gt; &amp; &quot;Bob&quot;")
			o.check(plainTextToEditorHtml("Line 1\nLine 2")).equals("Line 1<br>Line 2")
			o.check(plainTextToEditorHtml("Para 1\r\n\r\nPara 2\nLine B")).equals("<div>Para 1</div><div><br></div><div>Para 2<br>Line B</div>")
			o.check(plainTextToEditorHtml("")).equals("")
		})
	})
})
