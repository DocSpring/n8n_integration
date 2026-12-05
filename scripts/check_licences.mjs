// The published package's runtime dependencies (none today; n8n supplies n8n-workflow) must be under a permissive
// licence: the package goes into every n8n that installs it. Dev dependencies don't ship and aren't checked.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED = new Set([
	'MIT',
	'ISC',
	'Apache-2.0',
	'BSD-2-Clause',
	'BSD-3-Clause',
	'0BSD',
	'BlueOak-1.0.0',
	'Unlicense',
]);

// Whether an SPDX expression lets us use the package under allowed licences only: OR needs one side allowed, AND
// both, AND binds tighter than OR, and parentheses group. `WITH` (a licence exception) is never allowed.
function allowed(licence) {
	if (!licence) return false;
	const tokens = licence.match(/\(|\)|[^\s()]+/g) ?? [];
	let i = 0;
	const orExpression = () => {
		let result = andExpression();
		while (tokens[i] === 'OR') {
			i += 1;
			result = andExpression() || result;
		}
		return result;
	};
	const andExpression = () => {
		let result = term();
		while (tokens[i] === 'AND') {
			i += 1;
			result = term() && result;
		}
		return result;
	};
	const term = () => {
		const token = tokens[i++];
		if (token === '(') {
			const result = orExpression();
			if (tokens[i++] !== ')') throw new Error('unbalanced');
			return result;
		}
		if (token === undefined) throw new Error('incomplete');
		if (tokens[i] === 'WITH') {
			i += 2;
			return false;
		}
		return ALLOWED.has(token);
	};
	// Text that isn't an SPDX expression ("SEE LICENSE IN LICENSE") isn't allowed: it needs a named exception.
	try {
		const result = orExpression();
		return i === tokens.length && result;
	} catch {
		return false;
	}
}

const tree = JSON.parse(execFileSync('npm', ['ls', '--omit=dev', '--all', '--json', '--long'], { encoding: 'utf8' }));
const problems = [];
let count = 0;
function walk(deps) {
	for (const [name, dep] of Object.entries(deps ?? {})) {
		if (!dep.path) continue;
		count += 1;
		const manifest = JSON.parse(fs.readFileSync(path.join(dep.path, 'package.json'), 'utf8'));
		const licence = typeof manifest.license === 'string' ? manifest.license : manifest.license?.type;
		if (!allowed(licence)) problems.push(`${name}@${dep.version}: ${licence ?? 'no licence'}`);
		problems.push(`${name}@${dep.version}: ${licence ?? 'no licence'}`);
		walk(dep.dependencies);
	}
}
walk(tree.dependencies);

if (problems.length > 0) {
	console.error(`Runtime dependencies without an allowed licence:\n${problems.map((p) => `  ${p}`).join('\n')}`);
	process.exit(1);
}
console.log(`Licences: ${count} runtime dependencies, all allowed`);
