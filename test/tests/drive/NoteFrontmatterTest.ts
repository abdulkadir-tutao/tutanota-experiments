import o from "@tutao/otest"
import {
	computeNoteStats,
	extractNoteHeadings,
	extractNoteSnippet,
	parseNoteFrontmatter,
	sanitizeNoteFilename,
	serializeNoteFrontmatter,
} from "../../../src/applications/drive-app/notes/NoteFrontmatter.js"
import { markdownToProsemirrorJson, prosemirrorJsonToMarkdown } from "../../../src/applications/drive-app/notes/NoteMarkdownCodec.js"

o.spec("NoteFrontmatter & MarkdownCodec", function () {
	o.spec("YAML Frontmatter", function () {
		o.test("parses inline tags and pinned flag", function () {
			const raw = `---
tags: [work, Ideas, work]
pinned: true
author: alice
---

# Heading
Hello world`
			const parsed = parseNoteFrontmatter(raw)
			o.check(parsed.meta.tags).deepEquals(["work", "ideas"])
			o.check(parsed.meta.pinned).equals(true)
			o.check(parsed.extraFrontmatter).deepEquals(["author: alice"])
			o.check(parsed.body).equals("# Heading\nHello world")
		})

		o.test("parses multiline YAML list tags", function () {
			const raw = `---
tags:
  - project-x
  - "#secret"
pinned: false
---
Body line`
			const parsed = parseNoteFrontmatter(raw)
			o.check(parsed.meta.tags).deepEquals(["project-x", "secret"])
			o.check(parsed.meta.pinned).equals(false)
			o.check(parsed.body).equals("Body line")
		})

		o.test("omits frontmatter when tags empty and unpinned", function () {
			const out = serializeNoteFrontmatter({ tags: [], pinned: false }, "# Plain\nContent")
			o.check(out).equals("# Plain\nContent")
		})

		o.test("round-trips tags, pinned, and extra frontmatter", function () {
			const serialized = serializeNoteFrontmatter({ tags: ["Work", "Q4"], pinned: true }, "# Notes\nDetails", ["custom: 1"])
			const reparsed = parseNoteFrontmatter(serialized)
			o.check(reparsed.meta.tags).deepEquals(["work", "q4"])
			o.check(reparsed.meta.pinned).equals(true)
			o.check(reparsed.extraFrontmatter).deepEquals(["custom: 1"])
			o.check(reparsed.body).equals("# Notes\nDetails")
		})
	})

	o.spec("Markdown Codec Round-Trip", function () {
		o.test("round-trips headings, inline marks, checklists, code blocks, callouts, tables, and dividers", function () {
			const md = [
				"# Title",
				"## Subtitle",
				"### Section",
				"Text with **bold**, *italic*, ~~strike~~, `inline`, ==highlight==, and [Tuta](https://tuta.com).",
				"- [ ] Unchecked task\n- [x] Completed task",
				"- Bullet one\n  - Nested bullet\n- Bullet two",
				"1. First\n2. Second",
				"```typescript\nconst x = 42\n```",
				"> [!TIP]\n> Remember to encrypt",
				"| Name | Role |\n| --- | --- |\n| Alice | Admin |",
				"---",
			].join("\n\n")

			const json = markdownToProsemirrorJson(md)
			const serialized = prosemirrorJsonToMarkdown(json)
			const reparsed = markdownToProsemirrorJson(serialized)

			o.check(reparsed).deepEquals(json)
			o.check(serialized.includes("# Title")).equals(true)
			o.check(serialized.includes("## Subtitle")).equals(true)
			o.check(serialized.includes("- [ ] Unchecked task")).equals(true)
			o.check(serialized.includes("- [x] Completed task")).equals(true)
			o.check(serialized.includes("```typescript\nconst x = 42\n```")).equals(true)
			o.check(serialized.includes("> [!TIP]")).equals(true)
			o.check(serialized.includes("| Name | Role |")).equals(true)
			o.check(serialized.includes("---")).equals(true)
		})
	})

	o.spec("Headings, Snippets & Stats", function () {
		o.test("extracts H1-H3 headings while ignoring code fences", function () {
			const body = [
				"# Intro",
				"```bash",
				"# comment inside code block",
				"## not a heading",
				"```",
				"## Architecture",
				"### Storage",
				"#### H4 ignored",
			].join("\n")

			const headings = extractNoteHeadings(body)
			o.check(headings).deepEquals([
				{ level: 1, text: "Intro", index: 0 },
				{ level: 2, text: "Architecture", index: 1 },
				{ level: 3, text: "Storage", index: 2 },
			])
		})

		o.test("computes snippet, stats, and safe .md filenames", function () {
			const snippet = extractNoteSnippet("# Title\n- [x] **Done** task with [link](https://tuta.com)")
			o.check(snippet).equals("Title Done task with link")

			const stats = computeNoteStats("one two three four")
			o.check(stats.words).equals(4)
			o.check(stats.chars).equals(18)
			o.check(stats.readingMinutes).equals(1)

			o.check(sanitizeNoteFilename("My: Note / Plan")).equals("My- Note - Plan.md")
			o.check(sanitizeNoteFilename("Spec.md")).equals("Spec.md")
		})
	})
})
