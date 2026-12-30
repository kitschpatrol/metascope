import type * as FileSystem from 'node:fs/promises'
import type * as Tinyglobby from 'tinyglobby'
import { mkdir, mkdtemp, opendir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { exec } from 'tinyexec'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	getGitConfigs,
	getGitRepositories,
	getMatches,
	getTree,
	resetMatchCache,
} from '../src/lib/file-matching'
import { getMetadata } from '../src/lib/metadata'
import { fileStatsSource } from '../src/lib/sources/file-stats'
import { firstOf } from '../src/lib/utilities/template-helpers'

// Record directory depth limits without changing the results of the walks.
const treeWalks = vi.hoisted(() => [] as Array<number | undefined>)
const treeIgnores = vi.hoisted(() => vi.fn())
const repositoryWalks = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', async (importOriginal) => {
	const actual = await importOriginal<typeof FileSystem>()
	return { ...actual, opendir: vi.fn(actual.opendir) }
})

vi.mock('tinyglobby', async (importOriginal) => {
	const actual = await importOriginal<typeof Tinyglobby>()
	return {
		...actual,
		async glob(patterns: string | string[], options?: Tinyglobby.GlobOptions) {
			if (patterns === '**') {
				treeWalks.push(options?.deep)
				treeIgnores(options?.ignore)
			} else if (patterns === '**/.git') {
				repositoryWalks()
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
		await mkdir(join(project, 'Target', 'nested'), { recursive: true })
		await writeFile(join(project, 'Target', 'Info.plist'), '')
		await writeFile(join(project, 'Target', 'nested', 'package.json'), '{}')
	})

	afterAll(async () => {
		await rm(project, { force: true, recursive: true })
	})

	beforeEach(() => {
		resetMatchCache()
		treeWalks.length = 0
		repositoryWalks.mockClear()
	})

	it('should share one walk between concurrent callers', async () => {
		const [first, second] = await Promise.all([getTree(project, true), getTree(project, true)])
		expect(first).toEqual(second)
		expect(treeWalks).toEqual([undefined])
	})

	it('should not walk the file tree when no selected source matches files', async () => {
		await getMetadata({ offline: true, path: project, sources: ['gitStats', 'codeStats'] })
		expect(treeWalks).toEqual([])
	})

	it('should search for repositories only once for Git config and statistics', async () => {
		await getMetadata({
			offline: true,
			path: project,
			recursive: true,
			sources: ['gitConfig', 'gitStats'],
		})
		expect(repositoryWalks).toHaveBeenCalledOnce()
		expect(treeWalks).toEqual([])
	})

	it('should walk the file tree once for several file-matching sources', async () => {
		const result = await getMetadata({
			offline: true,
			path: project,
			sources: ['licenseFile', 'nodePackageJson', 'readmeFile'],
		})
		expect(firstOf(result.nodePackageJson)?.data.name).toBe('lazy')
		expect(treeWalks).toEqual([0])
	})

	it('should share a root listing between concurrent root and first-level searches', async () => {
		const options = { path: project }
		const [manifest, plist] = await Promise.all([
			getMatches(options, ['package.json']),
			getMatches(options, ['*/Info.plist']),
		])
		expect(manifest).toEqual([join(project, 'package.json')])
		expect(plist).toEqual([join(project, 'Target', 'Info.plist')])
		// The bounded scan reads the children of each root directory separately.
		expect(treeWalks).toEqual([0])
	})

	it('should share the recursive walk when file statistics need the whole tree', async () => {
		const result = await getMetadata({
			offline: true,
			path: project,
			sources: ['nodePackageJson', 'xcodeInfoPlist', 'fileStats'],
		})
		expect(firstOf(result.fileStats)?.data.totalFileCount).toBe(4)
		expect(treeWalks).toEqual([undefined])
	})

	it('should reuse a tree across nested workspaces, counting directories relative to each root', async () => {
		const result = await getMetadata({
			offline: true,
			path: project,
			sources: ['fileStats'],
			workspaces: ['Target', 'Target/nested'],
		})
		expect(result.fileStats).toMatchObject([
			{ data: { totalDirectoryCount: 2, totalFileCount: 4 } },
			{ data: { totalDirectoryCount: 1, totalFileCount: 2 } },
			{ data: { totalDirectoryCount: 0, totalFileCount: 1 } },
		])
		expect(treeWalks).toEqual([undefined])
	})

	it('should expand a shallow cache when a later caller needs nested files', async () => {
		expect(await getMatches({ path: project }, ['package.json'])).toHaveLength(1)
		expect(await getMatches({ path: project, recursive: true }, ['package.json'])).toHaveLength(2)
		expect(await getMatches({ path: project }, ['**/package.json'])).toHaveLength(2)
		expect(treeWalks).toEqual([0, undefined])
	})

	it('shares recursive filename searches and preserves later glob and depth queries', async () => {
		const options = { path: project, recursive: true }
		const [packages, plistFiles, missing] = await Promise.all([
			getMatches(options, ['PACKAGE.json']),
			getMatches(options, ['info.PLIST']),
			getMatches(options, ['Cargo.toml']),
		])
		expect(packages).toEqual([
			join(project, 'package.json'),
			join(project, 'Target/nested/package.json'),
		])
		expect(plistFiles).toEqual([join(project, 'Target/Info.plist')])
		expect(missing).toEqual([])
		expect(await getMatches(options, ['README.md'])).toEqual([join(project, 'readme.md')])
		expect(await getMatches(options, ['*.json'])).toEqual(packages)
		expect(await getMatches({ path: project }, ['*.json'])).toEqual([packages[0]])
		expect(await getMatches({ path: project }, ['*/*.plist'])).toEqual(plistFiles)
		expect(await getTree(project, true)).toHaveLength(4)
		expect(treeWalks).toEqual([undefined])
	})
})

it('keeps workspace selections separate across phases of overlapping scans', async () => {
	const project = await mkdtemp(join(tmpdir(), 'metascope-concurrent-'))
	try {
		const workspaces = ['one', 'two']
		for (const name of workspaces) {
			const directory = join(project, name, '.github', 'workflows')
			await mkdir(directory, { recursive: true })
			await writeFile(join(directory, 'ci.yml'), `name: ${name}\n`)
		}

		const results = await Promise.all(
			workspaces.map(async (workspace) =>
				getMetadata({
					absolute: false,
					offline: true,
					path: project,
					respectIgnored: false,
					sources: ['metascope', 'nodePackageJson', 'githubActions'],
					workspaces: [workspace],
				}),
			),
		)
		for (const [index, result] of results.entries()) {
			expect(result.metascope?.data.workspaceDirectories).toEqual([workspaces[index]])
			expect(firstOf(result.githubActions)?.data.name).toBe(workspaces[index])
		}
	} finally {
		await rm(project, { force: true, recursive: true })
	}
})

describe('workspace patterns', () => {
	it('respects Git discovery boundaries between a root and a workspace', async () => {
		const root = await realpath(await mkdtemp(join(tmpdir(), 'metascope-boundary-')))
		try {
			const workspace = join(root, 'sub')
			await git(root, 'init', '-q', '-b', 'main')
			await mkdir(workspace)
			await writeFile(join(root, '.gitignore'), '*.log\n')
			await writeFile(join(workspace, 'kept.txt'), 'keep')
			await writeFile(join(workspace, 'ignored.log'), 'log')
			vi.stubEnv('GIT_CEILING_DIRECTORIES', root)

			const result = await getMetadata({
				offline: true,
				path: root,
				sources: ['fileStats'],
				workspaces: ['sub'],
			})
			expect(result.fileStats).toMatchObject([
				{ data: { totalFileCount: 1, totalSizeBytes: 4 } },
				{ data: { totalFileCount: 2, totalSizeBytes: 7 } },
			])
		} finally {
			vi.unstubAllEnvs()
			await rm(root, { force: true, recursive: true })
		}
	})

	it('scans a bare repository and paths with literal backslashes independently', async () => {
		const root = await mkdtemp(join(tmpdir(), 'metascope-bare-'))
		try {
			await git(root, 'init', '-q', '-b', 'main')
			const workspaces = ['bare']
			if (process.platform !== 'win32') {
				workspaces.push('with\\backslash')
			}

			for (const workspace of workspaces) {
				const path = join(root, workspace)
				await mkdir(path)
				if (workspace === 'bare') {
					await git(path, 'init', '-q', '--bare')
				}

				await writeFile(join(path, 'file.txt'), 'abc')
			}

			treeWalks.length = 0
			await getMetadata({ offline: true, path: root, sources: ['fileStats'], workspaces })
			expect(treeWalks).toHaveLength(1 + workspaces.length)
		} finally {
			await rm(root, { force: true, recursive: true })
		}
	})

	it('uses a nested repository’s own ignore rules for workspaces beneath it', async () => {
		const root = await mkdtemp(join(tmpdir(), 'metascope-nested-'))
		try {
			const repository = join(root, 'nested')
			const target = join(repository, 'target')
			await mkdir(target, { recursive: true })
			await git(root, 'init', '-q', '-b', 'main')
			await git(repository, 'init', '-q', '-b', 'main')
			await writeFile(join(repository, '.gitignore'), '*.log\n')
			await writeFile(join(target, 'one.txt'), 'abc')
			await writeFile(join(target, 'two.log'), 'skip')
			treeWalks.length = 0
			const result = await getMetadata({
				offline: true,
				path: root,
				sources: ['fileStats'],
				workspaces: ['nested/target'],
			})
			expect(result.fileStats).toMatchObject([
				{ data: { totalFileCount: 2, totalSizeBytes: 7 } },
				{ data: { totalFileCount: 1, totalSizeBytes: 3 } },
			])
			expect(treeWalks).toEqual([undefined, undefined])
		} finally {
			await rm(root, { force: true, recursive: true })
		}
	})

	it('matches the same nested files as individual patterns across many packages', async () => {
		const project = await mkdtemp(join(tmpdir(), 'metascope-many-'))
		try {
			const workspaces = Array.from({ length: 67 }, (_, index) => `packages/pkg-${index}`)
			workspaces[1] = '@scope/Some Package'
			workspaces[2] = 'tools/cli.js'
			for (const workspace of [...workspaces, 'packages/other', 'tools/cliXjs']) {
				await mkdir(join(project, workspace, 'Target'), { recursive: true })
				for (const file of ['Package.json', 'LICENSE.md', 'Target/Info.plist']) {
					await writeFile(join(project, workspace, file), '')
				}
			}

			resetMatchCache()
			const patterns = ['package.json', '{,un}licen{c,s}e{,.*}', '*/Info.plist']
			const matches = await getMatches(
				{ path: project, respectIgnored: false, workspaces },
				patterns,
			)
			const individual = workspaces.flatMap((path) =>
				patterns.map((pattern) => `${path}/${pattern}`),
			)
			expect(matches).toHaveLength(workspaces.length * patterns.length)
			expect(matches).toEqual(
				await getMatches({ path: project, respectIgnored: false, workspaces: false }, individual),
			)
		} finally {
			await rm(project, { force: true, recursive: true })
		}
	})

	it('does not match a directory named literally after a group of workspaces', async () => {
		const project = await mkdtemp(join(tmpdir(), 'metascope-braces-'))
		try {
			for (const name of ['one', 'two', '{one,two}']) {
				await mkdir(join(project, name))
				await writeFile(join(project, name, 'README.md'), '')
			}

			resetMatchCache()
			const matches = await getMatches(
				{ path: project, respectIgnored: false, workspaces: ['one', 'two'] },
				['README.md'],
			)
			expect(matches).toEqual([join(project, 'one/README.md'), join(project, 'two/README.md')])
		} finally {
			await rm(project, { force: true, recursive: true })
		}
	})
})

describe('shallow file discovery', () => {
	let project: string
	beforeAll(async () => {
		project = await mkdtemp(join(tmpdir(), 'metascope-shallow-'))
		await git(project, 'init', '-q', '-b', 'main')
		await writeFile(join(project, '.gitignore'), '*.json\nvendor/\n*.plist\n')
		await mkdir(join(project, 'vendor'))
		await mkdir(join(project, 'Target'))
		const lineSeparator = '\u{2028}'
		for (const file of [
			'-ignored.json',
			'ignored[1].json',
			'Package.json',
			'README.MD',
			'vendor/README.md',
			// A line separator matches README.* but is skipped by the tree's ** glob.
			`Target/README.line${lineSeparator}break`,
			'Target/Info.plist',
			'Target/Test-Info.plist',
		]) {
			await writeFile(join(project, file), '')
		}

		await git(project, 'add', '-f', 'Package.json', 'Target/Info.plist')
	})

	afterAll(async () => {
		await rm(project, { force: true, recursive: true })
	})

	it.each(['GIT_GLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS'])(
		'honors Git exclusions for shallow queries with %s set',
		async (setting) => {
			resetMatchCache()
			vi.stubEnv(setting, '1')
			try {
				expect(await getMatches({ path: project, workspaces: false }, ['*.json'])).toEqual([
					join(project, 'Package.json'),
				])
			} finally {
				vi.unstubAllEnvs()
			}
		},
	)

	it('prunes ignored directories without compiling a glob for each ignored file', async () => {
		resetMatchCache()
		treeIgnores.mockClear()
		const tree = await getTree(project, true)
		expect(tree).toContain('Package.json')
		expect(tree).toContain('Target/Info.plist')
		expect(tree).not.toContain('-ignored.json')
		expect(tree).not.toContain('Target/Test-Info.plist')
		expect(tree).not.toContain('vendor/README.md')
		expect(treeIgnores).toHaveBeenCalledWith(expect.arrayContaining(['vendor/**']))
		expect(treeIgnores).not.toHaveBeenCalledWith(expect.arrayContaining(['-ignored.json']))
	})

	it.each([
		{ directory: 'build', sampled: false },
		{ directory: 'generated', sampled: true },
	])(
		'prunes ignored $directory output and keeps all visible first-level matches',
		async ({ directory, sampled }) => {
			const root = await mkdtemp(join(tmpdir(), 'metascope-wide-'))
			try {
				await git(root, 'init', '-q', '-b', 'main')
				await writeFile(join(root, '.gitignore'), `${directory}/\n`)
				await mkdir(join(root, directory))
				await mkdir(join(root, 'App'))
				await writeFile(join(root, 'App/Info.plist'), '')
				// Exceed the bounded scan without relying on host-dependent timings.
				for (let index = 0; index < 300; index++) {
					await writeFile(join(root, directory, `${index}-Info.plist`), '')
				}

				const options = { path: root, workspaces: false }
				const patterns = ['*/*.plist']
				resetMatchCache()
				treeWalks.length = 0
				vi.mocked(opendir).mockClear()
				expect(await getMatches(options, patterns)).toEqual([join(root, 'App/Info.plist')])
				expect(treeWalks).toEqual([0])
				const opened = vi
					.mocked(opendir)
					.mock.calls.some(([path]) => resolve(String(path)) === join(root, directory))
				expect(opened).toBe(sampled)
				expect(await getMatches({ ...options, respectIgnored: false }, patterns)).toHaveLength(301)

				// A force-added file prevents Git from pruning the whole directory.
				const tracked = `${directory}/299-Info.plist`
				await git(root, 'add', '-f', tracked)
				resetMatchCache()
				treeWalks.length = 0
				expect(await getMatches(options, patterns)).toEqual([
					join(root, 'App/Info.plist'),
					join(root, tracked),
				])
				expect(treeWalks).toEqual([0, 1])

				await writeFile(join(root, '.gitignore'), `!${directory}/\n!${directory}/*.plist\n`)
				resetMatchCache()
				expect(await getMatches(options, patterns)).toHaveLength(301)
			} finally {
				await rm(root, { force: true, recursive: true })
			}
		},
	)

	it.each([true, false])(
		'should agree with a full walk with respectIgnored=%s',
		async (respectIgnored) => {
			const options = { path: project, respectIgnored, workspaces: false }
			const patterns = ['*.json', 'README.*', '*/README.*', '*/*.plist', '.gitignore']
			resetMatchCache()
			const shallow = await getMatches(options, patterns)
			expect(shallow).toContain(join(project, 'Package.json'))
			expect(shallow).toContain(join(project, 'Target', 'Info.plist'))
			expect(shallow).toHaveLength(respectIgnored ? 4 : 8)
			await getTree(project, respectIgnored)
			expect(await getMatches(options, patterns)).toEqual(shallow)
		},
	)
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
	let packages: string
	let linked: string
	let nested: string
	let project: string
	let outside: string

	beforeAll(async () => {
		outside = await mkdtemp(join(tmpdir(), 'metascope-no-repository-'))
		root = await mkdtemp(join(tmpdir(), 'metascope-git-repositories-'))
		packages = join(root, 'packages')
		linked = join(packages, 'linked')
		nested = join(packages, 'nested')
		project = join(root, 'untracked', 'project')

		await git(root, 'init', '-q', '-b', 'main')
		await writeFile(join(root, '.gitignore'), 'node_modules/\n')
		await mkdir(join(packages, 'site'), { recursive: true })
		await writeFile(join(packages, 'site', 'package.json'), '{ "name": "site" }\n')
		await git(root, 'add', '.')
		await git(
			root,
			'-c',
			'user.name=Test',
			'-c',
			'user.email=test@example.com',
			'commit',
			'-q',
			'-m',
			'Initial commit',
		)

		// Linked worktrees have a `.git` file and no config, like submodules
		await git(root, 'worktree', 'add', '-q', '--detach', linked)

		for (const repository of [nested, project]) {
			await mkdir(repository, { recursive: true })
			await git(repository, 'init', '-q', '-b', 'main')
		}

		await mkdir(join(root, 'node_modules', 'dependency'), { recursive: true })
	})

	afterAll(async () => {
		await rm(root, { force: true, recursive: true })
		await rm(outside, { force: true, recursive: true })
	})

	beforeEach(() => {
		resetMatchCache()
	})

	it('should find the root repository', async () => {
		expect(await getGitRepositories({ path: root, workspaces: false })).toEqual([root])
	})

	it('should find a repository that tracks nothing yet', async () => {
		expect(await getGitRepositories({ path: nested })).toEqual([nested])
	})

	it('should return nothing outside a repository', async () => {
		expect(await getGitRepositories({ path: outside })).toEqual([])
	})

	it.each([false, true])(
		'should find the repository above a package when recursive is %s',
		async (recursive) => {
			const options = { path: join(packages, 'site'), recursive }
			expect(await getGitRepositories(options)).toEqual([root])
			expect(await getGitConfigs(options)).toEqual([join(root, '.git/config')])
		},
	)

	it('should add workspace repositories to the one above a directory', async () => {
		expect(await getGitRepositories({ path: packages, workspaces: ['nested'] })).toEqual([
			root,
			nested,
		])
	})

	it('should add nested repositories to the one above a directory when recursive', async () => {
		const options = { path: packages, recursive: true }
		expect(await getGitRepositories(options)).toEqual([root, linked, nested])
		expect(await getGitConfigs(options)).toEqual([
			join(root, '.git/config'),
			join(nested, '.git/config'),
		])
	})

	it('should stop at the first repository above a directory', async () => {
		const path = join(linked, 'packages', 'site')
		expect(await getGitRepositories({ path })).toEqual([linked])
		// The worktree has no config of its own, and the one above it isn't used
		expect(await getGitConfigs({ path })).toEqual([])
	})

	it('should skip a repository above that ignores the directory', async () => {
		expect(await getGitRepositories({ path: join(root, 'node_modules', 'dependency') })).toEqual([])
	})

	it('should skip a repository above that tracks nothing in the directory', async () => {
		const path = join(root, 'untracked')
		expect(await getGitRepositories({ path })).toEqual([])
		expect(await getGitRepositories({ path, recursive: true })).toEqual([project])
	})

	it('should find a linked worktree', async () => {
		expect(await getGitRepositories({ path: linked })).toEqual([linked])
	})

	it('should find linked worktrees and nested repositories recursively', async () => {
		expect(await getGitRepositories({ path: root, recursive: true })).toEqual([
			root,
			linked,
			nested,
			project,
		])
	})

	it('should leave linked worktrees out of git configs', async () => {
		expect(await getGitConfigs({ path: linked })).toEqual([])
		expect(await getGitConfigs({ path: root, recursive: true })).toEqual([
			join(root, '.git/config'),
			join(nested, '.git/config'),
			join(project, '.git/config'),
		])
	})
})
