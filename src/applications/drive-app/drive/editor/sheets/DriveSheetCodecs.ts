import { BooleanNumber, CellValueType, ICellData, IRange, IStyleData, IWorkbookData, IWorksheetData, LocaleType } from "@univerjs/core"
import { unzipSync, zipSync } from "fflate"
import { toArrayBufferBytes } from "../DriveEditorTypes"

export type SheetFileFormat = "csv" | "xlsx"

const utf8Decoder = new TextDecoder("utf-8", { fatal: false })
const utf8Encoder = new TextEncoder()

function createDomParser(): DOMParser {
	const ParserCtor = typeof DOMParser !== "undefined" ? DOMParser : window.DOMParser
	return new ParserCtor()
}

function escapeXml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
}

export function columnIndexToLetters(col: number): string {
	let n = col + 1
	let result = ""
	while (n > 0) {
		const rem = (n - 1) % 26
		result = String.fromCharCode(65 + rem) + result
		n = Math.floor((n - 1) / 26)
	}
	return result
}

export function columnLettersToIndex(letters: string): number {
	let col = 0
	const upper = letters.toUpperCase()
	for (let i = 0; i < upper.length; i++) {
		col = col * 26 + (upper.charCodeAt(i) - 64)
	}
	return col - 1
}

export function parseA1Ref(ref: string): { row: number; col: number } | null {
	const match = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(ref.trim())
	if (!match) return null
	const col = columnLettersToIndex(match[1])
	const row = Number(match[2]) - 1
	if (col < 0 || row < 0 || Number.isNaN(row)) return null
	return { row, col }
}

function parseA1Range(rangeStr: string): IRange | null {
	const parts = rangeStr.split(":")
	const start = parseA1Ref(parts[0] ?? "")
	const end = parseA1Ref(parts[1] ?? parts[0] ?? "")
	if (!start || !end) return null
	return {
		startRow: Math.min(start.row, end.row),
		endRow: Math.max(start.row, end.row),
		startColumn: Math.min(start.col, end.col),
		endColumn: Math.max(start.col, end.col),
	}
}

function localName(el: Element): string {
	return el.localName || el.tagName.split(":").pop() || el.tagName
}

function createEmptyWorksheet(id: string, name: string, rowCount: number = 100, columnCount: number = 26): Partial<IWorksheetData> {
	return {
		id,
		name,
		rowCount: Math.max(100, rowCount),
		columnCount: Math.max(26, columnCount),
		defaultRowHeight: 24,
		defaultColumnWidth: 100,
		showGridlines: BooleanNumber.TRUE,
		cellData: {},
		mergeData: [],
		rowData: {},
		columnData: {},
	}
}

function parseCsvRows(text: string): string[][] {
	const cleanText = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
	const rows: string[][] = []
	let row: string[] = []
	let field = ""
	let inQuotes = false
	let i = 0

	while (i < cleanText.length) {
		const ch = cleanText[i]
		if (inQuotes) {
			if (ch === '"') {
				if (cleanText[i + 1] === '"') {
					field += '"'
					i += 2
					continue
				}
				inQuotes = false
				i++
				continue
			}
			field += ch
			i++
		} else {
			if (ch === '"' && field === "") {
				inQuotes = true
				i++
				continue
			}
			if (ch === ",") {
				row.push(field)
				field = ""
				i++
				continue
			}
			if (ch === "\r" || ch === "\n") {
				row.push(field)
				rows.push(row)
				row = []
				field = ""
				if (ch === "\r" && cleanText[i + 1] === "\n") {
					i += 2
				} else {
					i++
				}
				continue
			}
			field += ch
			i++
		}
	}

	if (field !== "" || row.length > 0) {
		row.push(field)
		rows.push(row)
	}
	return rows
}

function rawStringToCell(raw: string): ICellData | null {
	if (raw === "") return null
	if (raw.startsWith("=")) {
		return { f: raw }
	}
	if (/^-?\d+(?:\.\d+)?$/.test(raw.trim())) {
		const num = Number(raw.trim())
		if (Number.isFinite(num)) {
			return { v: num, t: CellValueType.NUMBER }
		}
	}
	const upper = raw.trim().toUpperCase()
	if (upper === "TRUE") {
		return { v: 1, t: CellValueType.BOOLEAN }
	}
	if (upper === "FALSE") {
		return { v: 0, t: CellValueType.BOOLEAN }
	}
	return { v: raw, t: CellValueType.STRING }
}

export function csvBytesToWorkbookData(bytes: Uint8Array, fileName: string = "Sheet.csv"): IWorkbookData {
	const text = utf8Decoder.decode(bytes)
	const rows = parseCsvRows(text)
	const cellData: Record<number, Record<number, ICellData>> = {}
	let maxCols = 0

	for (let r = 0; r < rows.length; r++) {
		const cols = rows[r]
		if (cols.length > maxCols) maxCols = cols.length
		for (let c = 0; c < cols.length; c++) {
			const cell = rawStringToCell(cols[c])
			if (cell != null) {
				if (cellData[r] == null) cellData[r] = {}
				cellData[r][c] = cell
			}
		}
	}

	const sheetId = "sheet-1"
	const sheet = createEmptyWorksheet(sheetId, "Sheet1", rows.length + 40, maxCols + 10)
	sheet.cellData = cellData

	return {
		id: "workbook-csv",
		name: fileName,
		appVersion: "0.1.0",
		locale: LocaleType.EN_US,
		styles: {},
		sheetOrder: [sheetId],
		sheets: {
			[sheetId]: sheet,
		},
	}
}

function escapeCsvField(val: string): string {
	if (/[",\r\n]/.test(val)) {
		return `"${val.replace(/"/g, '""')}"`
	}
	return val
}

function formatCellForCsv(cell: ICellData | null | undefined): string {
	if (cell == null) return ""
	if (cell.v != null) {
		if (cell.t === CellValueType.BOOLEAN) {
			return cell.v === 1 || cell.v === true ? "TRUE" : "FALSE"
		}
		return String(cell.v)
	}
	if (cell.p?.body?.dataStream) {
		return cell.p.body.dataStream.replace(/\r\n/g, "").replace(/\n$/, "")
	}
	if (cell.f) {
		return cell.f
	}
	return ""
}

export function workbookDataToCsvBytes(workbook: IWorkbookData): Uint8Array<ArrayBuffer> {
	const firstSheetId = workbook.sheetOrder[0] ?? Object.keys(workbook.sheets)[0]
	const sheet = firstSheetId ? workbook.sheets[firstSheetId] : undefined
	if (sheet?.cellData == null) {
		return new Uint8Array(new ArrayBuffer(0))
	}

	let maxRow = -1
	let maxCol = -1
	for (const [rKey, cols] of Object.entries(sheet.cellData) as Array<[string, Record<number, ICellData | undefined> | undefined]>) {
		const r = Number(rKey)
		if (Number.isNaN(r) || cols == null) continue
		for (const [cKey, cell] of Object.entries(cols) as Array<[string, ICellData | undefined]>) {
			const c = Number(cKey)
			if (Number.isNaN(c) || cell == null) continue
			if (cell.v != null || cell.f != null || cell.p != null) {
				if (r > maxRow) maxRow = r
				if (c > maxCol) maxCol = c
			}
		}
	}

	if (maxRow < 0 || maxCol < 0) {
		return new Uint8Array(new ArrayBuffer(0))
	}

	const lines: string[] = []
	for (let r = 0; r <= maxRow; r++) {
		const rowCells: string[] = []
		const rowMap = sheet.cellData[r]
		for (let c = 0; c <= maxCol; c++) {
			rowCells.push(escapeCsvField(formatCellForCsv(rowMap?.[c])))
		}
		lines.push(rowCells.join(","))
	}

	return toArrayBufferBytes(utf8Encoder.encode(lines.join("\r\n")))
}

function parseSharedStrings(xmlText: string): string[] {
	const doc = createDomParser().parseFromString(xmlText, "application/xml")
	const strings: string[] = []
	for (const si of Array.from(doc.getElementsByTagName("*"))) {
		if (localName(si) !== "si") continue
		const textParts: string[] = []
		for (const node of Array.from(si.getElementsByTagName("*"))) {
			if (localName(node) === "t") {
				textParts.push(node.textContent ?? "")
			}
		}
		strings.push(textParts.join(""))
	}
	return strings
}

function parseStylesXml(xmlText: string): Record<string, IStyleData> {
	const doc = createDomParser().parseFromString(xmlText, "application/xml")
	const fonts: Array<{ bl?: BooleanNumber; it?: BooleanNumber; cl?: { rgb: string } }> = []
	const fills: Array<{ bg?: { rgb: string } }> = []
	const styles: Record<string, IStyleData> = {}

	for (const el of Array.from(doc.getElementsByTagName("*"))) {
		const name = localName(el)
		if (name === "fonts") {
			for (const fontEl of Array.from(el.children)) {
				if (localName(fontEl) !== "font") continue
				const f: { bl?: BooleanNumber; it?: BooleanNumber; cl?: { rgb: string } } = {}
				for (const prop of Array.from(fontEl.children)) {
					const pName = localName(prop)
					if (pName === "b") f.bl = BooleanNumber.TRUE
					if (pName === "i") f.it = BooleanNumber.TRUE
					if (pName === "color") {
						const rgb = prop.getAttribute("rgb")
						if (rgb && /^[0-9a-fA-F]{6,8}$/.test(rgb)) {
							f.cl = { rgb: `#${rgb.length === 8 ? rgb.slice(2) : rgb}` }
						}
					}
				}
				fonts.push(f)
			}
		} else if (name === "fills") {
			for (const fillEl of Array.from(el.children)) {
				if (localName(fillEl) !== "fill") continue
				const pf = Array.from(fillEl.children).find((c) => localName(c) === "patternFill")
				const patternType = pf?.getAttribute("patternType")
				const fgColor = pf ? Array.from(pf.children).find((c) => localName(c) === "fgColor") : undefined
				const rgb = fgColor?.getAttribute("rgb")
				if (patternType === "solid" && rgb && /^[0-9a-fA-F]{6,8}$/.test(rgb)) {
					fills.push({ bg: { rgb: `#${rgb.length === 8 ? rgb.slice(2) : rgb}` } })
				} else {
					fills.push({})
				}
			}
		} else if (name === "cellXfs") {
			let idx = 0
			for (const xf of Array.from(el.children)) {
				if (localName(xf) !== "xf") continue
				const style: IStyleData = {}
				const fontId = Number(xf.getAttribute("fontId") ?? "0")
				const fillId = Number(xf.getAttribute("fillId") ?? "0")
				const font = fonts[fontId]
				const fill = fills[fillId]
				if (font?.bl) style.bl = font.bl
				if (font?.it) style.it = font.it
				if (font?.cl) style.cl = font.cl
				if (fill?.bg) style.bg = fill.bg
				if (Object.keys(style).length > 0) {
					styles[`s${idx}`] = style
				}
				idx++
			}
		}
	}

	return styles
}

export function xlsxBytesToWorkbookData(bytes: Uint8Array, fileName: string = "Workbook.xlsx"): IWorkbookData {
	const files = unzipSync(bytes)
	const workbookEntry = files["xl/workbook.xml"]
	if (!workbookEntry) {
		throw new Error("Invalid XLSX archive: missing xl/workbook.xml")
	}

	const parser = createDomParser()
	const sharedStrings = files["xl/sharedStrings.xml"] ? parseSharedStrings(utf8Decoder.decode(files["xl/sharedStrings.xml"])) : []
	const styles = files["xl/styles.xml"] ? parseStylesXml(utf8Decoder.decode(files["xl/styles.xml"])) : {}

	const relTargets = new Map<string, string>()
	const relsEntry = files["xl/_rels/workbook.xml.rels"]
	if (relsEntry) {
		const relsDoc = parser.parseFromString(utf8Decoder.decode(relsEntry), "application/xml")
		for (const rel of Array.from(relsDoc.getElementsByTagName("*"))) {
			if (localName(rel) !== "Relationship") continue
			const id = rel.getAttribute("Id")
			const target = rel.getAttribute("Target")
			if (id && target) {
				relTargets.set(id, target)
			}
		}
	}

	const wbDoc = parser.parseFromString(utf8Decoder.decode(workbookEntry), "application/xml")
	const sheetOrder: string[] = []
	const sheets: Record<string, Partial<IWorksheetData>> = {}

	let sheetIdx = 0
	for (const el of Array.from(wbDoc.getElementsByTagName("*"))) {
		if (localName(el) !== "sheet") continue
		sheetIdx++
		const sheetName = el.getAttribute("name") || `Sheet${sheetIdx}`
		const rId = el.getAttribute("r:id") || el.getAttribute("id") || ""
		const relTarget = relTargets.get(rId) ?? `worksheets/sheet${sheetIdx}.xml`
		const zipPath = relTarget.startsWith("/") ? relTarget.slice(1) : relTarget.startsWith("xl/") ? relTarget : `xl/${relTarget}`
		const sheetId = `sheet-${sheetIdx}`

		const wsBytes = files[zipPath]
		if (!wsBytes) {
			sheetOrder.push(sheetId)
			sheets[sheetId] = createEmptyWorksheet(sheetId, sheetName)
			continue
		}

		const wsDoc = parser.parseFromString(utf8Decoder.decode(wsBytes), "application/xml")
		const cellData: Record<number, Record<number, ICellData>> = {}
		const mergeData: IRange[] = []
		const rowData: Record<number, { h?: number }> = {}
		const columnData: Record<number, { w?: number }> = {}
		let maxRow = 0
		let maxCol = 0

		for (const node of Array.from(wsDoc.getElementsByTagName("*"))) {
			const nodeName = localName(node)
			if (nodeName === "col") {
				const min = Number(node.getAttribute("min") ?? "0")
				const max = Number(node.getAttribute("max") ?? String(min))
				const width = Number(node.getAttribute("width") ?? "0")
				if (min >= 1 && width > 0) {
					const pxWidth = Math.round(width * 8)
					for (let c = min - 1; c <= max - 1 && c < min + 50; c++) {
						columnData[c] = { w: pxWidth }
					}
				}
			} else if (nodeName === "row") {
				const rNum = Number(node.getAttribute("r") ?? "0")
				const ht = Number(node.getAttribute("ht") ?? "0")
				if (rNum >= 1 && ht > 0) {
					rowData[rNum - 1] = { h: Math.round(ht * 1.33) }
				}
			} else if (nodeName === "c") {
				const ref = node.getAttribute("r")
				const pos = ref ? parseA1Ref(ref) : null
				if (!pos) continue
				if (pos.row > maxRow) maxRow = pos.row
				if (pos.col > maxCol) maxCol = pos.col

				const cellType = node.getAttribute("t") ?? "n"
				const styleAttr = node.getAttribute("s")
				const fEl = Array.from(node.children).find((c) => localName(c) === "f")
				const vEl = Array.from(node.children).find((c) => localName(c) === "v")
				const isEl = Array.from(node.children).find((c) => localName(c) === "is")

				const cell: ICellData = {}
				if (styleAttr && styles[`s${styleAttr}`]) {
					cell.s = `s${styleAttr}`
				}

				if (fEl?.textContent != null && fEl.textContent.trim() !== "") {
					const rawFormula = fEl.textContent.trim()
					cell.f = rawFormula.startsWith("=") ? rawFormula : `=${rawFormula}`
				}

				const rawVal = vEl?.textContent
				if (cellType === "s" && rawVal != null) {
					const ssIdx = Number(rawVal)
					cell.v = sharedStrings[ssIdx] ?? ""
					cell.t = CellValueType.STRING
				} else if (cellType === "inlineStr" && isEl) {
					const tParts = Array.from(isEl.getElementsByTagName("*"))
						.filter((t) => localName(t) === "t")
						.map((t) => t.textContent ?? "")
					cell.v = tParts.join("")
					cell.t = CellValueType.STRING
				} else if (cellType === "str" && rawVal != null) {
					cell.v = rawVal
					cell.t = CellValueType.STRING
				} else if (cellType === "b" && rawVal != null) {
					cell.v = rawVal === "1" || rawVal.toLowerCase() === "true" ? 1 : 0
					cell.t = CellValueType.BOOLEAN
				} else if (rawVal != null && rawVal !== "") {
					const num = Number(rawVal)
					if (Number.isFinite(num)) {
						cell.v = num
						cell.t = CellValueType.NUMBER
					} else {
						cell.v = rawVal
						cell.t = CellValueType.STRING
					}
				}

				if (cell.v != null || cell.f != null || cell.s != null) {
					if (cellData[pos.row] == null) cellData[pos.row] = {}
					cellData[pos.row][pos.col] = cell
				}
			} else if (nodeName === "mergeCell") {
				const ref = node.getAttribute("ref")
				const parsedRange = ref ? parseA1Range(ref) : null
				if (parsedRange) {
					mergeData.push(parsedRange)
				}
			}
		}

		const ws = createEmptyWorksheet(sheetId, sheetName, maxRow + 40, maxCol + 10)
		ws.cellData = cellData
		ws.mergeData = mergeData
		ws.rowData = rowData
		ws.columnData = columnData
		sheetOrder.push(sheetId)
		sheets[sheetId] = ws
	}

	if (sheetOrder.length === 0) {
		sheetOrder.push("sheet-1")
		sheets["sheet-1"] = createEmptyWorksheet("sheet-1", "Sheet1")
	}

	return {
		id: "workbook-xlsx",
		name: fileName,
		appVersion: "0.1.0",
		locale: LocaleType.EN_US,
		styles,
		sheetOrder,
		sheets,
	}
}

export function workbookDataToXlsxBytes(workbook: IWorkbookData): Uint8Array<ArrayBuffer> {
	const sharedStrings: string[] = []
	const sharedStringIndex = new Map<string, number>()

	const internString = (text: string): number => {
		const existing = sharedStringIndex.get(text)
		if (existing != null) return existing
		const idx = sharedStrings.length
		sharedStrings.push(text)
		sharedStringIndex.set(text, idx)
		return idx
	}

	const sheetIds = workbook.sheetOrder.length > 0 ? workbook.sheetOrder : Object.keys(workbook.sheets)
	const zipEntries: Record<string, Uint8Array> = {}
	const sheetManifestItems: string[] = []
	const sheetRelItems: string[] = []
	const sheetOverrides: string[] = []

	for (let i = 0; i < sheetIds.length; i++) {
		const sheetIndex = i + 1
		const sheetId = sheetIds[i]
		const sheet = workbook.sheets[sheetId]
		if (!sheet) continue

		const sheetName = sheet.name || `Sheet${sheetIndex}`
		sheetManifestItems.push(`<sheet name="${escapeXml(sheetName)}" sheetId="${sheetIndex}" r:id="rId${sheetIndex}"/>`)
		sheetRelItems.push(
			`<Relationship Id="rId${sheetIndex}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetIndex}.xml"/>`,
		)
		sheetOverrides.push(
			`<Override PartName="/xl/worksheets/sheet${sheetIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
		)

		const rowIndices = Object.keys(sheet.cellData ?? {})
			.map(Number)
			.filter((n) => !Number.isNaN(n))
			.sort((a, b) => a - b)

		const rowsXml: string[] = []
		for (const r of rowIndices) {
			const rowObj = sheet.cellData?.[r]
			if (!rowObj) continue
			const colIndices = Object.keys(rowObj)
				.map(Number)
				.filter((n) => !Number.isNaN(n))
				.sort((a, b) => a - b)

			const cellsXml: string[] = []
			for (const c of colIndices) {
				const cell = rowObj[c]
				if (!cell) continue
				const cellRef = `${columnIndexToLetters(c)}${r + 1}`
				const formulaBody = cell.f ? (cell.f.startsWith("=") ? cell.f.slice(1) : cell.f) : null

				let tAttr = ""
				let vXml = ""

				if (cell.p?.body?.dataStream) {
					const text = cell.p.body.dataStream.replace(/\r\n/g, "").replace(/\n$/, "")
					if (text !== "") {
						const idx = internString(text)
						tAttr = ` t="s"`
						vXml = `<v>${idx}</v>`
					}
				} else if (cell.v != null) {
					if (cell.t === CellValueType.BOOLEAN || typeof cell.v === "boolean") {
						const boolNum = cell.v === true || cell.v === 1 ? "1" : "0"
						tAttr = ` t="b"`
						vXml = `<v>${boolNum}</v>`
					} else if (cell.t === CellValueType.NUMBER || typeof cell.v === "number") {
						const num = Number(cell.v)
						if (Number.isFinite(num)) {
							vXml = `<v>${num}</v>`
						}
					} else {
						const text = String(cell.v)
						if (formulaBody != null) {
							tAttr = ` t="str"`
							vXml = `<v>${escapeXml(text)}</v>`
						} else {
							const idx = internString(text)
							tAttr = ` t="s"`
							vXml = `<v>${idx}</v>`
						}
					}
				}

				const fXml = formulaBody != null ? `<f>${escapeXml(formulaBody)}</f>` : ""
				if (fXml !== "" || vXml !== "") {
					cellsXml.push(`<c r="${cellRef}"${tAttr}>${fXml}${vXml}</c>`)
				}
			}

			if (cellsXml.length > 0) {
				rowsXml.push(`<row r="${r + 1}">${cellsXml.join("")}</row>`)
			}
		}

		const merges = sheet.mergeData ?? []
		const mergeXml =
			merges.length > 0
				? `<mergeCells count="${merges.length}">${merges
						.map(
							(m) =>
								`<mergeCell ref="${columnIndexToLetters(m.startColumn)}${m.startRow + 1}:${columnIndexToLetters(m.endColumn)}${m.endRow + 1}"/>`,
						)
						.join("")}</mergeCells>`
				: ""

		const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowsXml.join("")}</sheetData>
  ${mergeXml}
</worksheet>`

		zipEntries[`xl/worksheets/sheet${sheetIndex}.xml`] = utf8Encoder.encode(sheetXml)
	}

	const stylesRelId = `rId${sheetIds.length + 1}`
	const sstRelId = `rId${sheetIds.length + 2}`

	const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  ${sheetOverrides.join("\n  ")}
</Types>`

	const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

	const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetManifestItems.join("\n    ")}
  </sheets>
</workbook>`

	const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetRelItems.join("\n  ")}
  <Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="${sstRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`

	const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`

	const sstXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
  ${sharedStrings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join("")}
</sst>`

	zipEntries["[Content_Types].xml"] = utf8Encoder.encode(contentTypes)
	zipEntries["_rels/.rels"] = utf8Encoder.encode(rootRels)
	zipEntries["xl/workbook.xml"] = utf8Encoder.encode(workbookXml)
	zipEntries["xl/_rels/workbook.xml.rels"] = utf8Encoder.encode(workbookRels)
	zipEntries["xl/styles.xml"] = utf8Encoder.encode(stylesXml)
	zipEntries["xl/sharedStrings.xml"] = utf8Encoder.encode(sstXml)

	return toArrayBufferBytes(zipSync(zipEntries))
}

export function detectSheetFileFormat(extension: string, mimeType: string): SheetFileFormat {
	if (extension.toLowerCase() === ".csv" || mimeType.toLowerCase().includes("csv")) {
		return "csv"
	}
	return "xlsx"
}

export function decodeSheet(bytes: Uint8Array, extension: string, mimeType: string, fileName: string): { workbook: IWorkbookData; format: SheetFileFormat } {
	const format = detectSheetFileFormat(extension, mimeType)
	const workbook = format === "csv" ? csvBytesToWorkbookData(bytes, fileName) : xlsxBytesToWorkbookData(bytes, fileName)
	return { workbook, format }
}

export function encodeSheet(workbook: IWorkbookData, format: SheetFileFormat): Uint8Array<ArrayBuffer> {
	return format === "csv" ? workbookDataToCsvBytes(workbook) : workbookDataToXlsxBytes(workbook)
}
