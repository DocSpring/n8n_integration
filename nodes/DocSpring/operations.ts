import type { IDataObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { errorText, generatedFilesFailure } from './errors';
import {
	parseIntegerList,
	parseJsonArrayOfObjects,
	parseJsonObject,
	parseList,
	toBoolean,
	toInteger,
	toRfc3339,
} from './params';

import {
	stringParam,
	requiredString,
	templateIdParam,
	optionsParam,
	versionQuery,
	waitQuery,
	throwFailure,
	pathId,
	request,
	create,
	templateData,
	testBody,
	commonSubmissionOptions,
	signatureRequests,
	documentBody,
	emailSettings,
	folderValue,
	list,
} from './operationHelpers';
import type { Operation } from './operationHelpers';

// ─── Submissions ──────────────────────────────────────────────────────────────

const generatePdf: Operation = async function (i) {
	const templateId = templateIdParam(this, i);
	const options = optionsParam(this, i);
	const body: IDataObject = {
		data: templateData(this, i),
		...testBody(this, i),
		...commonSubmissionOptions(this, options, i),
	};
	return create(
		this,
		{
			method: 'POST',
			path: `/templates/${pathId(this, templateId, 'Template ID', i)}/submissions`,
			qs: { ...versionQuery(this, i), ...waitQuery(this, options, i) },
			body,
			sync: true,
		},
		'submission',
		i,
	);
};

const checkData: Operation = async function (i) {
	const templateId = templateIdParam(this, i);
	const body: IDataObject = { data: templateData(this, i), ...testBody(this, i) };
	const signers = signatureRequests(this, i, false);
	// The API refuses the email settings without signature requests.
	if (signers) Object.assign(body, { signature_requests: signers }, emailSettings(this, i));
	return request(
		this,
		{
			method: 'POST',
			path: `/templates/${pathId(this, templateId, 'Template ID', i)}/submissions/validate`,
			qs: versionQuery(this, i),
			body,
		},
		i,
	);
};

const getSubmission: Operation = async function (i) {
	const id = requiredString(this, 'submissionId', 'Submission ID', i);
	return request(this, { method: 'GET', path: `/submissions/${pathId(this, id, 'Submission ID', i)}` }, i);
};

const expireSubmission: Operation = async function (i) {
	const id = requiredString(this, 'submissionId', 'Submission ID', i);
	return request(this, { method: 'DELETE', path: `/submissions/${pathId(this, id, 'Submission ID', i)}` }, i);
};

const generateFiles: Operation = async function (i) {
	const id = requiredString(this, 'submissionId', 'Submission ID', i);
	const formats = parseList(this.getNodeParameter('formats', i, []));
	if (formats.length === 0)
		throw new NodeOperationError(this.getNode(), 'Choose at least one format', { itemIndex: i });
	const options = optionsParam(this, i);
	const submission = (await request(
		this,
		{
			method: 'POST',
			path: `/submissions/${pathId(this, id, 'Submission ID', i)}/generate_files`,
			qs: waitQuery(this, options, i),
			body: { formats },
			sync: true,
		},
		i,
	)) as IDataObject;
	throwFailure(this, generatedFilesFailure(submission, formats), i);
	return submission;
};

const getManySubmissions: Operation = async function (i) {
	const node = this.getNode();
	const filters = optionsParam(this, i, 'filters');
	const qs: IDataObject = {};
	const templateId = templateIdParam(this, i, false, 'filters.templateId');
	if (templateId) qs.template_id = templateId;
	if (filters.mode === 'live' || filters.mode === 'test') qs.test = filters.mode === 'test';
	const timeZone = this.getTimezone();
	const createdAfter = toRfc3339(filters.createdAfter, timeZone, 'Created After', node, i);
	if (createdAfter) qs.created_after = createdAfter;
	const createdBefore = toRfc3339(filters.createdBefore, timeZone, 'Created Before', node, i);
	if (createdBefore) qs.created_before = createdBefore;
	if (toBoolean(filters.includeData, 'Include Data', node, i)) qs.include_data = true;
	return list(this, { method: 'GET', path: '/submissions', qs }, i);
};

// ─── Submission batches ───────────────────────────────────────────────────────

const createSubmissionBatch: Operation = async function (i) {
	const node = this.getNode();
	const options = optionsParam(this, i);
	const body: IDataObject = { template_id: templateIdParam(this, i) };
	const version = stringParam(this, 'options.templateVersion', i);
	if (version) body.template_version = version;
	Object.assign(body, testBody(this, i));
	const outputFormats = parseList(options.outputFormats);
	if (outputFormats.length) body.output_formats = outputFormats;
	const metadata = parseJsonObject(options.metadata, 'Metadata', node, i);
	if (metadata) body.metadata = metadata;
	body.submissions = parseJsonArrayOfObjects(
		this.getNodeParameter('submissions', i),
		'Submissions',
		node,
		i,
		'submissions',
	);
	return create(
		this,
		{ method: 'POST', path: '/submissions/batches', qs: waitQuery(this, options, i), body, sync: true },
		'submissionBatch',
		i,
	);
};

const getSubmissionBatch: Operation = async function (i) {
	const id = requiredString(this, 'submissionBatchId', 'Submission Batch ID', i);
	const options = optionsParam(this, i);
	const qs: IDataObject = {};
	if (toBoolean(options.includeData, 'Include Data', this.getNode(), i)) qs.include_data = true;
	return request(
		this,
		{ method: 'GET', path: `/submissions/batches/${pathId(this, id, 'Submission Batch ID', i)}`, qs },
		i,
	);
};

// ─── Combined PDFs ────────────────────────────────────────────────────────────

const combinePdfs: Operation = async function (i) {
	const node = this.getNode();
	const rows = (this.getNodeParameter('sourcePdfs.pdf', i, []) as IDataObject[]) || [];
	if (rows.length === 0) throw new NodeOperationError(node, 'Add at least one source PDF', { itemIndex: i });
	// Each source takes only its type's properties: API v2 rejects any other.
	const sourcePdfs = rows.map((row, index) => {
		const type = String(row.type || 'submission');
		const value = (key: string) => (row[key] === undefined || row[key] === null ? '' : String(row[key]).trim());
		if (type === 'url') {
			if (!value('url'))
				throw new NodeOperationError(node, `Enter the URL of source PDF ${index + 1}`, { itemIndex: i });
			return { type, url: value('url') };
		}
		if (!value('id')) throw new NodeOperationError(node, `Enter the ID of source PDF ${index + 1}`, { itemIndex: i });
		const source: IDataObject = { type, id: value('id') };
		if (type === 'template') {
			if (value('templateVersion')) source.template_version = value('templateVersion');
			if (row.processed !== undefined && !toBoolean(row.processed, 'Processed PDF', node, i)) source.processed = false;
		}
		return source;
	});
	const options = optionsParam(this, i);
	const body: IDataObject = { source_pdfs: sourcePdfs };
	if (options.password) body.password = String(options.password);
	const expiresIn = toInteger(options.expiresIn, 'Expires In', node, i);
	if (expiresIn !== undefined) body.expires_in = expiresIn;
	const metadata = parseJsonObject(options.metadata, 'Metadata', node, i);
	if (metadata) body.metadata = metadata;
	return create(
		this,
		{ method: 'POST', path: '/combined_pdfs', qs: waitQuery(this, options, i), body, sync: true },
		'combinedPdf',
		i,
	);
};

const getCombinedPdf: Operation = async function (i) {
	const id = requiredString(this, 'combinedPdfId', 'Combined PDF ID', i);
	return request(this, { method: 'GET', path: `/combined_pdfs/${pathId(this, id, 'Combined PDF ID', i)}` }, i);
};

// ─── Signature requests ───────────────────────────────────────────────────────

// Creates a submission with signature requests on the standard host (it waits for people, not for a PDF), then,
// when you send the links, a signing link for each signature request. Adds each one's `signing_url`, and `first_signature_request_id` and
// `first_signing_url` for workflows with one signer.
const createSignatureRequest: Operation = async function (i) {
	const templateId = templateIdParam(this, i);
	const options = optionsParam(this, i);
	const body: IDataObject = {
		data: templateData(this, i),
		signature_requests: signatureRequests(this, i, true),
		...testBody(this, i),
		...emailSettings(this, i),
	};
	const node = this.getNode();
	const expiresIn = toInteger(options.expiresIn, 'Expires In', node, i);
	if (expiresIn !== undefined) body.expires_in = expiresIn;
	const metadata = parseJsonObject(options.metadata, 'Metadata', node, i);
	if (metadata) body.metadata = metadata;

	const submission = await create(
		this,
		{
			method: 'POST',
			path: `/templates/${pathId(this, templateId, 'Template ID', i)}/submissions`,
			qs: versionQuery(this, i),
			body,
		},
		'submission',
		i,
	);

	// DocSpring's emails have their own links: a link here would let a workflow send each signer a second one.
	const linkType = body.send_email ? 'none' : stringParam(this, 'signingLinkType', i) || 'email';
	const created = Array.isArray(submission.signature_requests) ? (submission.signature_requests as IDataObject[]) : [];
	const withLinks: IDataObject[] = [];
	for (const signatureRequest of created) {
		let signingUrl: string | null = null;
		if (linkType !== 'none') {
			try {
				const token = (await request(
					this,
					{
						method: 'POST',
						path: `/signature_requests/${pathId(this, String(signatureRequest.id), 'Signature Request ID', i)}/tokens`,
						body: { type: linkType },
					},
					i,
				)) as IDataObject;
				signingUrl = (token.signature_request_url as string) ?? null;
			} catch (error) {
				throw new NodeOperationError(
					node,
					`DocSpring created submission ${submission.id}, but couldn't create a signing link for signature request ${signatureRequest.id}`,
					{
						itemIndex: i,
						description: `${errorText(error)}\nCreate the link with the Signature Request → Create Signing Link operation.`,
					},
				);
			}
		}
		withLinks.push({ ...signatureRequest, signing_url: signingUrl });
	}

	return {
		...submission,
		signature_requests: withLinks,
		first_signature_request_id: withLinks[0]?.id ?? null,
		first_signing_url: withLinks[0]?.signing_url ?? null,
	};
};

const createSigningLink: Operation = async function (i) {
	const id = requiredString(this, 'signatureRequestId', 'Signature Request ID', i);
	const type = stringParam(this, 'linkType', i) || 'email';
	return request(
		this,
		{
			method: 'POST',
			path: `/signature_requests/${pathId(this, id, 'Signature Request ID', i)}/tokens`,
			body: { type },
		},
		i,
	);
};

const getSignatureRequest: Operation = async function (i) {
	const id = requiredString(this, 'signatureRequestId', 'Signature Request ID', i);
	return request(
		this,
		{ method: 'GET', path: `/signature_requests/${pathId(this, id, 'Signature Request ID', i)}` },
		i,
	);
};

// ─── Templates ────────────────────────────────────────────────────────────────

const getTemplate: Operation = async function (i) {
	const id = templateIdParam(this, i);
	return request(
		this,
		{ method: 'GET', path: `/templates/${pathId(this, id, 'Template ID', i)}`, qs: versionQuery(this, i) },
		i,
	);
};

const getManyTemplates: Operation = async function (i) {
	const filters = optionsParam(this, i, 'filters');
	const qs: IDataObject = {};
	const query = filters.query === undefined ? '' : String(filters.query).trim();
	if (query) qs.query = query;
	const folderId = folderValue(filters.folderId);
	if (folderId) qs.parent_folder_id = folderId;
	return list(this, { method: 'GET', path: '/templates', qs }, i);
};

const createTemplate: Operation = async function (i) {
	const node = this.getNode();
	const options = optionsParam(this, i);
	const templateType = stringParam(this, 'templateType', i) || 'pdf';
	const body: IDataObject = { name: requiredString(this, 'name', 'Name', i), template_type: templateType };
	if (templateType === 'pdf') {
		Object.assign(body, await documentBody(this, i, options));
		if (toBoolean(this.getNodeParameter('detectFields', i, false), 'Detect Fields', node, i)) {
			body.detect_fields = true;
			const detection = optionsParam(this, i, 'fieldDetectionOptions');
			if (detection.fieldSource) body.field_source = detection.fieldSource;
			if (detection.fieldNaming) body.field_naming = detection.fieldNaming;
			if (detection.fieldLogic) body.field_logic = detection.fieldLogic;
		}
	} else {
		for (const [param, key] of [
			['html', 'html'],
			['options.scss', 'scss'],
			['options.headerHtml', 'header_html'],
			['options.footerHtml', 'footer_html'],
		]) {
			const value = this.getNodeParameter(param, i, '') as string;
			if (typeof value === 'string' && value.trim()) body[key] = value;
		}
	}
	const folderId = folderValue(options.folderId);
	if (folderId) body.parent_folder_id = folderId;
	return create(
		this,
		{ method: 'POST', path: '/templates', qs: waitQuery(this, options, i), body, sync: true },
		'template',
		i,
	);
};

const replaceTemplatePdf: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const options = optionsParam(this, i);
	const body = await documentBody(this, i, options);
	if (toBoolean(options.reimportFields, 'Reimport Fields', this.getNode(), i)) body.reimport_fields = true;
	return create(
		this,
		{
			method: 'PUT',
			path: `/templates/${pathId(this, id, 'Template ID', i)}/document`,
			qs: waitQuery(this, options, i),
			body,
			sync: true,
		},
		'template',
		i,
	);
};

const copyTemplate: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const options = optionsParam(this, i);
	const body: IDataObject = {};
	const name = options.name === undefined ? '' : String(options.name).trim();
	if (name) body.name = name;
	const folderId = folderValue(options.folderId);
	if (folderId !== undefined) body.parent_folder_id = folderId;
	const version = options.version === undefined ? '' : String(options.version).trim();
	if (version) body.version = version;
	return request(this, { method: 'POST', path: `/templates/${pathId(this, id, 'Template ID', i)}/copy`, body }, i);
};

const moveTemplate: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const folderId = folderValue(this.getNodeParameter('folderId', i, ''));
	if (folderId === undefined) {
		throw new NodeOperationError(this.getNode(), 'Choose a folder, or the root', { itemIndex: i });
	}
	return request(
		this,
		{
			method: 'POST',
			path: `/templates/${pathId(this, id, 'Template ID', i)}/move`,
			body: { parent_folder_id: folderId },
		},
		i,
	);
};

const publishTemplateVersion: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const body: IDataObject = { version_type: stringParam(this, 'versionType', i) || 'patch' };
	const description = stringParam(this, 'options.versionDescription', i);
	if (description) body.description = description;
	return request(
		this,
		{ method: 'POST', path: `/templates/${pathId(this, id, 'Template ID', i)}/publish_version`, body },
		i,
	);
};

const getTemplatePageImages: Operation = async function (i) {
	const id = templateIdParam(this, i);
	return request(
		this,
		{ method: 'GET', path: `/templates/${pathId(this, id, 'Template ID', i)}/page_images`, qs: versionQuery(this, i) },
		i,
	);
};

// ─── Template fields ──────────────────────────────────────────────────────────

const getManyTemplateFields: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const response = (await request(
		this,
		{ method: 'GET', path: `/templates/${pathId(this, id, 'Template ID', i)}/fields`, qs: versionQuery(this, i) },
		i,
	)) as IDataObject;
	return Array.isArray(response.fields) ? (response.fields as IDataObject[]) : [];
};

const addTemplateFields: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const fields = parseJsonArrayOfObjects(this.getNodeParameter('fields', i), 'Fields', this.getNode(), i, 'fields');
	return request(
		this,
		{ method: 'POST', path: `/templates/${pathId(this, id, 'Template ID', i)}/fields`, body: { fields } },
		i,
	);
};

const updateTemplateFields: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const fields = parseJsonArrayOfObjects(this.getNodeParameter('fields', i), 'Fields', this.getNode(), i, 'fields');
	return request(
		this,
		{ method: 'PUT', path: `/templates/${pathId(this, id, 'Template ID', i)}/fields`, body: { fields } },
		i,
	);
};

const removeTemplateFields: Operation = async function (i) {
	const id = templateIdParam(this, i);
	const fieldIds = parseIntegerList(this.getNodeParameter('fieldIds', i, []), 'Field IDs', this.getNode(), i);
	if (fieldIds.length === 0) {
		throw new NodeOperationError(this.getNode(), 'Choose at least one field to remove', { itemIndex: i });
	}
	return request(
		this,
		{
			method: 'POST',
			path: `/templates/${pathId(this, id, 'Template ID', i)}/fields/remove`,
			body: { field_ids: fieldIds },
		},
		i,
	);
};

// ─── Folders ──────────────────────────────────────────────────────────────────

const getManyFolders: Operation = async function (i) {
	const filters = optionsParam(this, i, 'filters');
	const qs: IDataObject = {};
	const parent = folderValue(filters.parentFolderId);
	if (parent) qs.parent_folder_id = parent;
	return list(this, { method: 'GET', path: '/folders', qs }, i);
};

const createFolder: Operation = async function (i) {
	const options = optionsParam(this, i);
	const body: IDataObject = { name: requiredString(this, 'name', 'Name', i) };
	const parent = folderValue(options.parentFolderId);
	if (parent) body.parent_folder_id = parent;
	return request(this, { method: 'POST', path: '/folders', body }, i);
};

export const OPERATIONS: { [resourceAndOperation: string]: Operation } = {
	'submission:generatePdf': generatePdf,
	'submission:checkData': checkData,
	'submission:get': getSubmission,
	'submission:getMany': getManySubmissions,
	'submission:generateFiles': generateFiles,
	'submission:expire': expireSubmission,
	'submissionBatch:create': createSubmissionBatch,
	'submissionBatch:get': getSubmissionBatch,
	'combinedPdf:create': combinePdfs,
	'combinedPdf:get': getCombinedPdf,
	'signatureRequest:create': createSignatureRequest,
	'signatureRequest:createSigningLink': createSigningLink,
	'signatureRequest:get': getSignatureRequest,
	'template:create': createTemplate,
	'template:get': getTemplate,
	'template:getMany': getManyTemplates,
	'template:replacePdf': replaceTemplatePdf,
	'template:copy': copyTemplate,
	'template:move': moveTemplate,
	'template:publishVersion': publishTemplateVersion,
	'template:getPageImages': getTemplatePageImages,
	'templateField:getMany': getManyTemplateFields,
	'templateField:add': addTemplateFields,
	'templateField:update': updateTemplateFields,
	'templateField:remove': removeTemplateFields,
	'folder:getMany': getManyFolders,
	'folder:create': createFolder,
};
