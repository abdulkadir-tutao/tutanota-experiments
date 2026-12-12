import o from "@tutao/otest"
import {
	decodeUtf8DriveContent,
	MCP_DRIVE_MAX_FILE_BYTES,
	validateDriveFileForMcpRead,
	validateDriveFilenameForCreate,
	validateDriveTextContentForCreate,
} from "../../../src/applications/common/mcp/McpDriveFilter.js"

o.spec("McpDriveFilter", function () {
	o("accepts supported UTF-8 text, markdown, CSV, and JSON files under 512 KB", function () {
		o(validateDriveFileForMcpRead({ name: "notes.txt", mimeType: "text/plain; charset=utf-8", size: 1024 })).deepEquals({ ok: true })
		o(validateDriveFileForMcpRead({ name: "README.md", mimeType: "text/markdown", size: 2048 })).deepEquals({ ok: true })
		o(validateDriveFileForMcpRead({ name: "report.csv", mimeType: "text/csv", size: 4096 })).deepEquals({ ok: true })
		o(validateDriveFileForMcpRead({ name: "config.json", mimeType: "application/json", size: MCP_DRIVE_MAX_FILE_BYTES })).deepEquals({ ok: true })
		o(validateDriveFileForMcpRead({ name: "fallback.md", mimeType: "application/octet-stream", size: 512 })).deepEquals({ ok: true })
		o(validateDriveFileForMcpRead({ name: "no-mime.json", mimeType: "", size: 256 })).deepEquals({ ok: true })
	})

	o("rejects files exceeding 512 KB", function () {
		const res = validateDriveFileForMcpRead({
			name: "huge.txt",
			mimeType: "text/plain",
			size: MCP_DRIVE_MAX_FILE_BYTES + 1,
		})
		o(res.ok).equals(false)
		if (!res.ok) {
			o(res.reason.includes(String(MCP_DRIVE_MAX_FILE_BYTES))).equals(true)
		}
	})

	o("rejects unsupported binary and document MIME types", function () {
		for (const file of [
			{ name: "doc.pdf", mimeType: "application/pdf", size: 1024 },
			{ name: "photo.png", mimeType: "image/png", size: 2048 },
			{ name: "archive.zip", mimeType: "application/zip", size: 2048 },
			{ name: "payload.bin", mimeType: "application/octet-stream", size: 128 },
			{ name: "script.exe", mimeType: "", size: 64 },
		]) {
			const res = validateDriveFileForMcpRead(file)
			o(res.ok).equals(false)
		}
	})

	o("decodes valid UTF-8 and rejects NUL bytes or malformed UTF-8", function () {
		const valid = new TextEncoder().encode("Hello Tuta Drive — résumé\nLine 2")
		o(decodeUtf8DriveContent(valid)).deepEquals({ ok: true, text: "Hello Tuta Drive — résumé\nLine 2" })

		const withNul = new Uint8Array([0x41, 0x00, 0x42])
		o(decodeUtf8DriveContent(withNul).ok).equals(false)

		const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd])
		o(decodeUtf8DriveContent(invalidUtf8).ok).equals(false)

		const oversized = new Uint8Array(MCP_DRIVE_MAX_FILE_BYTES + 1)
		oversized.fill(0x61)
		o(decodeUtf8DriveContent(oversized).ok).equals(false)
	})

	o("validates filenames for create_drive_text_file and maps MIME types", function () {
		o(validateDriveFilenameForCreate("meeting-notes.md")).deepEquals({ ok: true, mimeType: "text/markdown" })
		o(validateDriveFilenameForCreate("summary.txt")).deepEquals({ ok: true, mimeType: "text/plain" })
		o(validateDriveFilenameForCreate("data.json")).deepEquals({ ok: true, mimeType: "application/json" })
		o(validateDriveFilenameForCreate("metrics.csv")).deepEquals({ ok: true, mimeType: "text/csv" })

		for (const badName of ["", " leading.txt", "../secret.txt", "sub/file.txt", "sub\\file.md", "bad\x00.txt", "binary.exe", "notes.pdf"]) {
			o(validateDriveFilenameForCreate(badName).ok).equals(false)
		}
	})

	o("validates UTF-8 content size limit for create_drive_text_file", function () {
		const small = validateDriveTextContentForCreate("Hello world")
		o(small.ok).equals(true)

		const tooLarge = validateDriveTextContentForCreate("a".repeat(MCP_DRIVE_MAX_FILE_BYTES + 1))
		o(tooLarge.ok).equals(false)
	})
})
