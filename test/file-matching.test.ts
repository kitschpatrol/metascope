import type * as Tinyglobby from 'tinyglobby'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { exec } from 'tinyexec'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	getEnclosingGitRepository,
	getGitConfigs,
	getGitRepositories,
	getMatches,
	getTree,
	resetMatchCache,
} from '../src/lib/file-matching'
import { getMetadata } from '../src/lib/metadata'
import { fileStatsSource } from '../src/lib/sources/file-stats'
import { firstOf } from '../src/lib/utilities/template-helpers'

// Count full file tree walks without changing their results
const treeWalks = vi.hoisted(() => ({ count: 0 }))
vi.mock('tinyglobby', async (importOriginal) => {
	const actual = await importOriginal<typeof Tinyglobby>()
	return {
		...actual,
		async glob(patterns: string | string[], options?: Tinyglobby.GlobOptions) {
			if (patterns === '**') {
				treeWalks.count++
			}

			return actual.glob(patterns, options)
		},
	}
})

const projectRoot = resolve('.')

async function git(cwd: string, ...gitArguments: string[]): Promise<void> {
	await exec('git', gitArguments, { nodeOptions: { cwd }, throwOnError: true })
}

describe('file tree laziness', () => {
	let project: string

	beforeAll(async () => {
		project = await mkdtemp(join(tmpdir(), 'metascope-lazy-tree-'))
		await git(project, 'init', '-q', '-b', 'main')
		await writeFile(join(project, 'package.json'), '{ "name": "lazy" }\n')
		await writeFile(join(project, 'readme.md'), '# Lazy\n')
	})

	afterAll(async () => {
		await rm(project, { force: true, recursive: true })
	})

	beforeEach(() => {
		resetMatchCache()
		treeWalks.count = 0
	})

	it('should share one walk between concurrent callers', async () => {
		const [first, second] = await Promise.all([getTree(project, true), getTree(project, true)])
		expect(first).toEqual(second)
		expect(treeWalks.count).toBe(1)
	})

	it('should not walk the file tree when no selected source matches files', async () => {
		await getMetadata({ offline: true, path: project, sources: ['gitStats', 'codeStats'] })
		expect(treeWalks.count).toBe(0)
	})

	it('should walk the file tree once for several file-matching sources', async () => {
		const result = await getMetadata({
			offline: true,
			path: project,
			sources: ['licenseFile', 'nodePackageJson', 'readmeFile'],
		})
		expect(firstOf(result.nodePackageJson)?.data.name).toBe('lazy')
		expect(treeWalks.count).toBe(1)
	})
})

describe('getTree', () => {
	beforeEach(() => {
		resetMatchCache()
	})

	it('should exclude git internals', async () => {
		const tree = await getTree(projectRoot, true)
		expect(tree.length).toBeGreaterThan(0)
		expect(tree.some((entry) => entry.startsWith('.git/'))).toBe(false)
	})

	it('should still include other dot directories', async () => {
		const tree = await getTree(projectRoot, true)
		expect(tree.some((entry) => entry.startsWith('.github/workflows/'))).toBe(true)
	})

	it('should exclude git internals when not respecting ignores', async () => {
		const tree = await getTree(projectRoot, false)
		expect(tree.some((entry) => entry.startsWith('.git/'))).toBe(false)
	})

	it('should no longer expose git config files to pattern matching', async () => {
		expect(await getMatches({ path: projectRoot }, ['.git/config'])).toEqual([])
	})
})

describe('getGitConfigs', () => {
	let root: string
	let nested: string
	let ignored: string

	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), 'metascope-git-configs-'))
		nested = join(root, 'packages', 'nested')
		ignored = join(root, 'vendor', 'ignored')

		await git(root, 'init', '-q', '-b', 'main')
		await writeFile(join(root, '.gitignore'), 'vendor/\n')
		await writeFile(join(root, 'readme.md'), '# Root\n')

		await mkdir(nested, { recursive: true })
		await git(nested, 'init', '-q', '-b', 'main')
		await writeFile(join(nested, 'readme.md'), '# Nested\n')

		await mkdir(ignored, { recursive: true })
		await git(ignored, 'init', '-q', '-b', 'main')
	})

	afterAll(async () => {
		await rm(root, { force: true, recursive: true })
	})

	beforeEach(() => {
		resetMatchCache()
	})

	it('should find the root repository', async () => {
		expect(await getGitConfigs({ path: projectRoot })).toEqual([
			resolve(projectRoot, '.git/config'),
		])
	})

	it('should return nothing for a directory without a repository', async () => {
		expect(await getGitConfigs({ path: resolve('test/fixtures/_empty') })).toEqual([])
	})

	it('should only check the root when not recursive', async () => {
		expect(await getGitConfigs({ path: root, workspaces: false })).toEqual([
			join(root, '.git/config'),
		])
	})

	it('should include workspace repositories', async () => {
		expect(await getGitConfigs({ path: root, workspaces: ['packages/nested'] })).toEqual([
			join(root, '.git/config'),
			join(nested, '.git/config'),
		])
	})

	it('should find nested repositories recursively, skipping ignored paths', async () => {
		expect(await getGitConfigs({ path: root, recursive: true })).toEqual([
			join(root, '.git/config'),
			join(nested, '.git/config'),
		])
	})

	it('should find ignored nested repositories when not respecting ignores', async () => {
		expect(await getGitConfigs({ path: root, recursive: true, respectIgnored: false })).toEqual([
			join(root, '.git/config'),
			join(nested, '.git/config'),
			join(ignored, '.git/config'),
		])
	})

	it('should keep git internals out of file statistics', async () => {
		const result = firstOf(await fileStatsSource.extract({ options: { path: root } }))
		// Counts readme.md and packages/nested/readme.md. Dotfiles such as
		// .gitignore have always been excluded by the `**` pattern.
		expect(result?.data.totalFileCount).toBe(2)
		// Counts packages/nested; only directories that directly contain files
		// are counted, so packages itself is not
		expect(result?.data.totalDirectoryCount).toBe(1)
	})
})

describe('getGitRepositories', () => {
	let root: string
	let nested: string
	let linked: string

	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), 'metascope-git-repositories-'))
		nested = join(root, 'packages', 'nested')
		linked = join(root, 'linked')

		await git(root, 'init', '-q', '-b', 'main')
		await git(
			root,
			'-c',
			'user.name=Test',
			'-c',
			'user.email=test@example.com',
			'commit',
			'-q',
			'--allow-empty',
			'-m',
			'Initial commit',
		)
		await git(root, 'worktree', 'add', '-q', '--detach', linked)

		await mkdir(nested, { recursive: true })
		await git(nested, 'init', '-q', '-b', 'main')
	})

	afterAll(async () => {
		await rm(root, { force: true, recursive: true })
	})

	beforeEach(() => {
		resetMatchCache()
	})

	it('should find the root repository', async () => {
		expect(await getGitRepositories({ path: root, workspaces: false })).toEqual([root])
	})

	it('should return nothing for a directory without a repository', async () => {
		expect(await getGitRepositories({ path: resolve('test/fixtures/_empty') })).toEqual([])
	})

	it('should find a linked worktree', async () => {
		expect(await getGitRepositories({ path: linked })).toEqual([linked])
	})

	it('should find linked worktrees and nested repositories recursively', async () => {
		expect(await getGitRepositories({ path: root, recursive: true })).toEqual([
			root,
			linked,
			nested,
		])
	})

	it('should leave linked worktrees out of git configs', async () => {
		expect(await getGitConfigs({ path: linked })).toEqual([])
		expect(await getGitConfigs({ path: root, recursive: true })).toEqual([
			join(root, '.git/config'),
			join(nested, '.git/config'),
		])
	})
})

describe('getEnclosingGitRepository', () => {
	let root: string

	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), 'metascope-enclosing-repository-'))
		await mkdir(join(root, 'repository', '.git'), { recursive: true })
		await mkdir(join(root, 'repository', 'packages', 'site'), { recursive: true })
		// Linked worktrees and submodules have a `.git` file instead of a directory
		await mkdir(join(root, 'repository', 'submodule', 'docs'), { recursive: true })
		await writeFile(join(root, 'repository', 'submodule', '.git'), '')
	})

	afterAll(async () => {
		await rm(root, { force: true, recursive: true })
	})

	it.each([
		['repository', 'repository'],
		['repository/packages/site', 'repository'],
		['repository/submodule/docs', 'repository/submodule'],
	])('should resolve %s to %s', (directory, expected) => {
		expect(getEnclosingGitRepository(join(root, directory))).toBe(join(root, expected))
	})

	it('should return undefined outside a repository', () => {
		expect(getEnclosingGitRepository(root)).toBeUndefined()
	})
})
