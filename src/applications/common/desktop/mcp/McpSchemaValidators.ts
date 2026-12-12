/**
 * Typed validation error mapped to JSON-RPC 2.0 Invalid params (-32602).
 */
export class InvalidParamsError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "InvalidParamsError"
	}
}

export interface StringConstraint {
	readonly minLength?: number
	readonly maxLength?: number
}

export interface StringArrayConstraint {
	readonly minItems?: number
	readonly maxItems?: number
	readonly itemMinLength?: number
	readonly itemMaxLength?: number
}

/**
 * Ensures the raw MCP argument value is a plain object (normalizing null/undefined to {}).
 */
export function assertArgsObject(raw: unknown): Record<string, unknown> {
	if (raw === undefined || raw === null) {
		return {}
	}
	if (typeof raw !== "object" || Array.isArray(raw)) {
		throw new InvalidParamsError("Arguments must be a JSON object.")
	}
	return raw as Record<string, unknown>
}

/**
 * Enforces additionalProperties: false by rejecting unexpected argument keys.
 */
export function assertAllowedKeys(obj: Record<string, unknown>, allowedKeys: readonly string[]): void {
	const allowed = new Set(allowedKeys)
	for (const key of Object.keys(obj)) {
		if (!allowed.has(key)) {
			throw new InvalidParamsError(`Unexpected parameter "${key}".`)
		}
	}
}

export function requireString(obj: Record<string, unknown>, field: string, constraint?: StringConstraint): string {
	const val = obj[field]
	if (typeof val !== "string") {
		throw new InvalidParamsError(`Parameter "${field}" must be a string.`)
	}
	checkStringConstraint(val, field, constraint)
	return val
}

export function optionalString(obj: Record<string, unknown>, field: string, constraint?: StringConstraint): string | null {
	const val = obj[field]
	if (val === undefined || val === null) {
		return null
	}
	if (typeof val !== "string") {
		throw new InvalidParamsError(`Parameter "${field}" must be a string.`)
	}
	checkStringConstraint(val, field, constraint)
	return val
}

export function optionalBoolean(obj: Record<string, unknown>, field: string, defaultValue: boolean): boolean
export function optionalBoolean(obj: Record<string, unknown>, field: string, defaultValue: null): boolean | null
export function optionalBoolean(obj: Record<string, unknown>, field: string, defaultValue: boolean | null): boolean | null {
	const val = obj[field]
	if (val === undefined || val === null) {
		return defaultValue
	}
	if (typeof val !== "boolean") {
		throw new InvalidParamsError(`Parameter "${field}" must be a boolean.`)
	}
	return val
}

export function optionalBoundedInt(obj: Record<string, unknown>, field: string, min: number, max: number, defaultValue: number): number {
	const val = obj[field]
	if (val === undefined || val === null) {
		return defaultValue
	}
	if (typeof val !== "number" || !Number.isInteger(val)) {
		throw new InvalidParamsError(`Parameter "${field}" must be an integer.`)
	}
	if (val < min || val > max) {
		throw new InvalidParamsError(`Parameter "${field}" must be between ${min} and ${max}.`)
	}
	return val
}

export function requireStringArray(obj: Record<string, unknown>, field: string, constraint?: StringArrayConstraint): string[] {
	const val = obj[field]
	if (!Array.isArray(val)) {
		throw new InvalidParamsError(`Parameter "${field}" must be an array of strings.`)
	}
	return validateStringArray(val, field, constraint)
}

export function optionalStringArray(obj: Record<string, unknown>, field: string, constraint?: StringArrayConstraint): string[] | null {
	const val = obj[field]
	if (val === undefined || val === null) {
		return null
	}
	if (!Array.isArray(val)) {
		throw new InvalidParamsError(`Parameter "${field}" must be an array of strings.`)
	}
	return validateStringArray(val, field, constraint)
}

export function optionalEnum<T extends string>(obj: Record<string, unknown>, field: string, allowed: readonly T[], defaultValue: T): T {
	const val = obj[field]
	if (val === undefined || val === null) {
		return defaultValue
	}
	if (typeof val !== "string" || !allowed.includes(val as T)) {
		throw new InvalidParamsError(`Parameter "${field}" must be one of: ${allowed.join(", ")}.`)
	}
	return val as T
}

function checkStringConstraint(val: string, field: string, constraint?: StringConstraint): void {
	if (constraint?.minLength != null && val.length < constraint.minLength) {
		throw new InvalidParamsError(`Parameter "${field}" must be at least ${constraint.minLength} character(s).`)
	}
	if (constraint?.maxLength != null && val.length > constraint.maxLength) {
		throw new InvalidParamsError(`Parameter "${field}" must be at most ${constraint.maxLength} characters.`)
	}
}

function validateStringArray(arr: readonly unknown[], field: string, constraint?: StringArrayConstraint): string[] {
	if (constraint?.minItems != null && arr.length < constraint.minItems) {
		throw new InvalidParamsError(`Parameter "${field}" must contain at least ${constraint.minItems} item(s).`)
	}
	if (constraint?.maxItems != null && arr.length > constraint.maxItems) {
		throw new InvalidParamsError(`Parameter "${field}" must contain at most ${constraint.maxItems} items.`)
	}
	const out: string[] = []
	for (let i = 0; i < arr.length; i++) {
		const item = arr[i]
		if (typeof item !== "string") {
			throw new InvalidParamsError(`Parameter "${field}[${i}]" must be a string.`)
		}
		if (constraint?.itemMinLength != null && item.length < constraint.itemMinLength) {
			throw new InvalidParamsError(`Parameter "${field}[${i}]" must be at least ${constraint.itemMinLength} character(s).`)
		}
		if (constraint?.itemMaxLength != null && item.length > constraint.itemMaxLength) {
			throw new InvalidParamsError(`Parameter "${field}[${i}]" must be at most ${constraint.itemMaxLength} characters.`)
		}
		out.push(item)
	}
	return out
}
