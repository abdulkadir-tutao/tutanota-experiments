import o from "@tutao/otest"
import { resolveDriveEditor } from "../../../src/applications/drive-app/drive/editor/DriveEditorRegistry"

o.spec("DriveEditorRegistry", function () {
	o.test("routes media types and case-insensitive extensions", function () {
		o.check(resolveDriveEditor("image/png", "photo.PNG")?.kind).equals("image")
		o.check(resolveDriveEditor("image/jpeg", "photo.JpEg")?.kind).equals("image")
		o.check(resolveDriveEditor("", "diagram.svg")?.kind).equals("image")
		o.check(resolveDriveEditor("application/octet-stream", "banner.WEBP")?.kind).equals("image")
		o.check(resolveDriveEditor("image/gif", "anim.gif")?.editable).equals(false)

		o.check(resolveDriveEditor("application/pdf", "doc.pdf")?.kind).equals("pdf")
		o.check(resolveDriveEditor("application/octet-stream", "manual.PDF")?.kind).equals("pdf")

		o.check(resolveDriveEditor("audio/mpeg", "song.mp3")?.kind).equals("audio")
		o.check(resolveDriveEditor("", "clip.WAV")?.kind).equals("audio")
		o.check(resolveDriveEditor("", "voice.ogg")?.kind).equals("audio")

		o.check(resolveDriveEditor("video/mp4", "movie.mp4")?.kind).equals("video")
		o.check(resolveDriveEditor("", "screen.WEBM")?.kind).equals("video")
	})

	o.test("routes plain text, docs, sheets, and slides with extension fallback", function () {
		for (const ext of ["txt", "JSON", "log", "yaml", "YML"]) {
			const route = resolveDriveEditor("application/octet-stream", `sample.${ext}`)
			o.check(route?.kind).equals("plaintext")
			o.check(route?.editable).equals(true)
		}

		o.check(resolveDriveEditor("", "readme.MD")?.kind).equals("docs")
		o.check(resolveDriveEditor("text/plain", "notes.markdown")?.kind).equals("docs")
		o.check(resolveDriveEditor("text/html", "page.html")?.kind).equals("docs")
		o.check(resolveDriveEditor("application/octet-stream", "report.DOCX")?.kind).equals("docs")

		o.check(resolveDriveEditor("text/plain", "data.CSV")?.kind).equals("sheets")
		o.check(resolveDriveEditor("application/octet-stream", "budget.xlsx")?.kind).equals("sheets")

		o.check(resolveDriveEditor("application/octet-stream", "deck.PPTX")?.kind).equals("slides")
		o.check(resolveDriveEditor("application/vnd.openxmlformats-officedocument.presentationml.presentation", "noext")?.kind).equals("slides")
	})

	o.test("returns null for unsupported files so download fallback runs", function () {
		o.check(resolveDriveEditor("application/zip", "archive.zip")).equals(null)
		o.check(resolveDriveEditor("application/octet-stream", "installer.exe")).equals(null)
		o.check(resolveDriveEditor("", "blob")).equals(null)
	})
})
