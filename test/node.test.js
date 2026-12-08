'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { TEMPLATE, run, submission } = require('./helpers');
const { DocSpring } = require('../dist/nodes/DocSpring/DocSpring.node.js');
const { OPERATIONS } = require('../dist/nodes/DocSpring/operations.js');
const { USER_AGENT } = require('../dist/nodes/DocSpring/version.js');

describe('node description', () => {
	test('every operation in the UI has a handler, and every handler is in the UI', () => {
		const { properties } = new DocSpring().description;
		const fromUi = [];
		for (const property of properties) {
			if (property.name !== 'operation') continue;
			for (const option of property.options) fromUi.push(`${property.displayOptions.show.resource[0]}:${option.value}`);
		}
		assert.deepEqual(fromUi.sort(), Object.keys(OPERATIONS).sort());
	});

	test('has the resources and operations of the spec', () => {
		assert.deepEqual(Object.keys(OPERATIONS).sort(), [
			'combinedPdf:create',
			'combinedPdf:get',
			'folder:create',
			'folder:getMany',
			'signatureRequest:create',
			'signatureRequest:createSigningLink',
			'signatureRequest:get',
			'submission:checkData',
			'submission:expire',
			'submission:generateFiles',
			'submission:generatePdf',
			'submission:get',
			'submission:getMany',
			'submissionBatch:create',
			'submissionBatch:get',
			'template:copy',
			'template:create',
			'template:get',
			'template:getMany',
			'template:getPageImages',
			'template:move',
			'template:publishVersion',
			'template:replacePdf',
			'templateField:add',
			'templateField:getMany',
			'templateField:remove',
			'templateField:update',
		]);
	});

	test("the subtitle is n8n's string literal, which its linter can read", () => {
		const { subtitle, version } = new DocSpring().description;
		assert.equal(version, 1);
		assert.equal(subtitle, '={{ $parameter["operation"] + ": " + $parameter["resource"] }}');
	});
});

describe('Submission: Create', () => {
	const params = (overrides = {}) => ({
		resource: 'submission',
		operation: 'generatePdf',
		templateId: TEMPLATE,
		templateData: { mappingMode: 'defineBelow', value: { first_name: 'Jane', last_name: '', notes: null, age: 41 } },
		test: false,
		options: { templateVersion: '1.2.0' },
		...overrides,
	});

	test('posts to the sync host on API v2 with version and wait in the query', async () => {
		const { output, requests } = await run({
			params: params({
				options: {
					templateVersion: '1.2.0',
					metadata: '{"order": 7}',
					expiresIn: '3600',
					outputFormats: ['pdf', 'png'],
				},
			}),
			responses: [{ statusCode: 201, body: submission() }],
		});
		assert.equal(requests.length, 1);
		const [request] = requests;
		assert.equal(request.credentialType, 'docSpringApi');
		assert.equal(request.method, 'POST');
		assert.equal(request.url, 'https://sync.api.docspring.com/api/v2/templates/tpl_123/submissions');
		assert.deepEqual(request.qs, { version: '1.2.0', wait: true });
		assert.deepEqual(request.body, {
			data: { first_name: 'Jane', age: 41 },
			expires_in: 3600,
			metadata: { order: 7 },
			output_formats: ['pdf', 'png'],
		});
		assert.equal(request.headers['User-Agent'], USER_AGENT);
		assert.equal(request.ignoreHttpStatusErrors, true);
		assert.deepEqual(output, [submission()]);
	});

	test('sends test only when it is true', async () => {
		const live = await run({ params: params({ test: false }), responses: [{ statusCode: 201, body: submission() }] });
		assert.equal('test' in live.requests[0].body, false);

		const liveFromExpression = await run({
			params: params({ test: 'false' }),
			responses: [{ statusCode: 201, body: submission() }],
		});
		assert.equal('test' in liveFromExpression.requests[0].body, false);

		const testRun = await run({
			params: params({ test: 'true' }),
			responses: [{ statusCode: 201, body: submission() }],
		});
		assert.equal(testRun.requests[0].body.test, true);
	});

	test('sends wait=false when waiting is turned off, and leaves out an empty version', async () => {
		const { requests } = await run({
			params: params({ options: { templateVersion: '', wait: false } }),
			responses: [{ statusCode: 201, body: submission({ state: 'pending' }) }],
		});
		assert.deepEqual(requests[0].qs, { wait: false });
	});

	test('rejects an Expires In that is not a whole number', async () => {
		await assert.rejects(
			run({ params: params({ options: { expiresIn: 'soon' } }) }),
			/Expires In must be a whole number/,
		);
	});

	test('rejects metadata that is not a JSON object', async () => {
		await assert.rejects(
			run({ params: params({ options: { metadata: '[1, 2]' } }) }),
			/Metadata must be a JSON object/,
		);
	});

	test('fails when the PDF comes back in a failure state', async () => {
		await assert.rejects(
			run({
				params: params(),
				responses: [
					{
						statusCode: 201,
						body: submission({ state: 'image_download_failed', error_message: "Couldn't download logo.png" }),
					},
				],
			}),
			(error) => {
				assert.equal(
					error.message,
					"DocSpring couldn't generate the PDF (state: image_download_failed): Couldn't download logo.png",
				);
				assert.equal(error.description, 'Submission: sub_1');
				return true;
			},
		);
	});
});

describe('API errors', () => {
	const params = {
		resource: 'submission',
		operation: 'get',
		submissionId: 'sub_1',
	};

	test('show the code, message, details, record ID and request ID', async () => {
		const body = {
			error: {
				code: 'invalid_data',
				message: "The data doesn't match the template's fields: /data/last_name is required",
				details: [
					{ code: 'required', message: 'is required', pointer: '/data/last_name' },
					{ code: 'type', message: 'must be a boolean', parameter: 'test' },
					{ code: 'other', message: 'is invalid' },
				],
				request_id: 'req_1',
				submission_id: 'sub_9',
			},
		};
		await assert.rejects(run({ params, responses: [{ statusCode: 422, body }] }), (error) => {
			assert.equal(error.constructor.name, 'NodeApiError');
			assert.equal(error.httpCode, '422');
			assert.equal(
				error.message,
				"DocSpring API error 422 invalid_data: The data doesn't match the template's fields: /data/last_name is required",
			);
			// The message already names /data/last_name, so it gets no line of its own.
			assert.equal(
				error.description,
				['test: must be a boolean', 'is invalid', 'Submission: sub_9', 'Request ID: req_1'].join('\n'),
			);
			assert.doesNotMatch(`${error.message}\n${error.description}`, /\[object Object\]/);
			return true;
		});
	});

	test("leave out the details the message already lists, as API v2's summary writes them", async () => {
		const message =
			"Invalid request: /data/a is required; wait must be a boolean; the request body isn't valid JSON (and 2 more)";
		const body = {
			error: {
				code: 'invalid_request',
				message,
				details: [
					{ code: 'required', message: 'is required', pointer: '/data/a' },
					{ code: 'type', message: 'must be a boolean', parameter: 'wait' },
					{ code: 'invalid', message: "isn't valid JSON", pointer: '' },
					{ code: 'required', message: 'is required', pointer: '/data/d' },
					{ code: 'required', message: 'is required', pointer: '/data/e' },
				],
				request_id: 'req_1',
			},
		};
		await assert.rejects(run({ params, responses: [{ statusCode: 422, body }] }), (error) => {
			assert.equal(error.message, `DocSpring API error 422 invalid_request: ${message}`);
			assert.equal(error.description, ['/data/d: is required', '/data/e: is required', 'Request ID: req_1'].join('\n'));
			return true;
		});
	});

	test("keep a listed detail's line when it adds a batch's submission ID", async () => {
		const body = {
			error: {
				code: 'invalid_data',
				message: 'No PDFs were generated: 1 of 2 submissions is invalid: /submissions/1/data/a is required',
				details: [
					{ code: 'required', message: 'is required', pointer: '/submissions/1/data/a', submission_id: 'sub_2' },
				],
				request_id: 'req_1',
				submission_batch_id: 'sbb_1',
			},
		};
		await assert.rejects(run({ params, responses: [{ statusCode: 422, body }] }), (error) => {
			assert.equal(
				error.description,
				['/submissions/1/data/a: is required (Submission: sub_2)', 'Submission batch: sbb_1', 'Request ID: req_1'].join(
					'\n',
				),
			);
			return true;
		});
	});

	test('a polling timeout says how to get the PDF later', async () => {
		const body = {
			error: {
				code: 'polling_timeout',
				message: 'Timed out',
				details: [],
				request_id: 'req_2',
				submission_id: 'sub_7',
			},
		};
		await assert.rejects(run({ params, responses: [{ statusCode: 504, body }] }), (error) => {
			assert.equal(
				error.message,
				"The PDF wasn't ready in time. Get it later with Get Submission (sub_7), or use the submission.processed trigger.",
			);
			assert.equal(error.description, 'Request ID: req_2');
			return true;
		});
	});

	test('a self-hosted server without API v2 gets the upgrade message', async () => {
		const credentials = { region: 'self_hosted', customHost: 'docspring.example.com/', tokenId: 'a', tokenSecret: 'b' };
		await assert.rejects(
			run({ params, credentials, responses: [{ statusCode: 404, body: '<html>Not Found</html>' }] }),
			(error) => {
				assert.equal(
					error.message,
					"This DocSpring server doesn't have API v2 yet. Upgrade it to the latest release, or use version 0.1.4 of this integration.",
				);
				return true;
			},
		);
	});

	test('self-hosted requests go to the custom host', async () => {
		const credentials = {
			region: 'self_hosted',
			customHost: ' docspring.example.com/ ',
			tokenId: 'a',
			tokenSecret: 'b',
		};
		const { requests } = await run({ params, credentials, responses: [{ body: submission() }] });
		assert.equal(requests[0].url, 'https://docspring.example.com/api/v2/submissions/sub_1');
	});

	test('EU requests go to the EU hosts', async () => {
		const credentials = { region: 'eu', tokenId: 'a', tokenSecret: 'b' };
		const { requests } = await run({ params, credentials, responses: [{ body: submission() }] });
		assert.equal(requests[0].url, 'https://api-eu.docspring.com/api/v2/submissions/sub_1');
	});

	test('continueOnFail outputs the whole error text', async () => {
		const body = { error: { code: 'not_found', message: 'No submission', details: [], request_id: 'req_3' } };
		const { output } = await run({ params, continueOnFail: true, responses: [{ statusCode: 404, body }] });
		assert.deepEqual(output, [{ error: 'DocSpring API error 404 not_found: No submission\nRequest ID: req_3' }]);
	});
});

describe('Submission: other operations', () => {
	test('Get Many maps the filters to API v2 query parameters and follows the cursor up to the limit', async () => {
		const { output, requests } = await run({
			params: {
				resource: 'submission',
				operation: 'getMany',
				returnAll: false,
				limit: 3,
				filters: { mode: 'test', createdAfter: '2025-01-31T09:00:00', includeData: true, templateId: TEMPLATE },
			},
			timezone: 'Pacific/Auckland',
			responses: [
				{ body: { data: [{ id: 'sub_a' }, { id: 'sub_b' }], next_cursor: 'sub_b' } },
				{ body: { data: [{ id: 'sub_c' }, { id: 'sub_d' }], next_cursor: 'sub_d' } },
			],
		});
		assert.deepEqual(
			output.map((item) => item.id),
			['sub_a', 'sub_b', 'sub_c'],
		);
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/submissions');
		assert.deepEqual(requests[0].qs, {
			template_id: 'tpl_123',
			test: true,
			created_after: '2025-01-30T20:00:00Z',
			include_data: true,
			limit: 3,
		});
		assert.deepEqual(requests[1].qs, { ...requests[0].qs, limit: 1, cursor: 'sub_b' });
	});

	test('Get Many with Live Only sends test=false', async () => {
		const { requests } = await run({
			params: {
				resource: 'submission',
				operation: 'getMany',
				returnAll: true,
				filters: { mode: 'live', createdBefore: '2025-06-01T00:00:00+02:00', templateId: { mode: 'list', value: '' } },
			},
			responses: [{ body: { data: [{ id: 'sub_a' }], next_cursor: null } }],
		});
		assert.deepEqual(requests[0].qs, { test: false, created_before: '2025-06-01T00:00:00+02:00', limit: 100 });
	});

	test('Check Data validates with signature requests and returns the result', async () => {
		const result = { valid: false, template_id: 'tpl_123', template_version: null, error: { code: 'invalid_data' } };
		const { output, requests } = await run({
			params: {
				resource: 'submission',
				operation: 'checkData',
				templateId: TEMPLATE,
				options: { templateVersion: 'draft' },
				templateData: { value: { first_name: 'Jane' } },
				test: true,
				signers: { signer: [{ email: 'jane@example.com', fields: 'signature, date', authType: 'email_link' }] },
			},
			responses: [{ body: result }],
		});
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/templates/tpl_123/submissions/validate');
		assert.deepEqual(requests[0].qs, { version: 'draft' });
		assert.deepEqual(requests[0].body, {
			data: { first_name: 'Jane' },
			test: true,
			signature_requests: [{ fields: ['signature', 'date'], auth_type: 'email_link', email: 'jane@example.com' }],
			send_email: true,
		});
		assert.deepEqual(output, [result]);
	});

	test('Check Data checks the email settings Create Signature Request sends, only with signers', async () => {
		const params = {
			resource: 'submission',
			operation: 'checkData',
			templateId: TEMPLATE,
			templateData: { value: {} },
			test: false,
			signingOrder: 'sequential',
			emailOptions: { emailSubject: 'Please sign', reminders: { reminder: { intervalDays: 3, maxCount: 2 } } },
		};
		const signers = { signer: [{ email: 'jane@example.com', fields: ['signature'], authType: 'email_link' }] };
		const ok = { body: { valid: true } };
		const docspring = await run({ params: { ...params, signers }, responses: [ok] });
		assert.deepEqual(docspring.requests[0].body, {
			data: {},
			signature_requests: [{ fields: ['signature'], auth_type: 'email_link', email: 'jane@example.com' }],
			send_email: true,
			signing_order: 'sequential',
			email_subject: 'Please sign',
			reminders: { interval_days: 3, max_count: 2 },
		});
		const self = await run({ params: { ...params, signers, sendEmail: 'self' }, responses: [ok] });
		assert.deepEqual(self.requests[0].body, {
			data: {},
			signature_requests: [{ fields: ['signature'], auth_type: 'email_link', email: 'jane@example.com' }],
			send_email: false,
			signing_order: 'sequential',
		});
		const noSigners = await run({ params, responses: [ok] });
		assert.deepEqual(noSigners.requests[0].body, { data: {} });
	});

	test('Generate Files asks the sync host for the formats and fails when one could not be made', async () => {
		const failed = submission({ files: { png: { state: 'error', error_message: 'Too many pages' } } });
		await assert.rejects(
			run({
				params: {
					resource: 'submission',
					operation: 'generateFiles',
					submissionId: 'sub_1',
					formats: ['png'],
					options: {},
				},
				responses: [{ body: failed }],
			}),
			/couldn't make the png files \(state: error\): Too many pages/,
		);
		const { requests } = await run({
			params: {
				resource: 'submission',
				operation: 'generateFiles',
				submissionId: 'sub_1',
				formats: ['png'],
				options: {},
			},
			responses: [{ body: submission() }],
		});
		assert.equal(requests[0].url, 'https://sync.api.docspring.com/api/v2/submissions/sub_1/generate_files');
		assert.deepEqual(requests[0].qs, { wait: true });
		assert.deepEqual(requests[0].body, { formats: ['png'] });
	});

	test("offers a Word template's Word document and OpenDocument file wherever it asks for formats", async () => {
		const { properties } = new DocSpring().description;
		const values = (property) => property.options.map((option) => option.value).sort();
		const optionsOf = (resource) =>
			properties.find(
				(p) =>
					p.name === 'options' &&
					p.displayOptions?.show?.resource?.[0] === resource &&
					p.options.some((o) => o.name === 'outputFormats'),
			);
		for (const resource of ['submission', 'submissionBatch']) {
			const outputFormats = optionsOf(resource).options.find((o) => o.name === 'outputFormats');
			assert.deepEqual(values(outputFormats), ['docx', 'odt', 'pdf', 'png']);
		}
		const formats = properties.find(
			(p) => p.name === 'formats' && p.displayOptions?.show?.operation?.[0] === 'generateFiles',
		);
		assert.deepEqual(values(formats), ['docx', 'odt', 'pdf', 'png']);
		assert.deepEqual(formats.default, ['png']);

		const generated = await run({
			params: {
				resource: 'submission',
				operation: 'generateFiles',
				submissionId: 'sub_1',
				formats: ['docx', 'odt'],
				options: {},
			},
			responses: [{ body: submission({ files: { docx: { state: 'processed' }, odt: { state: 'processed' } } }) }],
		});
		assert.deepEqual(generated.requests[0].body, { formats: ['docx', 'odt'] });
	});

	test('Expire deletes the submission', async () => {
		const { requests } = await run({
			params: { resource: 'submission', operation: 'expire', submissionId: 'sub_1' },
			responses: [{ body: submission({ expired: true }) }],
		});
		assert.equal(requests[0].method, 'DELETE');
		assert.equal(requests[0].url, 'https://api.docspring.com/api/v2/submissions/sub_1');
	});
});

describe('Submission Batch', () => {
	test('Create sends a flat batch to the sync host', async () => {
		const { requests } = await run({
			params: {
				resource: 'submissionBatch',
				operation: 'create',
				templateId: TEMPLATE,
				test: true,
				submissions: '[{"data": {"name": "A"}}, {"data": {"name": "B"}, "metadata": {"row": 2}}]',
				options: { metadata: '{}' },
			},
			responses: [{ statusCode: 201, body: { id: 'sbb_1', state: 'processed', submissions: [] } }],
		});
		assert.equal(requests[0].url, 'https://sync.api.docspring.com/api/v2/submissions/batches');
		assert.deepEqual(requests[0].qs, { wait: true });
		assert.deepEqual(requests[0].body, {
			template_id: 'tpl_123',
			test: true,
			submissions: [{ data: { name: 'A' } }, { data: { name: 'B' }, metadata: { row: 2 } }],
		});
	});

	test('Create fails when PDFs in the batch failed', async () => {
		const batch = {
			id: 'sbb_1',
			state: 'error',
			total_count: 2,
			submissions: [
				{ id: 'sub_a', state: 'processed' },
				{ id: 'sub_b', state: 'error', error_message: 'Boom' },
			],
		};
		await assert.rejects(
			run({
				params: {
					resource: 'submissionBatch',
					operation: 'create',
					templateId: TEMPLATE,
					test: false,
					submissions: [{ data: {} }, { data: {} }],
					options: {},
				},
				responses: [{ statusCode: 201, body: batch }],
			}),
			(error) => {
				assert.equal(error.message, "DocSpring couldn't generate 1 of the 2 PDFs in the batch (state: error)");
				assert.equal(error.description, 'sub_b (state: error): Boom\nSubmission batch: sbb_1');
				return true;
			},
		);
	});
});

describe('Combined PDF', () => {
	test('Combine PDFs posts each source with only its own properties', async () => {
		const { requests } = await run({
			params: {
				resource: 'combinedPdf',
				operation: 'create',
				sourcePdfs: {
					pdf: [
						{ type: 'submission', id: 'sub_1', templateVersion: '', processed: true },
						{ type: 'combined_pdf', id: 'com_1', templateVersion: '2.0.0' },
						{ type: 'template', id: 'tpl_1', templateVersion: '1.0.0', processed: false },
						{ type: 'template', id: 'tpl_2', templateVersion: '', processed: true },
						{ type: 'url', url: 'https://example.com/a.pdf', id: 'ignored' },
					],
				},
				options: { password: 'hunter2', expiresIn: 600 },
			},
			responses: [{ statusCode: 201, body: { id: 'com_9', state: 'processed' } }],
		});
		assert.equal(requests[0].url, 'https://sync.api.docspring.com/api/v2/combined_pdfs');
		assert.deepEqual(requests[0].qs, { wait: true });
		assert.deepEqual(requests[0].body, {
			source_pdfs: [
				{ type: 'submission', id: 'sub_1' },
				{ type: 'combined_pdf', id: 'com_1' },
				{ type: 'template', id: 'tpl_1', template_version: '1.0.0', processed: false },
				{ type: 'template', id: 'tpl_2' },
				{ type: 'url', url: 'https://example.com/a.pdf' },
			],
			password: 'hunter2',
			expires_in: 600,
		});
	});

	test('Combine PDFs fails when the combined PDF failed', async () => {
		await assert.rejects(
			run({
				params: {
					resource: 'combinedPdf',
					operation: 'create',
					sourcePdfs: { pdf: [{ type: 'submission', id: 'sub_1' }] },
					options: {},
				},
				responses: [{ statusCode: 201, body: { id: 'com_9', state: 'error', error_message: 'Bad PDF' } }],
			}),
			/couldn't combine the PDFs \(state: error\): Bad PDF/,
		);
	});
});
