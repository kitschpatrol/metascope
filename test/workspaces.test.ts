import { isAbsolute, resolve, sep } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { getMatches, getWorkspaces, resetMatchCache } from '../src/lib/file-matching'
import { getMetadata } from '../src/lib/metadata'
import { firstOf } from '../src/lib/utilities/template-helpers'

const fixturesDirectory = resolve('test/fixtures/workspaces')

describe('getWorkspaces', () => {
	beforeEach(() => {
		resetMatchCache()
	})

	it('should return empty array when disabled', async () => {
		expect(await getWorkspaces(fixturesDirectory, false)).toEqual([])
	})

	it('should auto-discover workspaces as absolute paths', async () => {
		const locations = await getWorkspaces(fixturesDirectory, true)
		expect(locations).toHaveLength(2)
		for (const location of locations) {
			expect(isAbsolute(location)).toBe(true)
			expect(location).toContain(`packages${sep}pkg-`)
		}
	})

	it('should not include the root directory in auto-discovered workspaces', async () => {
		const locations = await getWorkspaces(fixturesDirectory, true)
		expect(locations).not.toContain(fixturesDirectory)
	})

	it('should return memoized results on repeated calls', async () => {
		const first = await getWorkspaces(fixturesDirectory, true)
		const second = await getWorkspaces(fixturesDirectory, true)
		expect(first).toBe(second)
	})

	it('should return validated manual list as absolute paths', async () => {
		const locations = await getWorkspaces(fixturesDirectory, ['packages/pkg-a', 'packages/pkg-b'])
		expect(locations).toEqual([
			resolve(fixturesDirectory, 'packages/pkg-a'),
			resolve(fixturesDirectory, 'packages/pkg-b'),
		])
	})

	it('should skip non-existent manual paths', async () => {
		const locations = await getWorkspaces(fixturesDirectory, [
			'packages/pkg-a',
			'packages/does-not-exist',
		])
		expect(locations).toEqual([resolve(fixturesDirectory, 'packages/pkg-a')])
	})

	it('should skip duplicate manual paths', async () => {
		const locations = await getWorkspaces(fixturesDirectory, ['packages/pkg-a', 'packages/pkg-a'])
		expect(locations).toEqual([resolve(fixturesDirectory, 'packages/pkg-a')])
	})

	it('should skip paths that escape the directory', async () => {
		const locations = await getWorkspaces(fixturesDirectory, ['../../package.json'])
		expect(locations).toEqual([])
	})

	it('should skip non-string values', async () => {
		// @ts-expect-error - Intentional type error for testing
		const locations = await getWorkspaces(fixturesDirectory, [42, '', 'packages/pkg-a'])
		expect(locations).toEqual([resolve(fixturesDirectory, 'packages/pkg-a')])
	})
})

describe('getWorkspaces with pnpm-workspace.yaml', () => {
	const pnpmFixturesDirectory = resolve('test/fixtures/workspaces-pnpm')

	beforeEach(() => {
		resetMatchCache()
	})

	it('should not treat a settings-only pnpm-workspace.yaml as a monorepo', async () => {
		expect(await getWorkspaces(resolve(pnpmFixturesDirectory, 'settings-only'), true)).toEqual([])
	})

	it('should not treat an empty pnpm-workspace.yaml as a monorepo', async () => {
		expect(await getWorkspaces(resolve(pnpmFixturesDirectory, 'empty-file'), true)).toEqual([])
	})

	it('should only discover packages matching declared pnpm globs', async () => {
		const directory = resolve(pnpmFixturesDirectory, 'packages')
		expect(await getWorkspaces(directory, true)).toEqual([resolve(directory, 'packages/pkg-a')])
	})

	it('should use lerna packages alongside a settings-only pnpm-workspace.yaml', async () => {
		const directory = resolve(pnpmFixturesDirectory, 'lerna')
		expect(await getWorkspaces(directory, true)).toEqual([resolve(directory, 'packages/pkg-a')])
	})

	it('should still accept manual workspaces in a settings-only pnpm repo', async () => {
		const directory = resolve(pnpmFixturesDirectory, 'settings-only')
		expect(await getWorkspaces(directory, ['generated'])).toEqual([resolve(directory, 'generated')])
	})
})

describe('getMatches with workspaces', () => {
	beforeEach(() => {
		resetMatchCache()
	})

	it('should include workspace matches as absolute paths', async () => {
		const matches = await getMatches(
			{ path: fixturesDirectory, workspaces: ['packages/pkg-a', 'packages/pkg-b'] },
			['package.json'],
		)
		expect(matches).toContain(resolve(fixturesDirectory, 'package.json'))
		expect(matches).toContain(resolve(fixturesDirectory, 'packages/pkg-a/package.json'))
		expect(matches).toContain(resolve(fixturesDirectory, 'packages/pkg-b/package.json'))
	})

	it('should not include workspace matches when workspaces is false', async () => {
		const matches = await getMatches({ path: fixturesDirectory, workspaces: false }, [
			'package.json',
		])
		expect(matches).toEqual([resolve(fixturesDirectory, 'package.json')])
	})

	it('should deduplicate results', async () => {
		const matches = await getMatches(
			{ path: fixturesDirectory, recursive: true, workspaces: true },
			['package.json'],
		)
		const unique = new Set(matches)
		expect(matches).toHaveLength(unique.size)
	})

	it('should sort results by depth then alphabetically', async () => {
		const matches = await getMatches(
			{ path: fixturesDirectory, workspaces: ['packages/pkg-a', 'packages/pkg-b'] },
			['package.json'],
		)

		const sorted = matches.toSorted((a, b) => {
			const depthDifference = a.split(sep).length - b.split(sep).length
			return depthDifference === 0 ? a.localeCompare(b) : depthDifference
		})
		expect(matches).toEqual(sorted)
	})
})

describe('getMetadata with absolute flag', { timeout: 30_000 }, () => {
	it('should return absolute source paths by default', async () => {
		const result = await getMetadata({ path: '.', workspaces: false })
		const source = firstOf(result.nodePackageJson)?.source
		console.log(source)
		expect(source).toBeDefined()
		expect(isAbsolute(source!)).toBe(true)
		expect(source).toContain('package.json')
	})

	it('should return relative source paths when absolute is false', async () => {
		const result = await getMetadata({ absolute: false, path: '.', workspaces: false })
		const source = firstOf(result.nodePackageJson)?.source
		expect(source).toBeDefined()
		expect(isAbsolute(source!)).toBe(false)
	})

	it('should resolve metascope path to absolute by default', async () => {
		const result = await getMetadata({ path: '.', workspaces: false })
		expect(result.metascope).toBeDefined()
		expect(isAbsolute(result.metascope!.data.options.path)).toBe(true)
	})

	it('should return absolute workspace directories by default', async () => {
		const result = await getMetadata({
			path: 'test/fixtures/workspaces',
			workspaces: true,
		})
		expect(result.metascope).toBeDefined()
		expect(result.metascope!.data.workspaceDirectories.length).toBeGreaterThan(0)
		for (const directory of result.metascope!.data.workspaceDirectories) {
			expect(isAbsolute(directory)).toBe(true)
		}
	})

	it('should return relative workspace directories when absolute is false', async () => {
		const result = await getMetadata({
			absolute: false,
			path: 'test/fixtures/workspaces',
			workspaces: true,
		})
		expect(result.metascope).toBeDefined()
		for (const directory of result.metascope!.data.workspaceDirectories) {
			expect(isAbsolute(directory)).toBe(false)
		}
	})
})
