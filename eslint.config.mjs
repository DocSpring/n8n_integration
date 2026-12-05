// ESLint runs only n8n's own linter for community nodes (eslint-plugin-n8n-nodes-base), which n8n's verification
// expects. oxlint does the general JavaScript and TypeScript linting.
import tsParser from '@typescript-eslint/parser';
import n8nNodesBase from 'eslint-plugin-n8n-nodes-base';

const { configs } = n8nNodesBase;
const plugins = { 'n8n-nodes-base': n8nNodesBase };
const languageOptions = { parser: tsParser, parserOptions: { sourceType: 'module', extraFileExtensions: ['.json'] } };

export default [
	{ ignores: ['dist/**', 'node_modules/**'] },
	{
		files: ['package.json'],
		plugins,
		languageOptions,
		rules: { ...configs.community.rules, 'n8n-nodes-base/community-package-json-name-still-default': 'off' },
	},
	{
		files: ['credentials/**/*.ts'],
		plugins,
		languageOptions,
		rules: {
			...configs.credentials.rules,
			// This rule wants a slug for n8n's own docs site. A community credential links to its own docs with a
			// full URL, as n8n's community node scanner expects.
			'n8n-nodes-base/cred-class-field-documentation-url-miscased': 'off',
		},
	},
	{
		files: ['nodes/**/*.ts'],
		plugins,
		languageOptions,
		rules: {
			...configs.nodes.rules,
			// These rules want inputs and outputs written as ['main']. n8n's community node scanner
			// (@n8n/scan-community-package), which verified nodes must pass, requires NodeConnectionTypes.Main.
			'n8n-nodes-base/node-class-description-inputs-wrong-regular-node': 'off',
			'n8n-nodes-base/node-class-description-outputs-wrong': 'off',
		},
	},
];
