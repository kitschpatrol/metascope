import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { getMetadata, GetMetadataOptions } from '../src/lib/index'

const [referenceDirectory, count = '12'] = process.argv.slice(2)
const pairs = Number(count)
if (
	referenceDirectory === undefined ||
	referenceDirectory === '' ||
	!Number.isSafeInteger(pairs) ||
	pairs < 4 ||
	pairs % 2 !== 0
) {
	throw new Error('Usage: pnpm bench:compare <reference dist directory> [even pair count >= 4]')
}

async function loadBuild(directory: string): Promise<typeof getMetadata> {
	const url = pathToFileURL(resolve(directory, 'lib/index.js'))
	const library = (await import(url.href)) as { getMetadata: typeof getMetadata }
	return library.getMetadata
}

const reference = await loadBuild(referenceDirectory)
const current = await loadBuild('dist')
assert.notEqual(reference, current, 'Pass a separate reference build to compare with dist.')

function initRepository(root: string): void {
	// Keep Git environment overrides from redirecting the temporary repository.
	const environment = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
	)
	execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root, env: environment })
}

/** Build the scaling cases outside the timed region, once for both builds. */
function populateWorkspaces(root: string): void {
	initRepository(root)
	writeFileSync(join(root, '.gitignore'), '*.log\n')
	writeFileSync(
		join(root, 'package.json'),
		JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
	)
	for (let index = 0; index < 32; index++) {
		const name = `package-${index}`
		const directory = join(root, 'packages', name)
		mkdirSync(join(directory, 'src'), { recursive: true })
		writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
		writeFileSync(join(directory, 'README.md'), `# ${name}\n`)
		for (let file = 0; file < 16; file++) {
			writeFileSync(join(directory, 'src', `${file}.js`), 'export default 1\n')
			writeFileSync(join(directory, 'src', `${file}.log`), 'ignored\n')
		}
	}
}

function populateIgnoredDirectory(root: string): void {
	initRepository(root)
	writeFileSync(join(root, '.gitignore'), 'build/\n')
	writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }))
	const directory = join(root, 'build')
	mkdirSync(directory)
	for (let index = 0; index < 20_000; index++) {
		writeFileSync(join(directory, `${index}.js`), '')
	}
}

using workspace = mkdtempDisposableSync(join(tmpdir(), 'metascope-bench-'))
populateWorkspaces(workspace.path)
using project = mkdtempDisposableSync(join(tmpdir(), 'metascope-bench-'))
populateIgnoredDirectory(project.path)

const cases: Record<string, GetMetadataOptions> = {
	'All sources fixture': { path: 'test/fixtures/all-sources' },
	'File statistics': { path: '.', sources: ['fileStats'] },
	'Full project': { path: '.' },
	'Git statistics': { path: '.', sources: ['gitStats'] },
	'Ignored build (metadata)': { path: project.path, template: 'metadata' },
	'Ignored build (version)': { path: project.path, template: 'versionJson' },
	'Many ignored files': { path: workspace.path, recursive: true, sources: ['nodePackageJson'] },
	'Many workspace files': { path: workspace.path, sources: ['fileStats'] },
	'Many workspace manifests': {
		path: workspace.path,
		respectIgnored: false,
		sources: [
			'goGoMod',
			'javaPomXml',
			'nodePackageJson',
			'pythonPyprojectToml',
			'readmeFile',
			'rubyGemspec',
			'rustCargoToml',
			'xcodeInfoPlist',
		],
	},
	'Metadata template': { path: '.', template: 'metadata' },
	'Package manifest': { path: '.', sources: ['nodePackageJson'] },
	'Project README': { path: '.', sources: ['readmeFile'] },
	'Recursive manifests': { path: '.', recursive: true, sources: ['nodePackageJson'] },
	'Version template': { path: '.', template: 'versionJson' },
	'Workspace manifests': { path: 'test/fixtures/workspaces', sources: ['nodePackageJson'] },
}

async function measure(extract: typeof getMetadata, options: GetMetadataOptions) {
	const start = performance.now()
	const result = await extract({ ...options, offline: true })
	const duration = performance.now() - start

	// Omit timing differences between otherwise identical scans.
	assert.notEqual(result, undefined, 'Expected the scan to find metadata')
	if (options.template === 'versionJson' && 'date' in result) {
		result.date = ''
	}

	if (result.metascope) {
		result.metascope.data.scannedAt = ''
		result.metascope.data.durationMs = 0
	}

	return { duration, result }
}

function median(values: number[]): number {
	const sorted = values.toSorted((a, b) => a - b)
	const middle = (sorted.length - 1) / 2
	return (sorted[Math.floor(middle)]! + sorted[Math.ceil(middle)]!) / 2
}

async function compare(options: GetMetadataOptions) {
	const before: number[] = []
	const after: number[] = []
	const ratios: number[] = []
	// Warm up both orders, then keep each pair close together in time.
	for (let index = -2; index < pairs; index++) {
		const reversed = index % 2 !== 0
		const first = await measure(reversed ? current : reference, options)
		const second = await measure(reversed ? reference : current, options)
		const [baseline, candidate] = reversed ? [second, first] : [first, second]
		assert.deepEqual(candidate.result, baseline.result)
		if (index < 0) {
			continue
		}

		before.push(baseline.duration)
		after.push(candidate.duration)
		ratios.push(baseline.duration / candidate.duration)
	}

	const speedup = median(ratios)
	const deviation = median(ratios.map((ratio) => Math.abs(ratio - speedup)))
	return {
		'Current (ms)': median(after).toFixed(2),
		'Reference (ms)': median(before).toFixed(2),
		'Relative MAD': `${((100 * deviation) / speedup).toFixed(1)}%`,
		speedup: `${speedup.toFixed(2)}×`,
	}
}

console.log(
	`Comparing ${pairs} pairs per case on ${process.version} (${process.platform} ${process.arch})`,
)
const rows = []
for (const [name, options] of Object.entries(cases)) {
	rows.push({ name, ...(await compare(options)) })
}

console.table(rows)
