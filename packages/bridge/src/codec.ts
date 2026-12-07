import type { MailSlice, MailSummary } from "./types"

const textDecoder = new TextDecoder("utf-8")

class CborReader {
	private readonly bytes: Uint8Array
	private readonly view: DataView
	private offset = 0

	constructor(bytes: Uint8Array) {
		this.bytes = bytes
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	}

	readValue(): unknown {
		if (this.offset >= this.bytes.byteLength) {
			throw new Error("Unexpected end of CBOR input")
		}

		const initial = this.bytes[this.offset++]!
		const major = initial >> 5
		const info = initial & 0x1f

		switch (major) {
			case 0:
				return Number(this.readUintBigInt(info))
			case 1:
				return Number(-1n - this.readUintBigInt(info))
			case 2:
				return this.readByteString(info)
			case 3:
				return this.readTextString(info)
			case 4:
				return this.readArray(info)
			case 5:
				return this.readMap(info)
			case 6: {
				// Tag: consume tag number and decode inner value
				this.readUintBigInt(info)
				return this.readValue()
			}
			case 7:
				return this.readSimpleOrFloat(info)
			default:
				throw new Error(`Unsupported CBOR major type ${major}`)
		}
	}

	private readUintBigInt(info: number): bigint {
		if (info < 24) {
			return BigInt(info)
		}
		switch (info) {
			case 24: {
				const val = this.view.getUint8(this.offset)
				this.offset += 1
				return BigInt(val)
			}
			case 25: {
				const val = this.view.getUint16(this.offset, false)
				this.offset += 2
				return BigInt(val)
			}
			case 26: {
				const val = this.view.getUint32(this.offset, false)
				this.offset += 4
				return BigInt(val)
			}
			case 27: {
				const val = this.view.getBigUint64(this.offset, false)
				this.offset += 8
				return val
			}
			default:
				throw new Error(`Invalid CBOR additional info ${info} for integer`)
		}
	}

	private readLength(info: number): number {
		const len = Number(this.readUintBigInt(info))
		if (!Number.isSafeInteger(len) || len < 0) {
			throw new Error(`Invalid CBOR length: ${len}`)
		}
		return len
	}

	private readByteString(info: number): Uint8Array {
		if (info === 31) {
			const chunks: Uint8Array[] = []
			let total = 0
			while (this.bytes[this.offset] !== 0xff) {
				const chunk = this.readValue()
				if (!(chunk instanceof Uint8Array)) {
					throw new Error("Expected byte string chunk inside indefinite CBOR bytes")
				}
				chunks.push(chunk)
				total += chunk.byteLength
			}
			this.offset += 1
			const merged = new Uint8Array(total)
			let cursor = 0
			for (const chunk of chunks) {
				merged.set(chunk, cursor)
				cursor += chunk.byteLength
			}
			return merged
		}

		const len = this.readLength(info)
		const slice = this.bytes.subarray(this.offset, this.offset + len)
		this.offset += len
		return slice
	}

	private readTextString(info: number): string {
		if (info === 31) {
			let out = ""
			while (this.bytes[this.offset] !== 0xff) {
				const chunk = this.readValue()
				if (typeof chunk !== "string") {
					throw new Error("Expected text chunk inside indefinite CBOR string")
				}
				out += chunk
			}
			this.offset += 1
			return out
		}

		const len = this.readLength(info)
		const slice = this.bytes.subarray(this.offset, this.offset + len)
		this.offset += len
		return textDecoder.decode(slice)
	}

	private readArray(info: number): unknown[] {
		if (info === 31) {
			const items: unknown[] = []
			while (this.bytes[this.offset] !== 0xff) {
				items.push(this.readValue())
			}
			this.offset += 1
			return items
		}

		const len = this.readLength(info)
		const items = new Array<unknown>(len)
		for (let i = 0; i < len; i++) {
			items[i] = this.readValue()
		}
		return items
	}

	private readMap(info: number): Record<string, unknown> {
		const out: Record<string, unknown> = {}
		if (info === 31) {
			while (this.bytes[this.offset] !== 0xff) {
				const key = String(this.readValue())
				out[key] = this.readValue()
			}
			this.offset += 1
			return out
		}

		const len = this.readLength(info)
		for (let i = 0; i < len; i++) {
			const key = String(this.readValue())
			out[key] = this.readValue()
		}
		return out
	}

	private readSimpleOrFloat(info: number): unknown {
		if (info < 20) {
			return info
		}
		switch (info) {
			case 20:
				return false
			case 21:
				return true
			case 22:
				return null
			case 23:
				return undefined
			case 24: {
				const simple = this.view.getUint8(this.offset)
				this.offset += 1
				return simple
			}
			case 25: {
				const half = this.view.getUint16(this.offset, false)
				this.offset += 2
				return decodeFloat16(half)
			}
			case 26: {
				const val = this.view.getFloat32(this.offset, false)
				this.offset += 4
				return val
			}
			case 27: {
				const val = this.view.getFloat64(this.offset, false)
				this.offset += 8
				return val
			}
			default:
				throw new Error(`Unsupported CBOR simple/float info ${info}`)
		}
	}
}

function decodeFloat16(bits: number): number {
	const sign = (bits & 0x8000) !== 0 ? -1 : 1
	const exp = (bits & 0x7c00) >> 10
	const frac = bits & 0x03ff
	if (exp === 0) {
		return sign * Math.pow(2, -14) * (frac / 1024)
	}
	if (exp === 0x1f) {
		return frac === 0 ? sign * Infinity : NaN
	}
	return sign * Math.pow(2, exp - 15) * (1 + frac / 1024)
}

/** Decode any RFC 8949 CBOR payload into JS primitives/arrays/objects. */
export function decodeCbor(bytes: Uint8Array): unknown {
	return new CborReader(bytes).readValue()
}

function decodeMailSummaryTuple(raw: unknown): MailSummary {
	if (!Array.isArray(raw) || raw.length < 10) {
		throw new Error("Invalid CBOR MailSummary tuple")
	}
	return {
		id: String(raw[0]),
		folderId: String(raw[1]),
		senderName: String(raw[2]),
		senderAddress: String(raw[3]),
		subject: String(raw[4]),
		timestampMs: Number(raw[5]),
		snippet: String(raw[6]),
		isRead: Boolean(raw[7]),
		hasAttachments: Boolean(raw[8]),
		isStarred: Boolean(raw[9]),
	}
}

/**
 * Decode a CBOR-encoded `MailSlice` `ArrayBuffer` produced by `tuta_core::codec::encode_cbor`.
 */
export function decodeMailSlice(buffer: ArrayBuffer): MailSlice {
	if (buffer.byteLength === 0) {
		return {
			folderId: "",
			offset: 0,
			totalCount: 0,
			items: [],
		}
	}

	const decoded = decodeCbor(new Uint8Array(buffer))
	if (!Array.isArray(decoded) || decoded.length < 4) {
		throw new Error("Invalid CBOR MailSlice payload")
	}

	const rawItems = Array.isArray(decoded[3]) ? decoded[3] : []
	return {
		folderId: String(decoded[0]),
		offset: Number(decoded[1]),
		totalCount: Number(decoded[2]),
		items: rawItems.map(decodeMailSummaryTuple),
	}
}
