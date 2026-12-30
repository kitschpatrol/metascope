import assert from 'node:assert/strict'
import { resolve } from 'node:path'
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

const cases: Record<string, GetMetadataOptions> = {
	'All sources fixture': { path: 'test/fixtures/all-sources' },
	'File statistics': { path: '.', sources: ['fileStats'] },
	'Full project': { path: '.' },
	'Git statistics': { path: '.', sources: ['gitStats'] },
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
