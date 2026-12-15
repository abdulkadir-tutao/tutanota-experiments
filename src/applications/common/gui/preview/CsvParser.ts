export interface ParsedCsv {
	headers: string[]
	rows: string[][]
	delimiter: string
	truncated: boolean
}

function detectDelimiter(sample: string): string {
	const firstLine = sample.split(/\r?\n/, 1)[0] ?? ""
	const candidates = [",", ";", "\t"]
	let best = ","
	let bestCount = -1
	for (const candidate of candidates) {
		let count = 0
		let inQuotes = false
		for (let i = 0; i < firstLine.length; i++) {
			const ch = firstLine[i]
			if (ch === '"') {
				inQuotes = !inQuotes
			} else if (!inQuotes && ch === candidate) {
				count++
			}
		}
		if (count > bestCount) {
			bestCount = count
			best = candidate
		}
	}
	return best
}

/**
 * Parses RFC 4180 CSV/TSV text handling quoted fields, escaped quotes (""),
 * and embedded commas or newlines inside quotes.
 */
export function parseCsv(text: string, maxRows: number = 5000): ParsedCsv {
	const cleaned = text.replace(/^\uFEFF/, "")
	if (cleaned.trim() === "") {
		return { headers: [], rows: [], delimiter: ",", truncated: false }
	}

	const delimiter = detectDelimiter(cleaned)
	const parsedRows: string[][] = []
	let currentRow: string[] = []
	let currentField = ""
	let inQuotes = false
	let truncated = false

	for (let i = 0; i < cleaned.length; i++) {
		const ch = cleaned[i]
		const next = cleaned[i + 1]

		if (inQuotes) {
			if (ch === '"' && next === '"') {
				currentField += '"'
				i++
			} else if (ch === '"') {
				inQuotes = false
			} else {
				currentField += ch
			}
		} else {
			if (ch === '"') {
				inQuotes = true
			} else if (ch === delimiter) {
				currentRow.push(currentField)
				currentField = ""
			} else if (ch === "\r" && next === "\n") {
				currentRow.push(currentField)
				parsedRows.push(currentRow)
				currentRow = []
				currentField = ""
				i++
				if (parsedRows.length >= maxRows + 1) {
					truncated = true
					break
				}
			} else if (ch === "\n" || ch === "\r") {
				currentRow.push(currentField)
				parsedRows.push(currentRow)
				currentRow = []
				currentField = ""
				if (parsedRows.length >= maxRows + 1) {
					truncated = true
					break
				}
			} else {
				currentField += ch
			}
		}
	}

	if (!truncated && (currentField.length > 0 || currentRow.length > 0)) {
		currentRow.push(currentField)
		parsedRows.push(currentRow)
	}

	// Trim trailing completely empty row if input ended with newline
	if (parsedRows.length > 0) {
		const lastRow = parsedRows[parsedRows.length - 1]
		if (lastRow.length === 1 && lastRow[0] === "") {
			parsedRows.pop()
		}
	}

	if (parsedRows.length === 0) {
		return { headers: [], rows: [], delimiter, truncated: false }
	}

	const headers = parsedRows[0]
	const rows = parsedRows.slice(1)
	const columnCount = Math.max(headers.length, ...rows.map((r) => r.length))
	const normalizedHeaders = Array.from({ length: columnCount }, (_, idx) => headers[idx] ?? `Column ${idx + 1}`)
	const normalizedRows = rows.map((row) => Array.from({ length: columnCount }, (_, idx) => row[idx] ?? ""))

	return {
		headers: normalizedHeaders,
		rows: normalizedRows,
		delimiter,
		truncated,
	}
}

export function sortCsvRows(rows: readonly string[][], columnIndex: number, direction: "asc" | "desc"): string[][] {
	const factor = direction === "asc" ? 1 : -1
	return [...rows].sort((a, b) => {
		const va = (a[columnIndex] ?? "").trim()
		const vb = (b[columnIndex] ?? "").trim()

		if (va === "" && vb !== "") return 1
		if (vb === "" && va !== "") return -1

		const na = Number(va)
		const nb = Number(vb)
		if (va !== "" && vb !== "" && Number.isFinite(na) && Number.isFinite(nb)) {
			if (na < nb) return -1 * factor
			if (na > nb) return 1 * factor
			return 0
		}

		return va.localeCompare(vb, undefined, { sensitivity: "base", numeric: true }) * factor
	})
}
