// Packs the package as npm would publish it, installs it in an empty folder, and loads the node and credential
// through the paths package.json's `n8n` key gives, as n8n does. Fails if a file is missing from the package or an unexpected one is in it or a
// built file doesn't load.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'n8n-docspring-smoke-'));
try {
	const [packed] = JSON.parse(
		execFileSync('npm', ['pack', '--json', '--pack-destination', work], { cwd: root, encoding: 'utf8' }),
	);
	const unexpected = packed.files
		.map((f) => f.path)
		.filter((p) => !/^(dist\/|index\.js$|package\.json$|README\.md$|LICENSE)/.test(p));
	if (unexpected.length > 0) throw new Error(`The package has files outside dist/: ${unexpected.join(', ')}`);

	fs.writeFileSync(path.join(work, 'package.json'), '{"private": true}\n');
	execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', path.join(work, packed.filename)], {
		cwd: work,
		stdio: 'inherit',
	});
	// npm installs n8n-workflow beside it, as a peer dependency, as n8n supplies it.
	const installed = path.join(work, 'node_modules', '@docspring', 'n8n-nodes-docspring');
	const manifest = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
	const require = createRequire(path.join(installed, 'package.json'));
	const loaded = [];
	for (const file of [...manifest.n8n.nodes, ...manifest.n8n.credentials]) {
		// n8n takes the class named after the file: DocSpringTrigger.node.js exports DocSpringTrigger.
		const name = path.basename(file).split('.')[0];
		const Class = require(path.join(installed, file))[name];
		if (typeof Class !== 'function') throw new Error(`${file} exports no class`);
		const instance = new Class();
		const displayName = instance.description?.displayName ?? instance.displayName;
		if (!displayName) throw new Error(`${file}: ${name} has no display name`);
		const icons = [instance.description?.icon, instance.icon]
			.filter(Boolean)
			.flatMap((icon) => (typeof icon === 'string' ? [icon] : Object.values(icon)));
		if (icons.length === 0) throw new Error(`${file}: ${name} has no icon`);
		for (const icon of icons) {
			const iconFile = icon.replace(/^file:/, '');
			if (!fs.existsSync(path.join(path.dirname(path.join(installed, file)), iconFile))) {
				throw new Error(`${file}: the icon ${iconFile} isn't in the package`);
			}
		}
		loaded.push(`${name} (${displayName})`);
	}
	console.log(`Smoke test: ${packed.filename} loads ${loaded.join(', ')}`);
} finally {
	fs.rmSync(work, { recursive: true, force: true });
}
