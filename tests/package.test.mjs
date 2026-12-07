import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Leadsets } from '../nodes/Leadsets/Leadsets.node';

// Plain JavaScript on purpose: n8n-node lint checks .ts files for n8n Cloud rules, and this
// test needs the file system to check the package itself.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function files(dir, ext) {
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) return files(p, ext);
		return ext.test(name) ? [p] : [];
	});
}

const runtimeSources = [...files(join(root, 'nodes'), /\.ts$/), ...files(join(root, 'credentials'), /\.ts$/)];

describe('package rules for verified community nodes', () => {
	it('has no runtime dependencies and only n8n-workflow as a peer', () => {
		expect(pkg.dependencies === undefined || Object.keys(pkg.dependencies).length === 0).toBe(true);
		expect(pkg.peerDependencies).toEqual({ 'n8n-workflow': '*' });
	});

	it('has the metadata n8n checks', () => {
		expect(pkg.name).toBe('@leadsetsai/n8n-nodes-leadsets');
		expect(pkg.license).toBe('MIT');
		expect(pkg.keywords).toContain('n8n-community-node-package');
		expect(pkg.n8n.nodes).toEqual(['dist/nodes/Leadsets/Leadsets.node.js']);
		expect(pkg.n8n.credentials).toEqual(['dist/credentials/LeadsetsApi.credentials.js']);
		expect(pkg.repository.url).toContain('github.com/leadsets/n8n-nodes-leadsets');
		expect(pkg.author.email).toBe('arslan@leadsets.ai');
	});

	it.each(runtimeSources.map((f) => [f.replace(root, '')]))('%s does not touch env, files, processes or eval', (rel) => {
		const src = readFileSync(join(root, rel), 'utf8');
		expect(src).not.toMatch(/process\.env/);
		expect(src).not.toMatch(/\bfrom ['"](node:)?fs['"]|require\(['"](node:)?fs['"]\)|\bfs\./);
		expect(src).not.toMatch(/child_process/);
		expect(src).not.toMatch(/\beval\(|new Function\(/);
	});

	it('sets usableAsTool and main input and output', () => {
		const d = new Leadsets().description;
		expect(d.usableAsTool).toBe(true);
		expect(d.inputs).toEqual(['main']);
		expect(d.outputs).toEqual(['main']);
		expect(d.name).toBe('leadsets');
		expect(d.displayName).toBe('Leadsets');
	});
});

describe('copy rules', () => {
	const copyFiles = [
		...runtimeSources,
		join(root, 'README.md'),
		join(root, 'package.json'),
		...files(join(root, 'examples'), /\.json$/),
	];
	const banned = [
		['wrong spelling', /LeadSets|Lead Sets|LEADSETS/],
		['em dash', /—/],
		['waitlist or launch wording', /waitlist|coming soon|invite-only|at launch|10 December|December 10/i],
		['SOC 2 claim', /SOC ?2/i],
		['lifetime data', /lifetime data/i],
		['legal entity', /mobylogix/i],
		['guarantee', /guaranteed deliverable|guarantee/i],
		['MCP as transport', /mcp\.leadsets\.ai/i],
	];

	it.each(copyFiles.map((f) => [f.replace(root, '')]))('%s follows the copy rules', (rel) => {
		const text = readFileSync(join(root, rel), 'utf8');
		for (const [what, re] of banned) {
			expect(re.test(text), `${rel}: ${what}`).toBe(false);
		}
	});
});
