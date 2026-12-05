// Node parameters: n8n hands over expression results as they are, so each value is checked and converted here.
import type { IDataObject, INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

export function isObject(value: unknown): value is IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ─── Input conversion ─────────────────────────────────────────────────────────
// n8n hands over expression results as they are, so a boolean or a number can arrive as a string.

export function toBoolean(value: unknown, label: string, node: INode, itemIndex: number): boolean {
	if (typeof value === 'boolean') return value;
	if (value === undefined || value === null || value === '') return false;
	if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
	if (typeof value === 'string') {
		const text = value.trim().toLowerCase();
		if (text === 'true') return true;
		if (text === 'false') return false;
	}
	throw new NodeOperationError(node, `${label} must be true or false, not ${JSON.stringify(value)}`, { itemIndex });
}

export function toInteger(value: unknown, label: string, node: INode, itemIndex: number): number | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	const number = typeof value === 'number' ? value : Number(String(value).trim());
	if (!Number.isInteger(number)) {
		throw new NodeOperationError(node, `${label} must be a whole number, not ${JSON.stringify(value)}`, {
			itemIndex,
		});
	}
	return number;
}

function parseJsonValue(value: unknown, label: string, node: INode, itemIndex: number): unknown {
	if (typeof value !== 'string') return value;
	const text = value.trim();
	if (!text) return undefined;
	try {
		return JSON.parse(text);
	} catch (error) {
		throw new NodeOperationError(node, `${label} isn't valid JSON: ${(error as Error).message}`, { itemIndex });
	}
}

// A JSON object parameter (n8n's json type is a string unless it comes from an expression). Empty objects are
// left out.
export function parseJsonObject(
	value: unknown,
	label: string,
	node: INode,
	itemIndex: number,
): IDataObject | undefined {
	const parsed = parseJsonValue(value, label, node, itemIndex);
	if (parsed === undefined || parsed === null) return undefined;
	if (!isObject(parsed)) {
		throw new NodeOperationError(node, `${label} must be a JSON object`, { itemIndex });
	}
	return Object.keys(parsed).length ? parsed : undefined;
}

// A JSON array of objects. `wrapperKey` also accepts an object that holds the array under that key.
export function parseJsonArrayOfObjects(
	value: unknown,
	label: string,
	node: INode,
	itemIndex: number,
	wrapperKey?: string,
): IDataObject[] {
	let parsed = parseJsonValue(value, label, node, itemIndex);
	if (wrapperKey && isObject(parsed) && Array.isArray(parsed[wrapperKey])) parsed = parsed[wrapperKey];
	if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((entry) => isObject(entry))) {
		throw new NodeOperationError(node, `${label} must be a JSON array with at least one object`, { itemIndex });
	}
	return parsed as IDataObject[];
}

// A list from a multi-select, a JSON array, or text separated by commas or new lines.
export function parseList(value: unknown): string[] {
	if (value === undefined || value === null || value === '') return [];
	let list: unknown[];
	if (Array.isArray(value)) {
		list = value;
	} else {
		const text = String(value).trim();
		if (text.startsWith('[')) {
			try {
				const parsed = JSON.parse(text);
				list = Array.isArray(parsed) ? parsed : [text];
			} catch {
				list = text.split(/[\n,]/);
			}
		} else {
			list = text.split(/[\n,]/);
		}
	}
	return list.map((entry) => String(entry).trim()).filter(Boolean);
}

export function parseIntegerList(value: unknown, label: string, node: INode, itemIndex: number): number[] {
	return parseList(value).map((entry) => {
		const number = Number(entry);
		if (!Number.isInteger(number)) {
			throw new NodeOperationError(node, `${label} must be whole numbers, not ${JSON.stringify(entry)}`, {
				itemIndex,
			});
		}
		return number;
	});
}

// Leaves out the values a user left empty (undefined, null and ""), so optional values aren't sent.
export function withoutEmptyValues(data: IDataObject | null | undefined): IDataObject {
	const result: IDataObject = {};
	for (const [key, value] of Object.entries(data || {})) {
		if (value === undefined || value === null || value === '') continue;
		result[key] = value;
	}
	return result;
}

// Offset of `timeZone` from UTC at the given instant, in minutes.
function timeZoneOffsetMinutes(utcMillis: number, timeZone: string): number {
	const parts: { [type: string]: string } = {};
	const formatter = new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
	});
	for (const part of formatter.formatToParts(new Date(utcMillis))) parts[part.type] = part.value;
	const asUtc = Date.UTC(
		Number(parts.year),
		Number(parts.month) - 1,
		Number(parts.day),
		Number(parts.hour),
		Number(parts.minute),
		Number(parts.second),
	);
	return Math.round((asUtc - Math.floor(utcMillis / 1000) * 1000) / 60000);
}

// API v2 date filters take RFC 3339 times with an offset. n8n's date picker gives a local time without one
// (2025-01-31T09:00:00), which is read in the workflow's time zone.
export function toRfc3339(
	value: unknown,
	timeZone: string,
	label: string,
	node: INode,
	itemIndex: number,
): string | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	if (value instanceof Date) return value.toISOString();
	if (typeof value === 'object' && typeof (value as { toISO?: unknown }).toISO === 'function') {
		return (value as { toISO: () => string }).toISO();
	}
	const text = String(value).trim();
	if (/(Z|[+-]\d{2}:?\d{2})$/i.test(text) && !Number.isNaN(Date.parse(text))) return text;

	const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(text);
	if (!match) {
		throw new NodeOperationError(node, `${label} must be a date and time such as 2025-01-31T09:00:00Z`, {
			itemIndex,
		});
	}
	const [, year, month, day, hour = '00', minute = '00', second = '00'] = match;
	const wallClock = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
	const zone = timeZone || 'UTC';
	const firstGuess = wallClock - timeZoneOffsetMinutes(wallClock, zone) * 60000;
	const utc = wallClock - timeZoneOffsetMinutes(firstGuess, zone) * 60000;
	return new Date(utc).toISOString().replace('.000Z', 'Z');
}
