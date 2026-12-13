import o from "@tutao/otest"
import { MAX_EDITABLE_TEXT_BYTES, resolveDriveEditor } from "../../../src/applications/drive-app/drive/workspace/DriveEditorRegistry"

o.spec("DriveEditorRegistry", function () {
	o.test("routes native images by MIME and case-insensitive extension", function () {
		for (const [mime, name, badge] of [
			["image/png", "photo.png", "PNG"],
			["image/jpeg", "photo.JPG", "JPEG"],
			["image/jpeg", "photo.jpeg", "JPEG"],
			["image/webp", "graphic.WebP", "WebP"],
			["image/gif", "anim.GIF", "GIF"],
			["image/svg+xml", "logo.svg", "SVG"],
		]) {
			const res = resolveDriveEditor(mime, name)
			o.check(res).notEquals(null)
			o.check(res!.kind).equals("image")
			o.check(res!.editable).equals(false)
			o.check(res!.badgeLabel).equals(badge)
		}
	})

	o.test("routes PDF, audio, and video natively", function () {
		const pdf = resolveDriveEditor("application/pdf", "Statement.PDF")
		o.check(pdf?.kind).equals("pdf")
		o.check(pdf?.editable).equals(false)

		for (const [mime, name] of [
			["audio/mpeg", "song.mp3"],
			["audio/wav", "clip.WAV"],
			["audio/ogg", "voice.ogg"],
		]) {
			const audio = resolveDriveEditor(mime, name)
			o.check(audio?.kind).equals("audio")
			o.check(audio?.editable).equals(false)
		}

		for (const [mime, name] of [
			["video/mp4", "movie.mp4"],
			["video/webm", "clip.WebM"],
		]) {
			const video = resolveDriveEditor(mime, name)
			o.check(video?.kind).equals("video")
			o.check(video?.editable).equals(false)
		}
	})

	o.test("routes plain text and code formats", function () {
		for (const [mime, name, badge] of [
			["text/plain", "notes.txt", "TXT"],
			["text/markdown", "README.MD", "MD"],
			["application/json", "config.json", "JSON"],
			["text/plain", "server.log", "LOG"],
			["text/yaml", "pipeline.yaml", "YAML"],
			["application/x-yaml", "docker.YML", "YAML"],
		]) {
			const res = resolveDriveEditor(mime, name)
			o.check(res).notEquals(null)
			o.check(res!.kind).equals("text")
			o.check(res!.editable).equals(true)
			o.check(res!.badgeLabel).equals(badge)
		}
	})

	o.test("routes ZetaOffice document, spreadsheet, and presentation formats", function () {
		for (const [mime, name, category] of [
			["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "report.docx", "writer"],
			["application/vnd.oasis.opendocument.text", "letter.ODT", "writer"],
			["application/rtf", "memo.rtf", "writer"],
			["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "budget.xlsx", "calc"],
			["application/vnd.oasis.opendocument.spreadsheet", "sheet.ods", "calc"],
			["text/csv", "export.CSV", "calc"],
			["application/vnd.openxmlformats-officedocument.presentationml.presentation", "deck.pptx", "impress"],
			["application/vnd.oasis.opendocument.presentation", "slides.odp", "impress"],
		] as const) {
			const res = resolveDriveEditor(mime, name)
			o.check(res).notEquals(null)
			o.check(res!.kind).equals("office")
			o.check(res!.editable).equals(true)
			o.check(res!.officeCategory).equals(category)
		}
	})

	o.test("falls back to case-insensitive extension when MIME is application/octet-stream or empty", function () {
		o.check(resolveDriveEditor("application/octet-stream", "Quarterly.DOCX")?.kind).equals("office")
		o.check(resolveDriveEditor("", "diagram.SVG")?.kind).equals("image")
		o.check(resolveDriveEditor(null, "manual.PdF")?.kind).equals("pdf")
		o.check(resolveDriveEditor("binary/octet-stream", "data.YAML")?.kind).equals("text")
		o.check(resolveDriveEditor("text/plain; charset=utf-8", "table.csv")?.kind).equals("office")
	})

	o.test("returns null for unsupported types so Drive falls back to download", function () {
		o.check(resolveDriveEditor("application/zip", "archive.zip")).equals(null)
		o.check(resolveDriveEditor("application/octet-stream", "installer.exe")).equals(null)
		o.check(resolveDriveEditor("", "README")).equals(null)
	})

	o.test("exports 2 MB editable text cap", function () {
		o.check(MAX_EDITABLE_TEXT_BYTES).equals(2 * 1024 * 1024)
	})
})
