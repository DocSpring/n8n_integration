import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

// The helpers every operation in operations.ts uses to read its parameters and call the API.
import { recordFailure } from './errors';
import type { ErrorText, RecordKind } from './errors';
import type { ApiRequest } from './GenericFunctions';
import {
	MAX_BASE64_DOCUMENT_BYTES,
	ROOT_FOLDER,
	docSpringApiRequest,
	docSpringApiRequestAllItems,
	encodeId,
} from './GenericFunctions';
import { parseJsonObject, parseList, toBoolean, toInteger, withoutEmptyValues } from './params';

export type Result = IDataObject | IDataObject[];
export type Operation = (this: IExecuteFunctions, i: number) => Promise<Result>;

// ─── Parameter helpers ────────────────────────────────────────────────────────

export function stringParam(ctx: IExecuteFunctions, name: string, i: number): string {
	const value = ctx.getNodeParameter(name, i, '') as unknown;
	return value === undefined || value === null ? '' : String(value).trim();
}

export function requiredString(ctx: IExecuteFunctions, name: string, label: string, i: number): string {
	const value = stringParam(ctx, name, i);
	if (!value) throw new NodeOperationError(ctx.getNode(), `Enter the ${label}`, { itemIndex: i });
	return value;
}

export function templateIdParam(ctx: IExecuteFunctions, i: number, required = true, name = 'templateId'): string {
	const value = ctx.getNodeParameter(name, i, '', { extractValue: true }) as unknown;
	const id = value === undefined || value === null ? '' : String(value).trim();
	if (!id && required) throw new NodeOperationError(ctx.getNode(), 'Choose a template', { itemIndex: i });
	return id;
}

export function optionsParam(ctx: IExecuteFunctions, i: number, name = 'options'): IDataObject {
	return (ctx.getNodeParameter(name, i, {}) as IDataObject) || {};
}

export function versionQuery(ctx: IExecuteFunctions, i: number): IDataObject {
	const version = stringParam(ctx, 'options.templateVersion', i);
	return version ? { version } : {};
}

export function waitQuery(ctx: IExecuteFunctions, options: IDataObject, i: number): IDataObject {
	const wait = options.wait === undefined ? true : toBoolean(options.wait, 'Wait', ctx.getNode(), i);
	return { wait };
}

export function throwFailure(ctx: IExecuteFunctions, failure: ErrorText | undefined, i: number): void {
	if (failure) {
		throw new NodeOperationError(ctx.getNode(), failure.message, { itemIndex: i, description: failure.description });
	}
}

// An ID for a URL path: encoded, and never "." or "..".
export function pathId(ctx: IExecuteFunctions, id: string, label: string, i: number): string {
	return encodeId(id, label, ctx.getNode(), i);
}

export async function request(ctx: IExecuteFunctions, apiRequest: ApiRequest, i: number): Promise<any> {
	return docSpringApiRequest.call(ctx, apiRequest, i);
}

// Creates a record and fails when it comes back in a failure state.
export async function create(
	ctx: IExecuteFunctions,
	apiRequest: ApiRequest,
	kind: RecordKind,
	i: number,
): Promise<IDataObject> {
	const record = (await request(ctx, apiRequest, i)) as IDataObject;
	throwFailure(ctx, recordFailure(kind, record), i);
	return record;
}

// The template data from the resource mapper, without the fields left empty.
export function templateData(ctx: IExecuteFunctions, i: number): IDataObject {
	const mapper = ctx.getNodeParameter('templateData', i, {}) as { value?: IDataObject | null };
	return withoutEmptyValues(mapper?.value);
}

export function testBody(ctx: IExecuteFunctions, i: number): IDataObject {
	// API v2 rejects `test: false` from a test API token, so `test` is only sent when it's true.
	return toBoolean(ctx.getNodeParameter('test', i, false), 'Test', ctx.getNode(), i) ? { test: true } : {};
}

export function commonSubmissionOptions(ctx: IExecuteFunctions, options: IDataObject, i: number): IDataObject {
	const node = ctx.getNode();
	const body: IDataObject = {};
	if (options.editable !== undefined) body.editable = toBoolean(options.editable, 'Editable', node, i);
	if (options.password) body.password = String(options.password);
	const expiresIn = toInteger(options.expiresIn, 'Expires In', node, i);
	if (expiresIn !== undefined) body.expires_in = expiresIn;
	const fieldOverrides = parseJsonObject(options.fieldOverrides, 'Field Overrides', node, i);
	if (fieldOverrides) body.field_overrides = fieldOverrides;
	const metadata = parseJsonObject(options.metadata, 'Metadata', node, i);
	if (metadata) body.metadata = metadata;
	const outputFormats = parseList(options.outputFormats);
	if (outputFormats.length) body.output_formats = outputFormats;
	return body;
}

// The Signers collection as API v2 signature requests. Each one needs fields and an auth type, and OAuth needs a
// provider. Optional values left empty aren't sent.
export function signatureRequests(ctx: IExecuteFunctions, i: number, required: boolean): IDataObject[] | undefined {
	const node = ctx.getNode();
	const rows = (ctx.getNodeParameter('signers.signer', i, []) as IDataObject[]) || [];
	if (rows.length === 0) {
		if (required) throw new NodeOperationError(node, 'Add at least one signer', { itemIndex: i });
		return undefined;
	}
	return rows.map((row, index) => {
		const signer = `Signer ${index + 1}`;
		const fields = parseList(row.fields);
		if (fields.length === 0) {
			throw new NodeOperationError(node, `Choose the fields that ${signer} fills in`, { itemIndex: i });
		}
		const authType = String(row.authType || 'email_link');
		const entry: IDataObject = { fields, auth_type: authType };
		// 0 (the default) is no step: without steps, people sign in the order of the list.
		const signingStep = toInteger(row.signingStep, `${signer}: Signing Step`, node, i);
		if (signingStep) entry.signing_step = signingStep;
		for (const [key, apiKey] of [
			['name', 'name'],
			['email', 'email'],
			['role', 'role'],
		]) {
			const value = row[key] === undefined || row[key] === null ? '' : String(row[key]).trim();
			if (value) entry[apiKey] = value;
		}
		if (authType === 'oauth') {
			const provider = row.authProvider === undefined ? '' : String(row.authProvider).trim();
			if (!provider) {
				throw new NodeOperationError(node, `${signer} uses OAuth: enter its Auth Provider, such as google`, {
					itemIndex: i,
				});
			}
			entry.auth_provider = provider;
		}
		if (toBoolean(row.prefilledValuesEditable, 'Prefilled Values Editable', node, i)) {
			entry.prefilled_values_editable = true;
		}
		if (toBoolean(row.ignoreUnknownFields, 'Ignore Unknown Fields', node, i)) entry.ignore_unknown_fields = true;
		return entry;
	});
}

// A template's PDF: base64 from an input binary field, or an https:// URL.
export async function documentBody(ctx: IExecuteFunctions, i: number, options: IDataObject): Promise<IDataObject> {
	const node = ctx.getNode();
	const body: IDataObject = {};
	if (stringParam(ctx, 'documentSource', i) === 'url') {
		body.document_url = requiredString(ctx, 'documentUrl', 'PDF URL', i);
	} else {
		const propertyName = requiredString(ctx, 'binaryPropertyName', 'Input Binary Field', i);
		const binary = ctx.helpers.assertBinaryData(i, propertyName);
		const buffer = await ctx.helpers.getBinaryDataBuffer(i, propertyName);
		if (buffer.length > MAX_BASE64_DOCUMENT_BYTES) {
			throw new NodeOperationError(
				node,
				`The PDF is ${(buffer.length / 1024 / 1024).toFixed(1)} MB. A PDF from a binary file can be up to 7 MB: use a PDF URL for a larger one.`,
				{ itemIndex: i },
			);
		}
		body.document_base64 = buffer.toString('base64');
		body.filename = binary.fileName || 'document.pdf';
	}
	const filename = options.filename === undefined ? '' : String(options.filename).trim();
	if (filename) body.filename = filename;
	return body;
}

export function folderValue(value: unknown): string | null | undefined {
	const id = value === undefined || value === null ? '' : String(value).trim();
	if (!id) return undefined;
	return id === ROOT_FOLDER ? null : id;
}

export async function list(ctx: IExecuteFunctions, apiRequest: ApiRequest, i: number): Promise<IDataObject[]> {
	const returnAll = toBoolean(ctx.getNodeParameter('returnAll', i, false), 'Return All', ctx.getNode(), i);
	const limit = returnAll
		? Infinity
		: (toInteger(ctx.getNodeParameter('limit', i, 50), 'Limit', ctx.getNode(), i) ?? 50);
	return docSpringApiRequestAllItems.call(ctx, apiRequest, limit, i);
}

// The submission's email settings: `send_email`, the signing order, and DocSpring's email options when it emails the
// signers. Only options with a value are sent: the API refuses blank ones, and all of them when it emails nobody.
export function emailSettings(ctx: IExecuteFunctions, i: number): IDataObject {
	const node = ctx.getNode();
	const mode = stringParam(ctx, 'sendEmail', i) || 'docspring';
	if (mode !== 'docspring' && mode !== 'self') {
		throw new NodeOperationError(node, `Emails to Signers must be docspring or self, not "${mode}"`, { itemIndex: i });
	}
	const body: IDataObject = { send_email: mode === 'docspring' };
	const signingOrder = stringParam(ctx, 'signingOrder', i);
	if (signingOrder) body.signing_order = signingOrder;
	if (mode === 'self') return body;

	const options = optionsParam(ctx, i, 'emailOptions');
	const text = (value: unknown) => (value === undefined || value === null ? '' : String(value).trim());
	if (text(options.emailSubject)) body.email_subject = text(options.emailSubject);
	if (text(options.emailMessage)) body.email_message = text(options.emailMessage);
	// Each address once: the API refuses a list with repeats.
	const cc = [...new Set(parseList(options.cc))];
	if (cc.length) body.cc = cc;
	if (text(options.replyTo)) body.reply_to = text(options.replyTo);
	const notificationEmails = [...new Set(parseList(options.notificationEmails))];
	if (notificationEmails.length) body.notification_emails = notificationEmails;
	if (options.notifyWhenSigned !== undefined) {
		body.notify_when_signed = toBoolean(options.notifyWhenSigned, 'Notify When Each Person Signs', node, i);
	}
	const reminder = ((options.reminders as IDataObject | undefined)?.reminder ?? undefined) as IDataObject | undefined;
	if (reminder) {
		body.reminders = {
			interval_days: toInteger(reminder.intervalDays, 'Days Between Reminders', node, i),
			max_count: toInteger(reminder.maxCount, 'Most Reminders per Person', node, i),
		};
	}
	return body;
}
