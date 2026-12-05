// The DocSpring node's signature request, template, field and folder operations, IDs in paths, rate limits and
// n8n's layout rules. Submissions and API errors are in node.test.js.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { TEMPLATE, createExecuteContext, run, submission } = require('./helpers');
const { DocSpring } = require('../dist/nodes/DocSpring/DocSpring.node.js');

describe('Signature Request', () => {
	const createParams = (overrides = {}) => ({
		resource: 'signatureRequest',
		operation: 'create',
		templateId: TEMPLATE,
		templateData: { value: { company: 'Acme', empty: '' } },
		signers: {
			signer: [
				{
					name: 'Jane',
					email: 'jane@example.com',
					fields: ['signature', 'date'],
					authType: 'email_link',
					role: '',
					authProvider: 'ignored',
					prefilledValuesEditable: true,
					ignoreUnknownFields: false,
				},
				{ email: 'sam@example.com', fields: 'initials', authType: 'oauth', authProvider: 'google' },
			],
		},
		sendEmail: 'self',
		signingLinkType: 'email',
		test: false,
		options: {},
		...overrides,
	});
	const created = submission({
		id: 'sub_2',
		state: 'waiting_for_signature_requests',
		signature_requests: [{ id: 'srq_1' }, { id: 'srq_2' }],
	});

	test('creates the submission on the standard host and, when you send the links, a signing link for each signer', async () => {
		const { output, requests } = await run({
			params: createParams(),
			responses: [
				{ statusCode: 201, body: created },
				{ statusCode: 201, body: { id: 't1', signature_request_url: 'https://app.docspring.com/sign/1' } },
				{ statusCode: 201, body: { id: 't2', signature_request_url: 'https://app.docspring.com/sign/2' } },
			],
		});
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/templates/tpl_123/submissions');
		assert.equal(requests[0].qs, undefined);
		assert.deepEqual(requests[0].body, {
			data: { company: 'Acme' },
			signature_requests: [
				{
					fields: ['signature', 'date'],
					auth_type: 'email_link',
					name: 'Jane',
					email: 'jane@example.com',
					prefilled_values_editable: true,
				},
				{ fields: ['initials'], auth_type: 'oauth', email: 'sam@example.com', auth_provider: 'google' },
			],
			send_email: false,
		});
		assert.equal(requests[1].url, 'https://api.docspring.com/api/v2/signature_requests/srq_1/tokens');
		assert.deepEqual(requests[1].body, { type: 'email' });
		assert.equal(requests[2].url, 'https://api.docspring.com/api/v2/signature_requests/srq_2/tokens');
		assert.deepEqual(output[0].signature_requests, [
			{ id: 'srq_1', signing_url: 'https://app.docspring.com/sign/1' },
			{ id: 'srq_2', signing_url: 'https://app.docspring.com/sign/2' },
		]);
		assert.equal(output[0].first_signature_request_id, 'srq_1');
		assert.equal(output[0].first_signing_url, 'https://app.docspring.com/sign/1');
		assert.equal('data_requests' in output[0], false);
	});

	test('leaves out checkbox fields left blank, and sends true and false as booleans', async () => {
		const { requests } = await run({
			params: createParams({
				templateData: {
					mappingMode: 'defineBelow',
					value: { agree: '', subscribe: true, terms: false, company: 'Acme' },
				},
				signingLinkType: 'none',
			}),
			responses: [{ statusCode: 201, body: created }],
		});
		assert.deepEqual(requests[0].body.data, { subscribe: true, terms: false, company: 'Acme' });
	});

	test('creates no links when Signing Links is None', async () => {
		const { output, requests } = await run({
			params: createParams({ signingLinkType: 'none' }),
			responses: [{ statusCode: 201, body: created }],
		});
		assert.equal(requests.length, 1);
		assert.equal(output[0].first_signing_url, null);
	});

	test('lets DocSpring email the signers by default, and makes no signing links', async () => {
		const params = createParams({
			signers: {
				signer: [
					{ email: 'jane@example.com', fields: ['signature'], authType: 'email_link' },
					{ email: 'sam@example.com', fields: ['initials'], authType: 'email_link' },
				],
			},
		});
		delete params.sendEmail;
		const { output, requests } = await run({ params, responses: [{ statusCode: 201, body: created }] });
		assert.equal(requests.length, 1);
		assert.equal(requests[0].body.send_email, true);
		assert.deepEqual(
			output[0].signature_requests.map((request) => request.signing_url),
			[null, null],
		);
		assert.equal(output[0].first_signature_request_id, 'srq_1');
		assert.equal(output[0].first_signing_url, null);
	});

	test("sends DocSpring's email options, the signing order and each signer's step, leaving out empty ones and repeated addresses", async () => {
		const { requests } = await run({
			params: createParams({
				sendEmail: 'docspring',
				signingOrder: 'sequential',
				emailOptions: {
					emailSubject: ' Please sign {{ document.name }} ',
					emailMessage: 'Sign by Friday.',
					cc: 'records@example.com, legal@example.com, records@example.com',
					replyTo: ' ',
					notificationEmails: 'ops@example.com\nops@example.com',
					notifyWhenSigned: true,
					reminders: { reminder: { intervalDays: 3, maxCount: 2 } },
				},
				signers: {
					signer: [
						{ email: 'jane@example.com', fields: ['signature'], authType: 'email_link', signingStep: 1 },
						{ email: 'sam@example.com', fields: ['initials'], authType: 'email_link', signingStep: 2 },
					],
				},
			}),
			responses: [{ statusCode: 201, body: created }],
		});
		assert.equal(requests.length, 1);
		assert.deepEqual(requests[0].body, {
			data: { company: 'Acme' },
			signature_requests: [
				{ fields: ['signature'], auth_type: 'email_link', signing_step: 1, email: 'jane@example.com' },
				{ fields: ['initials'], auth_type: 'email_link', signing_step: 2, email: 'sam@example.com' },
			],
			send_email: true,
			signing_order: 'sequential',
			email_subject: 'Please sign {{ document.name }}',
			email_message: 'Sign by Friday.',
			cc: ['records@example.com', 'legal@example.com'],
			notification_emails: ['ops@example.com'],
			notify_when_signed: true,
			reminders: { interval_days: 3, max_count: 2 },
		});
	});

	test("leaves out DocSpring's email options when you send the links, which the API refuses then", async () => {
		const { requests } = await run({
			params: createParams({
				signingOrder: 'sequential',
				signingLinkType: 'none',
				emailOptions: { emailSubject: 'Left over', cc: 'records@example.com', notifyWhenSigned: true },
				signers: { signer: [{ fields: ['signature'], authType: 'password', signingStep: 0 }] },
			}),
			responses: [{ statusCode: 201, body: created }],
		});
		assert.deepEqual(requests[0].body, {
			data: { company: 'Acme' },
			signature_requests: [{ fields: ['signature'], auth_type: 'password' }],
			send_email: false,
			signing_order: 'sequential',
		});
	});

	test('refuses an unknown Emails to Signers value before sending anything', async () => {
		await assert.rejects(
			run({ params: createParams({ sendEmail: 'yes' }) }),
			/Emails to Signers must be docspring or self, not "yes"/,
		);
	});

	test("shows DocSpring's email options only with its emails, and the link type only when you send the links", () => {
		const { properties } = new DocSpring().description;
		const create = properties.filter(
			(p) =>
				p.displayOptions?.show?.resource?.[0] === 'signatureRequest' &&
				p.displayOptions?.show?.operation?.[0] === 'create',
		);
		const byName = Object.fromEntries(create.map((p) => [p.name, p]));
		assert.equal(byName.sendEmail.default, 'docspring');
		assert.deepEqual(byName.emailOptions.displayOptions.show.sendEmail, ['docspring']);
		assert.deepEqual(byName.signingLinkType.displayOptions.show.sendEmail, ['self']);
		assert.equal(byName.signingOrder.displayOptions.show.sendEmail, undefined);
		const signerValues = byName.signers.options[0].values.map((value) => value.name);
		assert.ok(signerValues.includes('signingStep'));
	});

	test('requires fields for each signer, and a provider for OAuth', async () => {
		await assert.rejects(
			run({
				params: createParams({ signers: { signer: [{ email: 'a@example.com', fields: [], authType: 'email_link' }] } }),
			}),
			/Choose the fields that Signer 1 fills in/,
		);
		await assert.rejects(
			run({ params: createParams({ signers: { signer: [{ fields: ['a'], authType: 'oauth', authProvider: ' ' }] } }) }),
			/Signer 1 uses OAuth: enter its Auth Provider/,
		);
		await assert.rejects(run({ params: createParams({ signers: {} }) }), /Add at least one signer/);
	});

	test('says which submission was created when a signing link fails', async () => {
		await assert.rejects(
			run({
				params: createParams(),
				responses: [
					{ statusCode: 201, body: created },
					{
						statusCode: 403,
						body: { error: { code: 'forbidden', message: 'Use a live API token', details: [], request_id: 'req_4' } },
					},
				],
			}),
			(error) => {
				assert.match(
					error.message,
					/DocSpring created submission sub_2, but couldn't create a signing link for signature request srq_1/,
				);
				assert.match(error.description, /DocSpring API error 403 forbidden: Use a live API token/);
				return true;
			},
		);
	});

	test('Create Signing Link sends the type in the body and returns the token', async () => {
		const token = { id: 't1', type: 'api', signature_request_url: 'https://app.docspring.com/sign/1' };
		const { output, requests } = await run({
			params: {
				resource: 'signatureRequest',
				operation: 'createSigningLink',
				signatureRequestId: 'srq_1',
				linkType: 'api',
			},
			responses: [{ statusCode: 201, body: token }],
		});
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/signature_requests/srq_1/tokens');
		assert.equal(requests[0].qs, undefined);
		assert.deepEqual(requests[0].body, { type: 'api' });
		assert.deepEqual(output, [token]);
	});
});

describe('Template', () => {
	test('Create sends a PDF from a binary field as base64, with field detection', async () => {
		const pdf = Buffer.from('%PDF-1.4 test');
		const { requests } = await run({
			params: {
				resource: 'template',
				operation: 'create',
				name: 'Lease',
				templateType: 'pdf',
				documentSource: 'binary',
				binaryPropertyName: 'data',
				detectFields: true,
				fieldDetectionOptions: { fieldNaming: 'preserve' },
				options: { folderId: 'fld_1' },
			},
			binary: { data: { data: pdf.toString('base64'), fileName: 'lease.pdf', mimeType: 'application/pdf' } },
			responses: [{ statusCode: 201, body: { id: 'tpl_9', document: { state: 'processed' } } }],
		});
		assert.equal(requests[0].url, 'https://sync.api.docspring.com/api/v2/templates');
		assert.deepEqual(requests[0].qs, { wait: true });
		assert.deepEqual(requests[0].body, {
			name: 'Lease',
			template_type: 'pdf',
			document_base64: pdf.toString('base64'),
			filename: 'lease.pdf',
			detect_fields: true,
			field_naming: 'preserve',
			parent_folder_id: 'fld_1',
		});
	});

	test("Create fails when the template's PDF couldn't be processed", async () => {
		await assert.rejects(
			run({
				params: {
					resource: 'template',
					operation: 'create',
					name: 'Lease',
					templateType: 'pdf',
					documentSource: 'url',
					documentUrl: 'https://example.com/lease.pdf',
					detectFields: false,
					options: {},
				},
				responses: [
					{
						statusCode: 201,
						body: { id: 'tpl_9', document: { state: 'download_failed', error_message: '404 from example.com' } },
					},
				],
			}),
			(error) => {
				assert.equal(
					error.message,
					"DocSpring couldn't process the template's PDF (state: download_failed): 404 from example.com",
				);
				assert.equal(error.description, 'Template: tpl_9');
				return true;
			},
		);
	});

	test('Create makes an HTML template without document properties', async () => {
		const { requests } = await run({
			params: {
				resource: 'template',
				operation: 'create',
				name: 'Invoice',
				templateType: 'html',
				html: '<p>{{ name }}</p>',
				options: { wait: false, scss: '', headerHtml: '', footerHtml: '<p>Footer</p>' },
			},
			responses: [{ statusCode: 201, body: { id: 'tpl_8', document: null } }],
		});
		assert.deepEqual(requests[0].qs, { wait: false });
		assert.deepEqual(requests[0].body, {
			name: 'Invoice',
			template_type: 'html',
			html: '<p>{{ name }}</p>',
			footer_html: '<p>Footer</p>',
		});
	});

	test('Replace PDF puts a URL on the sync host', async () => {
		const { requests } = await run({
			params: {
				resource: 'template',
				operation: 'replacePdf',
				templateId: TEMPLATE,
				documentSource: 'url',
				documentUrl: 'https://example.com/v2.pdf',
				options: { reimportFields: true, filename: 'v2.pdf' },
			},
			responses: [{ body: { id: 'tpl_123', document: { state: 'processed' } } }],
		});
		assert.equal(requests[0].method, 'PUT');
		assert.equal(requests[0].url, 'https://sync.api.docspring.com/api/v2/templates/tpl_123/document');
		assert.deepEqual(requests[0].body, {
			document_url: 'https://example.com/v2.pdf',
			filename: 'v2.pdf',
			reimport_fields: true,
		});
	});

	test('Move to the root sends a null folder; Copy leaves the folder out unless one is chosen', async () => {
		const moved = await run({
			params: { resource: 'template', operation: 'move', templateId: TEMPLATE, folderId: 'root' },
			responses: [{ body: { id: 'tpl_123' } }],
		});
		assert.deepEqual(moved.requests[0].body, { parent_folder_id: null });

		const copied = await run({
			params: { resource: 'template', operation: 'copy', templateId: TEMPLATE, options: { name: 'Copy' } },
			responses: [{ statusCode: 201, body: { id: 'tpl_124' } }],
		});
		assert.deepEqual(copied.requests[0].body, { name: 'Copy' });

		const copiedToRoot = await run({
			params: {
				resource: 'template',
				operation: 'copy',
				templateId: TEMPLATE,
				options: { folderId: 'root', version: '1.0.0' },
			},
			responses: [{ statusCode: 201, body: { id: 'tpl_125' } }],
		});
		assert.deepEqual(copiedToRoot.requests[0].body, { parent_folder_id: null, version: '1.0.0' });
	});

	test('Get Many filters by name and folder', async () => {
		const { output, requests } = await run({
			params: {
				resource: 'template',
				operation: 'getMany',
				returnAll: true,
				filters: { query: 'lease', folderId: 'fld_1' },
			},
			responses: [{ body: { data: [{ id: 'tpl_1' }], next_cursor: null } }],
		});
		assert.deepEqual(requests[0].qs, { query: 'lease', parent_folder_id: 'fld_1', limit: 100 });
		assert.deepEqual(output, [{ id: 'tpl_1' }]);
	});

	test('Publish Version sends the version type and description', async () => {
		const { requests } = await run({
			params: {
				resource: 'template',
				operation: 'publishVersion',
				templateId: TEMPLATE,
				versionType: 'minor',
				options: { versionDescription: 'New fields' },
			},
			responses: [{ statusCode: 201, body: { version: '1.1.0' } }],
		});
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/templates/tpl_123/publish_version');
		assert.deepEqual(requests[0].body, { version_type: 'minor', description: 'New fields' });
	});
});

describe('Template Field and Folder', () => {
	test('Get Many returns one item per field', async () => {
		const { output, requests } = await run({
			params: { resource: 'templateField', operation: 'getMany', templateId: TEMPLATE },
			responses: [{ body: { template_id: 'tpl_123', version: null, fields: [{ id: 1 }, { id: 2 }] } }],
		});
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/templates/tpl_123/fields');
		assert.deepEqual(output, [{ id: 1 }, { id: 2 }]);
	});

	test('Add and Update send the fields array; Remove sends integer field IDs', async () => {
		const added = await run({
			params: {
				resource: 'templateField',
				operation: 'add',
				templateId: TEMPLATE,
				fields: '[{"name": "a", "type": "string"}]',
			},
			responses: [{ statusCode: 201, body: { fields: [] } }],
		});
		assert.equal(added.requests[0].method, 'POST');
		assert.deepEqual(added.requests[0].body, { fields: [{ name: 'a', type: 'string' }] });

		const updated = await run({
			params: {
				resource: 'templateField',
				operation: 'update',
				templateId: TEMPLATE,
				fields: { fields: [{ id: 3, required: false }] },
			},
			responses: [{ body: { fields: [] } }],
		});
		assert.equal(updated.requests[0].method, 'PUT');
		assert.deepEqual(updated.requests[0].body, { fields: [{ id: 3, required: false }] });

		const removed = await run({
			params: { resource: 'templateField', operation: 'remove', templateId: TEMPLATE, fieldIds: ['3', 4] },
			responses: [{ body: { fields: [] } }],
		});
		assert.equal(removed.requests[0].url, 'https://api.docspring.com/api/v2/templates/tpl_123/fields/remove');
		assert.deepEqual(removed.requests[0].body, { field_ids: [3, 4] });

		await assert.rejects(
			run({ params: { resource: 'templateField', operation: 'add', templateId: TEMPLATE, fields: '[]' } }),
			/Fields must be a JSON array with at least one object/,
		);
	});

	test('Folders: Create in a parent folder, Get Many in a folder', async () => {
		const created = await run({
			params: { resource: 'folder', operation: 'create', name: 'Leases', options: { parentFolderId: 'fld_1' } },
			responses: [{ statusCode: 201, body: { id: 'fld_2' } }],
		});
		assert.deepEqual(created.requests[0].body, { name: 'Leases', parent_folder_id: 'fld_1' });

		const listed = await run({
			params: {
				resource: 'folder',
				operation: 'getMany',
				returnAll: false,
				limit: 5,
				filters: { parentFolderId: 'fld_1' },
			},
			responses: [{ body: { data: [{ id: 'fld_2' }], next_cursor: null } }],
		});
		assert.deepEqual(listed.requests[0].qs, { parent_folder_id: 'fld_1', limit: 5 });
	});
});

describe('IDs in paths', () => {
	const cases = [
		['Submission ID', { resource: 'submission', operation: 'get', submissionId: '..' }],
		['Submission ID', { resource: 'submission', operation: 'expire', submissionId: ' .. ' }],
		[
			'Submission ID',
			{ resource: 'submission', operation: 'generateFiles', submissionId: '.', formats: ['png'], options: {} },
		],
		['Submission Batch ID', { resource: 'submissionBatch', operation: 'get', submissionBatchId: '..', options: {} }],
		['Combined PDF ID', { resource: 'combinedPdf', operation: 'get', combinedPdfId: '.' }],
		['Signature Request ID', { resource: 'signatureRequest', operation: 'get', signatureRequestId: '..' }],
		[
			'Signature Request ID',
			{ resource: 'signatureRequest', operation: 'createSigningLink', signatureRequestId: '..', linkType: 'api' },
		],
		['Template ID', { resource: 'template', operation: 'get', templateId: { mode: 'id', value: '..' } }],
		[
			'Template ID',
			{ resource: 'template', operation: 'move', templateId: { mode: 'id', value: '.' }, folderId: 'root' },
		],
		[
			'Template ID',
			{
				resource: 'submission',
				operation: 'generatePdf',
				templateId: { mode: 'id', value: ' .. ' },
				templateData: { value: {} },
				test: false,
				options: {},
			},
		],
		[
			'Template ID',
			{ resource: 'templateField', operation: 'remove', templateId: { mode: 'id', value: '..' }, fieldIds: [1] },
		],
	];

	for (const [label, params] of cases) {
		test(`${params.resource}:${params.operation} rejects a ${label} of "." or ".." before any request`, async () => {
			const { context, http } = createExecuteContext({ params, responses: [{ body: {} }, { body: {} }] });
			await assert.rejects(new DocSpring().execute.call(context), (error) => {
				assert.match(error.message, new RegExp(`^${label} can't be "\\.\\.?"`));
				return true;
			});
			assert.equal(http.requests.length, 0);
		});
	}

	test('IDs with slashes and dots are encoded', async () => {
		const { requests } = await run({
			params: { resource: 'submission', operation: 'get', submissionId: '../templates/tpl_1' },
			responses: [{ body: submission() }],
		});
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/submissions/..%2Ftemplates%2Ftpl_1');
	});
});

describe('rate limits', () => {
	const GenericFunctions = require('../dist/nodes/DocSpring/GenericFunctions.js');
	const rateLimited = (retryAfter) => ({
		statusCode: 429,
		headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
		body: {
			error: {
				code: 'rate_limited',
				message: 'This account has made too many API requests. Try again in 12 seconds (the Retry-After header).',
				details: [],
				request_id: 'req_429',
			},
		},
	});
	const generatePdfParams = {
		resource: 'submission',
		operation: 'generatePdf',
		templateId: TEMPLATE,
		templateData: { value: { first_name: 'Jane' } },
		test: true,
		options: {},
	};

	// Records each wait instead of sleeping, so the suite stays fast.
	async function withWaits(fn) {
		const retry = GenericFunctions.rateLimitRetry || {};
		const original = retry.wait;
		const waits = [];
		retry.wait = async (seconds) => {
			waits.push(seconds);
		};
		try {
			return await fn(waits);
		} finally {
			retry.wait = original;
		}
	}

	test('a 429 waits for Retry-After (rounded up) and sends the same request again', async () => {
		await withWaits(async (waits) => {
			const { output, requests } = await run({
				params: generatePdfParams,
				responses: [rateLimited('2.3'), { statusCode: 201, body: submission() }],
			});
			assert.deepEqual(waits, [3]);
			assert.equal(requests.length, 2);
			assert.equal(requests[1].method, requests[0].method);
			assert.equal(requests[1].url, requests[0].url);
			assert.deepEqual(requests[1].qs, requests[0].qs);
			assert.deepEqual(requests[1].body, requests[0].body);
			assert.deepEqual(output, [submission()]);
		});
	});

	test('waits 1 second when Retry-After is missing or 0, and fails with the API error after 3 retries', async () => {
		await withWaits(async (waits) => {
			const { context, http } = createExecuteContext({
				params: generatePdfParams,
				responses: [rateLimited(), rateLimited('0'), rateLimited(), rateLimited('1')],
			});
			await assert.rejects(new DocSpring().execute.call(context), (error) => {
				assert.equal(error.constructor.name, 'NodeApiError');
				assert.equal(error.httpCode, '429');
				assert.match(
					error.message,
					/^DocSpring API error 429 rate_limited: This account has made too many API requests/,
				);
				assert.match(error.description, /Request ID: req_429/);
				return true;
			});
			assert.equal(http.requests.length, 4);
			assert.deepEqual(waits, [1, 1, 1]);
		});
	});

	test("doesn't wait more than 60 seconds", async () => {
		await withWaits(async (waits) => {
			const { context, http } = createExecuteContext({
				params: generatePdfParams,
				responses: [rateLimited('61'), { statusCode: 201, body: submission() }],
			});
			await assert.rejects(new DocSpring().execute.call(context), /DocSpring API error 429 rate_limited/);
			assert.equal(http.requests.length, 1);
			assert.deepEqual(waits, []);
		});
	});

	test("a signing link retries a 429, and still names the submission when it can't", async () => {
		const params = {
			resource: 'signatureRequest',
			operation: 'create',
			templateId: TEMPLATE,
			templateData: { value: {} },
			signers: { signer: [{ email: 'jane@example.com', fields: ['signature'], authType: 'email_link' }] },
			sendEmail: 'self',
			signingLinkType: 'email',
			test: true,
			options: {},
		};
		const created = submission({
			id: 'sub_2',
			state: 'waiting_for_signature_requests',
			signature_requests: [{ id: 'srq_1' }],
		});
		await withWaits(async (waits) => {
			const { output, requests } = await run({
				params,
				responses: [
					{ statusCode: 201, body: created },
					rateLimited('12'),
					{ statusCode: 201, body: { id: 't1', signature_request_url: 'https://app.docspring.com/sign/1' } },
				],
			});
			assert.deepEqual(waits, [12]);
			assert.equal(requests.length, 3);
			assert.equal(output[0].first_signing_url, 'https://app.docspring.com/sign/1');
		});
		await withWaits(async () => {
			await assert.rejects(
				run({
					params,
					responses: [
						{ statusCode: 201, body: created },
						rateLimited('5'),
						rateLimited('5'),
						rateLimited('5'),
						rateLimited('5'),
					],
				}),
				(error) => {
					assert.match(
						error.message,
						/DocSpring created submission sub_2, but couldn't create a signing link for signature request srq_1/,
					);
					assert.match(error.description, /DocSpring API error 429 rate_limited/);
					return true;
				},
			);
		});
	});
});

describe("n8n's layout rules", () => {
	const { properties } = new DocSpring().description;
	const topLevel = (resource, operation) =>
		properties.filter((p) => {
			const show = p.displayOptions && p.displayOptions.show;
			return (
				show &&
				show.resource &&
				show.resource.includes(resource) &&
				show.operation &&
				show.operation.includes(operation)
			);
		});

	test('optional inputs are in an Options or Filters collection, not at the top level', () => {
		for (const [resource, operation, names] of [
			['submission', 'generatePdf', ['templateVersion']],
			['submission', 'checkData', ['templateVersion']],
			['signatureRequest', 'create', ['templateVersion']],
			['submissionBatch', 'create', ['templateVersion']],
			['template', 'get', ['templateVersion']],
			['template', 'getPageImages', ['templateVersion']],
			['templateField', 'getMany', ['templateVersion']],
			['template', 'create', ['scss', 'headerHtml', 'footerHtml']],
			['template', 'publishVersion', ['versionDescription']],
			['submission', 'getMany', ['templateId']],
		]) {
			const fields = topLevel(resource, operation);
			for (const name of names) {
				assert.equal(
					fields.find((p) => p.name === name),
					undefined,
					`${resource} ${operation}: ${name} is at the top level`,
				);
			}
			const collection = fields.find((p) => p.type === 'collection' && (p.name === 'options' || p.name === 'filters'));
			assert.ok(collection, `${resource} ${operation} has no Options or Filters collection`);
			for (const name of names) {
				assert.ok(
					collection.options.some((option) => option.name === name),
					`${resource} ${operation}: ${name} isn't in its ${collection.displayName}`,
				);
			}
		}
	});

	test("Template Create's options show only the ones for its template type", () => {
		const { NodeHelpers } = require('n8n-workflow');
		const description = new DocSpring().description;
		const options = topLevel('template', 'create').find((p) => p.name === 'options');
		const shown = (templateType) =>
			options.options
				.filter((option) =>
					NodeHelpers.displayParameterPath(
						{ resource: 'template', operation: 'create', templateType, options: {} },
						option,
						'options',
						null,
						description,
					),
				)
				.map((option) => option.name)
				.sort();
		assert.deepEqual(shown('html'), ['folderId', 'footerHtml', 'headerHtml', 'scss', 'wait']);
		assert.deepEqual(shown('pdf'), ['filename', 'folderId', 'wait']);
	});

	test('the template data picker follows the Template Version option', () => {
		const mapper = topLevel('submission', 'generatePdf').find((p) => p.name === 'templateData');
		assert.deepEqual(mapper.typeOptions.loadOptionsDependsOn, ['templateId.value', 'options.templateVersion']);
	});

	test('the read operations and batches send the Template Version option', async () => {
		const get = await run({
			params: {
				resource: 'template',
				operation: 'getPageImages',
				templateId: TEMPLATE,
				options: { templateVersion: '1.0.0' },
			},
			responses: [{ body: { page_images: [] } }],
		});
		assert.deepEqual(get.requests[0].qs, { version: '1.0.0' });
		const fields = await run({
			params: {
				resource: 'templateField',
				operation: 'getMany',
				templateId: TEMPLATE,
				options: { templateVersion: 'latest' },
			},
			responses: [{ body: { fields: [] } }],
		});
		assert.deepEqual(fields.requests[0].qs, { version: 'latest' });
		const batch = await run({
			params: {
				resource: 'submissionBatch',
				operation: 'create',
				templateId: TEMPLATE,
				test: true,
				submissions: '[{"data": {}}]',
				options: { templateVersion: '2.0.0' },
			},
			responses: [{ statusCode: 201, body: { id: 'sbb_1', state: 'processed', submissions: [] } }],
		});
		assert.equal(batch.requests[0].body.template_version, '2.0.0');
	});
});
