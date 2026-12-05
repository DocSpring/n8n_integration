// DocSpring API errors and failed records, as the text n8n shows.
import type { IDataObject } from 'n8n-workflow';

import { isObject } from './params';
import { NO_API_V2_MESSAGE } from './version';

export interface ErrorText {
	message: string;
	description?: string;
}

const ERROR_RECORD_LABELS: Array<[string, string]> = [
	['submission_id', 'Submission'],
	['submission_batch_id', 'Submission batch'],
	['combined_pdf_id', 'Combined PDF'],
	['template_id', 'Template'],
];

const POLLING_TIMEOUT_MESSAGES: Array<[string, (id: string) => string]> = [
	[
		'submission_id',
		(id) =>
			`The PDF wasn't ready in time. Get it later with Get Submission (${id}), or use the submission.processed trigger.`,
	],
	[
		'submission_batch_id',
		(id) =>
			`The PDFs weren't ready in time. Get them later with Get Submission Batch (${id}), or use the submission_batch.processed trigger.`,
	],
	[
		'combined_pdf_id',
		(id) =>
			`The combined PDF wasn't ready in time. Get it later with Get Combined PDF (${id}), or use the combined_pdf.processed trigger.`,
	],
	[
		'template_id',
		(id) => `The template's PDF wasn't processed in time. Get the template later with Get Template (${id}).`,
	],
];

// API v2 builds most error messages from the first three details: "Invalid request: /name is required; /size must be
// an integer (and 2 more)". A detail the message already has gets no line of its own, unless it adds a submission ID
// (a batch's).
function inMessage(detail: IDataObject, message: string): boolean {
	if (detail.submission_id) return false;
	if (typeof detail.message !== 'string' || !detail.message) return false;
	const where =
		detail.pointer === ''
			? 'the request body'
			: typeof detail.pointer === 'string' && detail.pointer
				? detail.pointer
				: typeof detail.parameter === 'string'
					? detail.parameter
					: '';
	return message.includes(`${where} ${detail.message}`.trim());
}

// Turns an API v2 error response into the text the node shows:
//   DocSpring API error <status> <code>: <message>
//   <pointer or parameter>: <detail message>   (one line per detail)
//   Submission: <submission_id>                (or the other record IDs)
//   Request ID: <request_id>
// The first line is the message; the rest is the description.
export function formatApiError(status: number, body: unknown, selfHosted: boolean): ErrorText {
	const error = isObject(body) && isObject(body.error) ? body.error : undefined;
	if (!error) {
		if (status === 404 && selfHosted) return { message: NO_API_V2_MESSAGE };
		const text = typeof body === 'string' ? body.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
		return { message: `DocSpring API error ${status}${text ? `: ${text}` : ''}` };
	}

	const code = typeof error.code === 'string' ? error.code : 'unknown_error';
	const message = typeof error.message === 'string' ? error.message : 'No error message';
	const requestId = typeof error.request_id === 'string' ? error.request_id : undefined;

	if (code === 'polling_timeout') {
		for (const [key, text] of POLLING_TIMEOUT_MESSAGES) {
			if (typeof error[key] === 'string' && error[key]) {
				return {
					message: text(error[key] as string),
					description: requestId ? `Request ID: ${requestId}` : undefined,
				};
			}
		}
	}

	const lines: string[] = [];
	const details = Array.isArray(error.details) ? error.details : [];
	for (const detail of details) {
		if (!isObject(detail) || inMessage(detail, message)) continue;
		const where =
			typeof detail.pointer === 'string' && detail.pointer !== ''
				? detail.pointer
				: typeof detail.parameter === 'string'
					? detail.parameter
					: '';
		const detailMessage = typeof detail.message === 'string' ? detail.message : String(detail.code ?? '');
		const submission = typeof detail.submission_id === 'string' ? ` (Submission: ${detail.submission_id})` : '';
		lines.push(`${where ? `${where}: ` : ''}${detailMessage}${submission}`);
	}
	for (const [key, label] of ERROR_RECORD_LABELS) {
		if (typeof error[key] === 'string' && error[key]) lines.push(`${label}: ${error[key]}`);
	}
	if (requestId) lines.push(`Request ID: ${requestId}`);

	return {
		message: `DocSpring API error ${status} ${code}: ${message}`,
		description: lines.length ? lines.join('\n') : undefined,
	};
}

// The whole error text, for continueOnFail output and for wrapping one error in another.
export function errorText(error: unknown): string {
	const err = error as { message?: string; description?: string | null };
	const message = err?.message ?? String(error);
	return err?.description ? `${message}\n${err.description}` : message;
}

// ─── Failed records (a 201 whose state is a failure) ──────────────────────────

const SUBMISSION_FAILURE_STATES = ['error', 'syntax_error', 'image_download_failed', 'image_processing_failed'];
const TEMPLATE_DOCUMENT_FAILURE_STATES = ['password_required', 'malformed_pdf', 'unknown_error', 'download_failed'];

export type RecordKind = 'submission' | 'submissionBatch' | 'combinedPdf' | 'template';

// Returns the error to show when a created record came back in a failure state.
export function recordFailure(kind: RecordKind, record: unknown): ErrorText | undefined {
	if (!isObject(record)) return undefined;
	const id = String(record.id ?? '');
	const errorMessage = (value: unknown) => (typeof value === 'string' && value ? value : 'No error message');

	if (kind === 'submission' && SUBMISSION_FAILURE_STATES.includes(record.state as string)) {
		return {
			message: `DocSpring couldn't generate the PDF (state: ${record.state}): ${errorMessage(record.error_message)}`,
			description: `Submission: ${id}`,
		};
	}
	if (kind === 'combinedPdf' && record.state === 'error') {
		return {
			message: `DocSpring couldn't combine the PDFs (state: error): ${errorMessage(record.error_message)}`,
			description: `Combined PDF: ${id}`,
		};
	}
	if (kind === 'submissionBatch' && record.state === 'error') {
		const submissions = Array.isArray(record.submissions) ? (record.submissions as IDataObject[]) : [];
		const failed = submissions.filter((s) => isObject(s) && SUBMISSION_FAILURE_STATES.includes(s.state as string));
		const lines = failed.map((s) => `${s.id} (state: ${s.state}): ${errorMessage(s.error_message)}`);
		lines.push(`Submission batch: ${id}`);
		return {
			message: `DocSpring couldn't generate ${failed.length || 'some'} of the ${submissions.length || record.total_count} PDFs in the batch (state: error)`,
			description: lines.join('\n'),
		};
	}
	if (kind === 'template' && isObject(record.document)) {
		const document = record.document;
		if (TEMPLATE_DOCUMENT_FAILURE_STATES.includes(document.state as string)) {
			return {
				message: `DocSpring couldn't process the template's PDF (state: ${document.state}): ${errorMessage(document.error_message)}`,
				description: `Template: ${id}`,
			};
		}
	}
	return undefined;
}

// Returns the error to show when Generate Files couldn't make one of the formats.
export function generatedFilesFailure(submission: unknown, formats: string[]): ErrorText | undefined {
	if (!isObject(submission) || !isObject(submission.files)) return undefined;
	for (const format of formats) {
		const file = submission.files[format];
		if (isObject(file) && file.state === 'error') {
			const message =
				typeof file.error_message === 'string' && file.error_message ? file.error_message : 'No error message';
			return {
				message: `DocSpring couldn't make the ${format} files (state: error): ${message}`,
				description: `Submission: ${submission.id}`,
			};
		}
	}
	return undefined;
}
