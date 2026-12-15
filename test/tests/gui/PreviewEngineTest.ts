import o from "@tutao/otest"
import { parseCsv, sortCsvRows } from "../../../src/applications/common/gui/preview/CsvParser.js"
import { PreviewBlobCache } from "../../../src/applications/common/gui/preview/PreviewBlobCache.js"
import { renderSanitizedMarkdownHtml, sanitizeSvgString } from "../../../src/applications/common/gui/preview/PreviewSanitizer.js"

o.spec("Unified Preview Engine", function () {
	o.spec("CsvParser", function () {
		o.test("parses quoted commas, escaped quotes, embedded newlines, and CRLF", function () {
			const csv = 'Name,Notes,Score\r\n"Alice, A.","Line 1\n""Quoted""",42\r\nBob,Plain,7\r\n'
			const parsed = parseCsv(csv)
			o.check(parsed.headers).deepEquals(["Name", "Notes", "Score"])
			o.check(parsed.rows).deepEquals([
				["Alice, A.", 'Line 1\n"Quoted"', "42"],
				["Bob", "Plain", "7"],
			])
		})

		o.test("sorts numeric and string columns ascending and descending", function () {
			const rows = [
				["Bob", "10"],
				["Alice", "2"],
				["Cara", "100"],
			]
			const byNumAsc = sortCsvRows(rows, 1, "asc")
			o.check(byNumAsc.map((r) => r[0])).deepEquals(["Alice", "Bob", "Cara"])

			const byNameDesc = sortCsvRows(rows, 0, "desc")
			o.check(byNameDesc.map((r) => r[0])).deepEquals(["Cara", "Bob", "Alice"])
		})
	})

	o.spec("PreviewBlobCache LRU & URL Revocation", function () {
		o.test("evicts oldest items by count and byte budget and revokes every Object URL", function () {
			let seq = 0
			const created: string[] = []
			const revoked: string[] = []

			const cache = new PreviewBlobCache(10, 2, {
				createObjectURL: () => {
					const url = `blob:preview-${++seq}`
					created.push(url)
					return url
				},
				revokeObjectURL: (url) => {
					revoked.push(url)
				},
			})

			const b4 = new Uint8Array([1, 2, 3, 4])
			const b5 = new Uint8Array([5, 6, 7, 8, 9])
			const b6 = new Uint8Array([1, 2, 3, 4, 5, 6])

			cache.putBytes("k1", b4, "image/png")
			const u1 = cache.getOrCreateObjectUrl("k1", b4, "image/png").url
			cache.putBytes("k2", b5, "image/png")
			const u2 = cache.getOrCreateObjectUrl("k2", b5, "image/png").url

			// Access k1 to make k2 the least recently used
			o.check(cache.getBytes("k1")?.byteLength).equals(4)

			// Inserting k3 (6 bytes): 4 + 5 + 6 > 10, so k2 (oldest) is evicted and u2 revoked
			cache.putBytes("k3", b6, "image/png")
			o.check(cache.has("k2")).equals(false)
			o.check(cache.has("k1")).equals(true)
			o.check(cache.has("k3")).equals(true)
			o.check(revoked).deepEquals([u2])

			// Clear revokes remaining cached URLs
			cache.clear()
			o.check(revoked).deepEquals([u2, u1])
			o.check(cache.size).equals(0)
			o.check(cache.currentBytes).equals(0)
		})

		o.test("tracks and revokes transient URLs for uncached oversized items", function () {
			const revoked: string[] = []
			const cache = new PreviewBlobCache(4, 2, {
				createObjectURL: () => "blob:oversized",
				revokeObjectURL: (url) => revoked.push(url),
			})

			const big = new Uint8Array([1, 2, 3, 4, 5, 6])
			cache.putBytes("big", big, "video/mp4")
			o.check(cache.has("big")).equals(false)

			const res = cache.getOrCreateObjectUrl("big", big, "video/mp4")
			o.check(res.cached).equals(false)
			cache.revokeTransientUrl(res.url)
			o.check(revoked).deepEquals(["blob:oversized"])
		})
	})

	o.spec("PreviewSanitizer XSS Protection", function () {
		o.test("neutralizes script tags, onerror attributes, and javascript: links in Markdown", function () {
			const payload = [
				"# Safe Heading",
				'<script>alert("xss")</script>',
				'<img src=x onerror="alert(1)">',
				"[Click me](javascript:alert(2))",
				"[Legit](https://tuta.com)",
			].join("\n\n")

			const html = renderSanitizedMarkdownHtml(payload)
			o.check(html.toLowerCase().includes("<script")).equals(false)
			o.check(html.toLowerCase().includes("onerror")).equals(false)
			o.check(html.toLowerCase().includes("javascript:")).equals(false)
			o.check(html.includes('href="https://tuta.com"')).equals(true)
		})

		o.test("strips script, foreignObject, onload, and javascript: URIs from SVGs", function () {
			const dirtySvg =
				'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><foreignObject><div>hi</div></foreignObject><a xlink:href="javascript:alert(3)"><circle cx="10" cy="10" r="5" onclick="alert(4)"/></a></svg>'
			const cleanSvg = sanitizeSvgString(dirtySvg)

			o.check(cleanSvg.toLowerCase().includes("<script")).equals(false)
			o.check(cleanSvg.toLowerCase().includes("<foreignobject")).equals(false)
			o.check(cleanSvg.toLowerCase().includes("onload")).equals(false)
			o.check(cleanSvg.toLowerCase().includes("onclick")).equals(false)
			o.check(cleanSvg.toLowerCase().includes("javascript:")).equals(false)
			o.check(cleanSvg.includes("<circle")).equals(true)
		})
	})
})
