// The template, template field and folder operations. operations.ts has the rest and the full list.
import type { IDataObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { parseIntegerList, parseJsonArrayOfObjects, toBoolean } from './params';

import {
	stringParam,
	requiredString,
	templateIdParam,
	optionsParam,
	versionQuery,
	waitQuery,
	pathId,
	request,
	create,
	documentBody,
	folderValue,
	list,
} from './operationHelpers';
import type { Operation } from './operationHelpers';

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

export const TEMPLATE_OPERATIONS: { [resourceAndOperation: string]: Operation } = {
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
