import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	INode,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';
import { createHmac, timingSafeEqual } from 'crypto';

import { formatApiError } from './errors';
import { isObject } from './params';
import { USER_AGENT } from './version';

export type DocSpringContext = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions;

export interface DocSpringCredentials {
	region?: string;
	customHost?: string;
	tokenId?: string;
	tokenSecret?: string;
}

// A request to DocSpring API v2. `path` is relative to /api/v2. `sync` sends it to the sync host, which can wait
// for PDFs (`wait` in `qs`).
export interface ApiRequest {
	method: IHttpRequestMethods;
	path: string;
	qs?: IDataObject;
	body?: IDataObject;
	sync?: boolean;
}

export const API_PATH_PREFIX = '/api/v2';

// Lists are paged with `limit` (1-100) and `cursor`. Pickers stop after this many items.
export const PAGE_SIZE = 100;
export const PICKER_MAX_ITEMS = 1000;

// The folder pickers' value for "the root" (folder IDs start with fld_, so it can't clash with one).
export const ROOT_FOLDER = 'root';

// A PDF sent as base64 can be up to 7 MB before it's encoded.
export const MAX_BASE64_DOCUMENT_BYTES = 7 * 1024 * 1024;

const HOSTS: { [region: string]: { standard: string; sync: string } } = {
	us: { standard: 'api.docspring.com', sync: 'sync.api.docspring.com' },
	eu: { standard: 'api-eu.docspring.com', sync: 'sync.api-eu.docspring.com' },
};

export function isSelfHosted(credentials: DocSpringCredentials): boolean {
	return (credentials.region || 'us').toLowerCase() === 'self_hosted';
}

// Region → origin. US and EU have a standard host and a sync host (for requests that wait for PDFs); a self-hosted
// install uses its one custom host for both.
export function resolveBaseUrl(credentials: DocSpringCredentials, sync: boolean, node: INode): string {
	const region = (credentials.region || 'us').toLowerCase();
	if (region === 'self_hosted') {
		const host = (credentials.customHost || '').trim().replace(/\/+$/, '');
		if (!host) {
			throw new NodeOperationError(
				node,
				'Enter your DocSpring URL (such as https://docspring.example.com) as the Self-Hosted Host in the DocSpring credential.',
			);
		}
		return host.includes('://') ? host : `https://${host}`;
	}
	const entry = HOSTS[region];
	if (!entry) {
		throw new NodeOperationError(node, `Unknown DocSpring region "${credentials.region}" in the credential`);
	}
	return `https://${sync ? entry.sync : entry.standard}`;
}

// An ID for a URL path. encodeURIComponent leaves "." and ".." as they are, and the URL would resolve them to
// another path (a submission ID of ".." would make Expire Submission call DELETE /api/v2/), so they're rejected.
export function encodeId(id: string, label: string, node: INode, itemIndex?: number): string {
	const trimmed = String(id).trim();
	if (trimmed === '.' || trimmed === '..') {
		throw new NodeOperationError(node, `${label} can't be "${trimmed}"`, { itemIndex });
	}
	return encodeURIComponent(id);
}

// A 429 means DocSpring didn't process the request (test API tokens make 5 requests a minute, with bursts of 15),
// so it's sent again after Retry-After, up to `maxRetries` times while each wait is `maxWaitSeconds` or less. Tests
// replace `wait`.
/** @public The tests replace `wait` through the built file, which knip doesn't follow. */
export const rateLimitRetry = {
	maxRetries: 3,
	maxWaitSeconds: 60,
	wait: async (seconds: number): Promise<void> => await sleep(seconds * 1000),
};

// Retry-After in whole seconds, rounded up: at least 1, and 1 when it's missing or isn't a number.
export function retryAfterSeconds(headers: unknown): number {
	let value: unknown;
	if (isObject(headers)) {
		const key = Object.keys(headers).find((name) => name.toLowerCase() === 'retry-after');
		value = key === undefined ? undefined : headers[key];
	}
	if (Array.isArray(value)) value = value[0];
	const text = value === undefined || value === null ? '' : String(value).trim();
	const seconds = Number(text);
	if (!text || !Number.isFinite(seconds)) return 1;
	return Math.max(1, Math.ceil(seconds));
}

// Calls DocSpring API v2 with the credential's Basic auth, retrying a 429 (see rateLimitRetry). HTTP errors become
// a NodeApiError with DocSpring's error message, details and request ID.
export async function docSpringApiRequest(
	this: DocSpringContext,
	request: ApiRequest,
	itemIndex?: number,
): Promise<any> {
	const node = this.getNode();
	const credentials = (await this.getCredentials('docSpringApi')) as DocSpringCredentials;
	const baseUrl = resolveBaseUrl(credentials, request.sync === true, node);

	const options: IHttpRequestOptions = {
		method: request.method,
		url: `${baseUrl}${API_PATH_PREFIX}${request.path}`,
		headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};
	if (request.qs && Object.keys(request.qs).length) options.qs = request.qs;
	if (request.body !== undefined) options.body = request.body;

	let response: IN8nHttpFullResponse;
	for (let retries = 0; ; retries++) {
		try {
			response = (await this.helpers.httpRequestWithAuthentication.call(this, 'docSpringApi', {
				...options,
				headers: { ...options.headers },
			})) as IN8nHttpFullResponse;
		} catch (error) {
			// Both constructors return an error that's already of their class unchanged.
			if (error instanceof NodeOperationError) throw new NodeOperationError(node, error, { itemIndex });
			throw new NodeApiError(node, error as JsonObject, { itemIndex });
		}
		if (Number(response?.statusCode) !== 429 || retries >= rateLimitRetry.maxRetries) break;
		const seconds = retryAfterSeconds(response.headers);
		if (seconds > rateLimitRetry.maxWaitSeconds) break;
		await rateLimitRetry.wait(seconds);
	}

	const status = Number(response?.statusCode);
	if (status >= 400) {
		const text = formatApiError(status, response.body, isSelfHosted(credentials));
		const errorBody = isObject(response.body) ? (response.body as JsonObject) : { body: String(response.body) };
		throw new NodeApiError(node, errorBody, {
			message: text.message,
			description: text.description,
			httpCode: String(status),
			itemIndex,
		});
	}
	return response.body;
}

// Follows `next_cursor` until `max` items (or every item) have been fetched.
export async function docSpringApiRequestAllItems(
	this: DocSpringContext,
	request: ApiRequest,
	max: number,
	itemIndex?: number,
): Promise<IDataObject[]> {
	const results: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const remaining = max - results.length;
		const qs: IDataObject = { ...request.qs, limit: Math.max(1, Math.min(PAGE_SIZE, remaining)) };
		if (cursor) qs.cursor = cursor;
		const page = await docSpringApiRequest.call(this, { ...request, qs }, itemIndex);
		const data = isObject(page) && Array.isArray(page.data) ? (page.data as IDataObject[]) : [];
		results.push(...data);
		cursor = isObject(page) && typeof page.next_cursor === 'string' && page.next_cursor ? page.next_cursor : undefined;
		if (data.length === 0) break;
	} while (cursor && results.length < max);
	return results.slice(0, max);
}

// ─── Template schema → n8n fields ─────────────────────────────────────────────

function schemaType(prop: IDataObject): string | undefined {
	return Array.isArray(prop.type)
		? (prop.type as string[]).find((type) => type !== 'null')
		: (prop.type as string | undefined);
}

// Turns a template's JSON Schema (GET /templates/{id}/schema) into resource mapper fields. `allOptional` makes
// every field optional (Create Signature Request and Check Data). Date fields are text inputs that say the format
// API v2 takes; checkbox fields are a Leave Blank / True / False choice; nested objects and lists are JSON inputs.
export function schemaToResourceMapperFields(schema: unknown, allOptional = false): IDataObject[] {
	const properties = isObject(schema) && isObject(schema.properties) ? schema.properties : {};
	const required = new Set(isObject(schema) && Array.isArray(schema.required) ? (schema.required as string[]) : []);

	return Object.keys(properties).map((name) => {
		const prop = isObject(properties[name]) ? (properties[name] as IDataObject) : {};
		const type = schemaType(prop);
		const field: IDataObject = {
			id: name,
			displayName: name,
			required: allOptional ? false : required.has(name),
			defaultMatch: false,
			display: true,
			type: 'string',
		};
		if (Array.isArray(prop.enum)) {
			field.type = 'options';
			field.options = (prop.enum as unknown[])
				.filter((value) => value !== null)
				.map((value) => ({ name: String(value), value }));
		} else if (type === 'integer' || type === 'number') {
			field.type = 'number';
		} else if (type === 'boolean') {
			// A checkbox. n8n's resource mapper gives a boolean field a default of false, and API v2 treats false as a
			// prefilled value (a signer's field with one is a 422), so it's a choice that starts blank. An options field
			// gets no default (null), and blank ("") is left out of the data.
			field.type = 'options';
			field.options = [
				{ name: 'Leave Blank', value: '', description: "Don't send a value for this field" },
				{ name: 'True', value: true },
				{ name: 'False', value: false },
			];
			field.defaultValue = null;
		} else if (type === 'object') {
			field.type = 'object';
		} else if (type === 'array') {
			field.type = 'array';
		} else if (type === 'string' && prop.format === 'date-time') {
			field.type = 'dateTime';
		} else if (type === 'string' && prop.format === 'date') {
			field.displayName = `${name} (YYYY-MM-DD)`;
		}
		return field;
	});
}

// The names a signer can be given to fill in, from a template's fields (GET /templates/{id}/fields): each name once,
// in the API's order, without static fields, combined fields or @@ submission details, which take no value.
export function signerFieldNames(fields: unknown): string[] {
	const names: string[] = [];
	for (const field of Array.isArray(fields) ? fields : []) {
		if (!isObject(field)) continue;
		const name = field.name;
		if (typeof name !== 'string' || !name) continue;
		if (field.static === true || field.type === 'combined' || name.startsWith('@@')) continue;
		if (!names.includes(name)) names.push(name);
	}
	return names;
}

export function folderPath(folder: IDataObject): string {
	const parent = typeof folder.path === 'string' && folder.path !== '/' ? folder.path : '';
	return `${parent}/${folder.name ?? folder.id}`;
}

// ─── Webhook events ───────────────────────────────────────────────────────────

// A version 4 webhook delivery as received, plus `resource_type` (the event name before the first dot) and
// `resource_id` (the resource's ID). `id` stays the event ID, which is the same when a delivery is retried.
export function flattenDelivery(body: unknown): IDataObject {
	const event = isObject(body) ? body : {};
	const { id, event_type: eventType, created_at: createdAt, data, ...rest } = event;
	const resourceType = typeof eventType === 'string' && eventType.includes('.') ? eventType.split('.')[0] : null;
	const resourceId = isObject(data) && data.id !== undefined ? data.id : null;
	return {
		id,
		event_type: eventType,
		created_at: createdAt,
		resource_type: resourceType,
		resource_id: resourceId,
		data,
		...rest,
	};
}

// The request body exactly as received, which the signature covers. n8n reads it into `rawBody` (a Buffer) before it
// parses the JSON; `readRawBody()` reads it when that hasn't happened yet. Undefined when neither is there.
export async function rawRequestBody(request: unknown): Promise<Buffer | string | undefined> {
	const req = (request || {}) as { rawBody?: unknown; readRawBody?: () => Promise<void> };
	if (req.rawBody === undefined && typeof req.readRawBody === 'function') await req.readRawBody();
	const raw = req.rawBody;
	return Buffer.isBuffer(raw) || typeof raw === 'string' ? raw : undefined;
}

// Checks an X-DocSpring-Signature header (`t=<unix time>,v1=<hex>`): v1 is the HMAC-SHA256, in hex, of
// "<t>.<raw body>" with the webhook's secret. The header can hold several v1 values (while a secret is being
// replaced), and any of them can match. Each is compared in constant time. The timestamp's age isn't checked.
export function verifyWebhookSignature(secret: string, header: unknown, rawBody: Buffer | string): boolean {
	const text = Array.isArray(header) ? header.join(',') : typeof header === 'string' ? header : '';
	let timestamp: string | undefined;
	const signatures: string[] = [];
	for (const part of text.split(',')) {
		const separator = part.indexOf('=');
		if (separator < 0) continue;
		const key = part.slice(0, separator).trim();
		const value = part.slice(separator + 1).trim();
		if (key === 't' && timestamp === undefined) timestamp = value;
		if (key === 'v1' && value) signatures.push(value);
	}
	if (!timestamp || signatures.length === 0) return false;

	const expected = Buffer.from(createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex'));
	return signatures.some((signature) => {
		const given = Buffer.from(signature);
		return given.length === expected.length && timingSafeEqual(given, expected);
	});
}
