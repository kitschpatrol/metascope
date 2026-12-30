import type * as FileSystem from 'node:fs/promises'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exec } from 'tinyexec'
import { expect, it, vi } from 'vitest'
import { getMetadata } from '../../src/lib/metadata'
import { sumFileSizes } from '../../src/lib/utilities/file-sizes'
import { firstOf } from '../../src/lib/utilities/template-helpers'

vi.mock('node:fs/promises', async (original) => {
	const actual = await original<typeof FileSystem>()
	return { ...actual, stat: vi.fn(actual.stat) }
})

it('shares size reads across sources while preserving their distinct file lists and fresh scans', async () => {
	const path = await realpath(await mkdtemp(join(tmpdir(), 'metascope-sizes-')))
	const tracked = join(path, 'tracked.txt')
	const reads = () => vi.mocked(stat).mock.calls.filter(([file]) => file === tracked).length
	try {
		await exec('git', ['init', '-q', '-b', 'main'], {
			nodeOptions: { cwd: path },
			throwOnError: true,
		})
		await writeFile(tracked, 'abc')
		await writeFile(join(path, '.hidden'), 'hidden')
		await exec('git', ['add', '.'], { nodeOptions: { cwd: path }, throwOnError: true })
		await writeFile(join(path, 'untracked.txt'), 'xy')

		const scan = async () =>
			getMetadata({ offline: true, path, sources: ['fileStats', 'gitStats'] })
		const first = await scan()
		expect(firstOf(first.fileStats)?.data).toMatchObject({ totalFileCount: 2, totalSizeBytes: 5 })
		expect(firstOf(first.gitStats)?.data).toMatchObject({
			trackedFileCount: 2,
			trackedSizeBytes: 9,
		})
		expect(reads()).toBe(1)

		await writeFile(tracked, 'a')
		const second = await scan()
		expect(firstOf(second.fileStats)?.data.totalSizeBytes).toBe(3)
		expect(firstOf(second.gitStats)?.data.trackedSizeBytes).toBe(7)
		expect(reads()).toBe(2)
	} finally {
		await rm(path, { force: true, recursive: true })
	}
})

it('reads each workspace file size once even without Git statistics', async () => {
	const path = await realpath(await mkdtemp(join(tmpdir(), 'metascope-workspace-')))
	try {
		const file = join(path, 'package', 'file.txt')
		await mkdir(join(path, 'package'))
		await writeFile(file, 'abc')
		const result = await getMetadata({
			offline: true,
			path,
			respectIgnored: false,
			sources: ['fileStats'],
			workspaces: ['package'],
		})
		expect(result.fileStats).toMatchObject([
			{ data: { totalSizeBytes: 3 } },
			{ data: { totalSizeBytes: 3 } },
		])
		expect(vi.mocked(stat).mock.calls.filter(([entry]) => entry === file)).toHaveLength(1)
	} finally {
		await rm(path, { force: true, recursive: true })
	}
})

it('counts repeated paths once per occurrence and missing files as zero', async () => {
	const path = join(process.cwd(), 'package.json')
	const { size } = await stat(path)
	const cache = new Map<string, number | Promise<number>>()
	const files = [path, path, join(path, 'missing')]
	expect(await sumFileSizes(files, cache)).toBe(size * 2)
	expect(cache.get(path)).toBe(size)
})
