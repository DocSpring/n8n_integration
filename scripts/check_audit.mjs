// Fails on any npm audit advisory that audit-ignores.json doesn't list, on an ignore that has expired, and on an
// ignore that no longer matches an advisory (so the list can't grow stale).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const MAX_IGNORE_DAYS = 183;

function audit() {
	try {
		return execFileSync('npm', ['audit', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
	} catch (error) {
		// npm audit exits 1 when it finds anything; its JSON is still on stdout.
		if (typeof error.stdout === 'string' && error.stdout.trim().startsWith('{')) return error.stdout;
		throw error;
	}
}

const report = JSON.parse(audit());
if (!report.vulnerabilities)
	throw new Error(`npm audit returned no vulnerabilities key: ${JSON.stringify(report).slice(0, 500)}`);

const found = new Map();
for (const [name, vulnerability] of Object.entries(report.vulnerabilities)) {
	for (const via of vulnerability.via) {
		if (typeof via !== 'object') continue;
		const id = via.url.split('/').pop();
		found.set(`${name} ${id}`, `${name}: ${id} (${via.severity}) ${via.title}`);
	}
}

const { ignores } = JSON.parse(fs.readFileSync(new URL('../audit-ignores.json', import.meta.url), 'utf8'));
const today = new Date().toISOString().slice(0, 10);
const latest = new Date(Date.now() + MAX_IGNORE_DAYS * 86400000).toISOString().slice(0, 10);
const problems = [];
const ignored = new Set();
for (const ignore of ignores) {
	const key = `${ignore.package} ${ignore.id}`;
	if (!ignore.reason) problems.push(`${key}: the ignore has no reason`);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(ignore.expires ?? '')) problems.push(`${key}: expires must be YYYY-MM-DD`);
	else if (ignore.expires < today)
		problems.push(`${key}: the ignore expired on ${ignore.expires}. Fix it or renew it with a reason.`);
	else if (ignore.expires > latest) problems.push(`${key}: the ignore expires more than ${MAX_IGNORE_DAYS} days away`);
	if (!found.has(key)) problems.push(`${key}: npm audit no longer reports this. Remove the ignore.`);
	ignored.add(key);
}
for (const [key, text] of found) {
	if (!ignored.has(key)) problems.push(text);
}

if (problems.length > 0) {
	console.error(`npm audit: ${problems.length} problem(s)\n${problems.map((p) => `  ${p}`).join('\n')}`);
	process.exit(1);
}
console.log(`npm audit: nothing new (${ignored.size} advisories ignored until their expiry)`);
