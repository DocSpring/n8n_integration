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

const tree = JSON.parse(execFileSync('npm', ['ls', '--omit=dev', '--all', '--json', '--long'], { encoding: 'utf8' }));
const problems = [];
let count = 0;
function walk(deps) {
	for (const [name, dep] of Object.entries(deps ?? {})) {
		if (!dep.path) continue;
		count += 1;
		const manifest = JSON.parse(fs.readFileSync(path.join(dep.path, 'package.json'), 'utf8'));
		const licence = typeof manifest.license === 'string' ? manifest.license : manifest.license?.type;
		const parts = (licence ?? '').replace(/[()]/g, '').split(/ OR /);
		if (!parts.some((part) => ALLOWED.has(part.trim())))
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
