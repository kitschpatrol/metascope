import type { Stats } from 'node:fs'
import is from '@sindresorhus/is'
import { defu } from 'defu'
import { findWorkspaces } from 'find-workspaces'
import { existsSync, readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import picomatch from 'picomatch'
import { exec } from 'tinyexec'
import { escapePath, glob } from 'tinyglobby'
import { parse as parseYaml } from 'yaml'
import { log } from './log'

// ─── Caches ─────────────────────────────────────────────────────────

type FileTree = { depth: number; files: Promise<string[]> }

/** One extraction's shared discovery results, including work still in flight. */
export class MatchCache {
	readonly ignores = new Map<string, Promise<string[]>>()
	readonly repositories = new WeakMap<MatchOptions, Promise<string[]>>()
	readonly trees = new Map<string, FileTree>()
	readonly workspaces = new Map<string, string[]>()
}

// Standalone source calls and benchmarks can also share a tree.
let defaultCache = new MatchCache()

/**
 * Clear the memoized ignore pattern, file tree, and workspace caches. Call
 * between test runs or when the same path needs to be re-scanned.
 */
export function resetMatchCache(): void {
	defaultCache = new MatchCache()
}

// ─── File Tree ──────────────────────────────────────────────────────

// Default ignore patterns for non-git environments or when git fails
const DEFAULT_IGNORE = [
	'**/node_modules/**',
	'**/dist/**',
	'**/build/**',
	'**/coverage/**',
	'**/.DS_Store',
]

// Git's internal directory is never part of the project tree. Its object
// store alone can hold more entries than the project itself, and nothing in it
// is project metadata. Git-backed sources locate repositories via
// `getGitConfigs` and `getGitRepositories` instead of the tree.
const GIT_INTERNALS_IGNORE = '**/.git/**'

/**
 * Glob patterns for paths excluded from the file tree: git-ignored paths when
 * `respectIgnored` is set (falling back to a default list outside a git
 * repository), or nothing.
 */
async function readIgnorePatterns(
	path: string,
	respectIgnored: boolean,
	files?: string[],
): Promise<string[]> {
	if (!respectIgnored) {
		return []
	}

	try {
		// `-z` yields NUL-separated unquoted paths, so names with
		// non-ASCII or special characters become valid glob patterns
		const gitArguments = [
			'ls-files',
			'--others',
			'--ignored',
			'--exclude-standard',
			'--directory',
			'-z',
		]
		if (files) {
			// Literal paths let git skip unrelated directories, even for names
			// containing glob characters or starting with a colon or dash.
			gitArguments.unshift('--literal-pathspecs')
			gitArguments.push('--', ...files)
		}

		const { stdout } = await exec('git', gitArguments, {
			nodeOptions: { cwd: path, stdio: ['ignore', 'pipe', 'ignore'] },
			throwOnError: true,
		})

		return stdout
			.split('\0')
			.filter(Boolean)
			.map((p) => {
				const escaped = escapePath(p)
				// Directory paths from git (trailing /) must become glob patterns
				// so tinyglobby skips them during traversal instead of walking into them
				return escaped.endsWith('/') ? `${escaped}**` : escaped
			})
	} catch {
		// Fallback to default ignore list if the command fails (e.g., not a git repository)
		return [...DEFAULT_IGNORE]
	}
}

/**
 * Memoized `readIgnorePatterns`, keyed by path + respectIgnored.
 */
async function getIgnorePatterns(
	path: string,
	respectIgnored: boolean,
	cache: MatchCache,
): Promise<string[]> {
	const key = `${path}\0${respectIgnored ? '1' : '0'}`
	let ignore = cache.ignores.get(key)

	if (!ignore) {
		ignore = readIgnorePatterns(path, respectIgnored)
		cache.ignores.set(key, ignore)
	}

	return ignore
}

/**
 * Walk a directory for its full recursive file tree, excluding ignored paths
 * and git's internal `.git` directory.
 */
async function buildTree(
	path: string,
	respectIgnored: boolean,
	cache: MatchCache,
): Promise<string[]> {
	log.debug(`Building file tree (respectIgnored: ${respectIgnored})...`)
	const ignore = await getIgnorePatterns(path, respectIgnored, cache)

	// Never traverse into symlinked directories: pnpm layouts contain
	// symlink cycles (e.g. monorepo test fixtures linking back to the
	// repo root), which multiply the tree without bound
	const tree = await glob('**', {
		cwd: path,
		dot: true,
		followSymbolicLinks: false,
		ignore: [...ignore, GIT_INTERNALS_IGNORE],
	})
	log.debug(`File tree contains ${tree.length} entries`)
	return tree
}

/**
 * A root manifest or a first-level Xcode file needs at most two directory
 * levels. Walk those first so git can limit its ignore search to the files we
 * actually found. Large argument lists fall back to the usual ignore query.
 */
async function buildShallowTree(
	path: string,
	respectIgnored: boolean,
	depth: number,
	key: string,
	cache: MatchCache,
): Promise<string[]> {
	// If another source (notably fileStats) needs a deeper walk in this
	// phase, share that walk before doing any I/O.
	await setImmediate()
	const deeper = cache.trees.get(key)
	if (deeper && deeper.depth > depth) {
		return deeper.files
	}

	const files = await glob('**', {
		cwd: path,
		deep: depth,
		dot: true,
		followSymbolicLinks: false,
		ignore: [GIT_INTERNALS_IGNORE],
	})
	if (!respectIgnored || files.length === 0) {
		return files
	}

	// Leave room for quoting on Windows and for the git options.
	const ignore =
		files.length < 1000 && files.join('\0').length < 12_000
			? await readIgnorePatterns(path, true, files)
			: await getIgnorePatterns(path, true, cache)
	const isIgnored = picomatch(ignore, { dot: true, posix: true })
	return files.filter((file) => !isIgnored(file))
}

async function requestTree(
	path: string,
	respectIgnored: boolean,
	depth: number,
	cache = defaultCache,
): Promise<string[]> {
	const key = `${path}\0${respectIgnored ? '1' : '0'}`
	const cached = cache.trees.get(key)
	if (cached && cached.depth >= depth) {
		return cached.files
	}

	const files =
		depth === Infinity
			? buildTree(path, respectIgnored, cache)
			: buildShallowTree(path, respectIgnored, depth, key, cache)
	cache.trees.set(key, { depth, files })
	return files
}

/**
 * Get the full recursive file tree for a directory, memoized by path +
 * respectIgnored. The tree is built on first request, so scans with no
 * file-matching sources never walk the filesystem. Returns relative POSIX paths
 * (internal to tinyglobby; callers receive absolute paths via getMatches).
 * Git's internal `.git` directory is always excluded.
 */
export async function getTree(
	path: string,
	respectIgnored: boolean,
	cache?: MatchCache,
): Promise<string[]> {
	return requestTree(path, respectIgnored, Infinity, cache)
}

// ─── Workspaces ─────────────────────────────────────────────────────

function validateWorkspaces(directory: string, workspaces: unknown[]): string[] {
	const seen = new Set<string>()
	const validated: string[] = []

	for (const workspace of workspaces) {
		if (!is.nonEmptyString(workspace)) {
			log.warn(`Skipping invalid workspace: expected non-empty string, got ${is(workspace)}`)
			continue
		}

		const absolute = resolve(directory, workspace)
		if (absolute === directory) {
			continue
		}

		if (!absolute.startsWith(directory)) {
			log.warn(`Skipping workspace "${workspace}": must be a child of "${directory}"`)
			continue
		}

		if (!existsSync(absolute)) {
			log.warn(`Skipping workspace "${workspace}": path does not exist`)
			continue
		}

		if (seen.has(absolute)) {
			log.warn(`Skipping workspace "${workspace}": duplicate entry`)
			continue
		}

		seen.add(absolute)
		validated.push(absolute)
	}

	return validated
}

function readConfigFile(filePath: string, parse: (text: string) => unknown): unknown {
	try {
		return parse(readFileSync(filePath, 'utf8'))
	} catch {
		return undefined
	}
}

/**
 * As of pnpm 10, projects keep settings in `pnpm-workspace.yaml`, so
 * single-package repos often have one without a `packages` field.
 * `find-workspaces` treats such a file as the glob `**`, turning every named
 * `package.json` below the root (`dist/`, test fixtures, scratch directories)
 * into a phantom workspace. Lerna packages take precedence in
 * `find-workspaces`, and repos that also declare package.json workspaces keep
 * the `find-workspaces` result.
 */
function hasSettingsOnlyPnpmWorkspace(directory: string): boolean {
	const pnpmWorkspace = readConfigFile(join(directory, 'pnpm-workspace.yaml'), parseYaml)
	if (
		pnpmWorkspace === undefined ||
		(is.plainObject(pnpmWorkspace) && is.array(pnpmWorkspace.packages, is.string))
	) {
		return false
	}

	const lernaJson = readConfigFile(join(directory, 'lerna.json'), JSON.parse)
	if (is.plainObject(lernaJson) && is.array(lernaJson.packages, is.string)) {
		return false
	}

	const packageJson = readConfigFile(join(directory, 'package.json'), JSON.parse)
	const declaresPackageWorkspaces =
		is.plainObject(packageJson) &&
		(packageJson.workspaces !== undefined || packageJson.bolt !== undefined)

	return !declaresPackageWorkspaces
}

/**
 * Get workspace locations for a directory, memoized by directory path. Returns
 * all found workspace location paths as absolute paths.
 *
 * Directories to any monorepo workspaces... only supports yarn, npm, pnpm,
 * lerna, and bolt at the moment. Never includes the root path!
 *
 * @param directory - The root directory to search from
 * @param workspaces - `false` to disable, `true` to auto-discover, `string[]`
 *   for a manual list
 * @param cache - Shared discovery results for this scan
 */
export function getWorkspaces(
	directory: string,
	workspaces: boolean | string[] = true,
	cache = defaultCache,
): string[] {
	// User opts out
	if (workspaces === false) {
		return []
	}

	let locations = cache.workspaces.get(directory)
	if (!locations) {
		let candidates: unknown[] = []
		if (workspaces !== true) {
			candidates = workspaces
		} else if (!hasSettingsOnlyPnpmWorkspace(directory)) {
			candidates =
				findWorkspaces(directory, { stopDir: dirname(directory) })?.map(
					(value) => value.location,
				) ?? []
		}

		locations = validateWorkspaces(directory, candidates)
		cache.workspaces.set(directory, locations)
	}

	return locations
}

// ─── File Matching ──────────────────────────────────────────────────

type MatchOptions = {
	matchCache?: MatchCache
	path: string
	recursive?: boolean
	respectIgnored?: boolean
	workspaces?: boolean | string[]
}

const DEFAULT_MATCH_OPTIONS: Required<Omit<MatchOptions, 'matchCache'>> = {
	path: '.',
	recursive: false,
	respectIgnored: true,
	workspaces: true,
}

// Only bound simple patterns. In particular, negation, ** and
// character classes can match paths deeper than the visible separators.
const SHALLOW_PATTERN = /^[\w.*,\{\}\-]+(?:\/[\w.*,\{\}\-]+)?$/v

function matchDepth(patterns: string[]): number {
	let depth = 0
	for (const pattern of patterns) {
		if (pattern.includes('**') || !SHALLOW_PATTERN.test(pattern)) {
			return Infinity
		}

		if (pattern.includes('/')) {
			depth = 1
		}
	}

	return depth
}

const LITERAL_WORKSPACE = /^[\w@.\/ \-]+$/v

/**
 * Let picomatch compile a group of workspace roots into one alternative instead
 * of testing every file against each workspace separately. Leave glob syntax
 * and brace ranges in workspace names alone. Picomatch also accepts an exact
 * string match, so keep individual patterns when a file could literally contain
 * a generated brace expression.
 */
function workspacePrefixes(paths: string[], tree: string[]): string[] {
	if (paths.length < 2 || tree.some((file) => file.includes('{'))) {
		return paths
	}

	const prefixes: string[] = []
	const batchSize = 64
	for (let index = 0; index < paths.length; index += batchSize) {
		const group = paths.slice(index, index + batchSize)
		// Leave ample room for the file pattern under picomatch's 64 KiB limit.
		if (
			group.length > 1 &&
			group.every(
				(path) => path.length <= 512 && LITERAL_WORKSPACE.test(path) && !path.includes('..'),
			)
		) {
			prefixes.push(`{${group.join(',')}}`)
		} else {
			prefixes.push(...group)
		}
	}

	return prefixes
}

/**
 * Find files matching glob patterns in a directory's file tree.
 *
 * - Memoizes the file tree internally (keyed by path + respectIgnored)
 * - Auto-prepends `**\/` to patterns when `options.recursive` is true
 * - Always uses case-insensitive matching
 * - When `options.workspaces` is set, also matches files in workspace
 *   directories dynamically.
 *
 * @param options - Must include `path`; optionally `recursive`,
 *   `respectIgnored`, and `workspaces`
 * @param patterns - Root-relative glob patterns (e.g. `['package.json']`,
 *   `['*.gemspec']`)
 * @param patternsRecursive - Optionally explicitly specify recursive pattern
 *   variation, otherwise `**\/` is prepended automatically
 */
export async function getMatches(
	options: MatchOptions,
	patterns: string[],
	patternsRecursive?: string[],
): Promise<string[]> {
	const resolved = defu(options, DEFAULT_MATCH_OPTIONS)

	// Recursive patterns already cover all workspaces.
	const effectivePatterns = resolved.recursive
		? (patternsRecursive ?? patterns.map((p) => `**/${p}`))
		: [...patterns]
	const workspaces = resolved.recursive
		? []
		: getWorkspaces(resolved.path, resolved.workspaces, options.matchCache).map((workspace) =>
				relative(resolved.path, workspace).replaceAll('\\', '/'),
			)
	let depth = matchDepth(effectivePatterns)
	if (workspaces.length > 0) {
		depth = depth === 0 && matchDepth(workspaces) === 0 ? 1 : Infinity
	}

	const tree = await requestTree(resolved.path, resolved.respectIgnored, depth, options.matchCache)
	for (const prefix of workspacePrefixes(workspaces, tree)) {
		effectivePatterns.push(...patterns.map((p) => `${prefix}/${p}`))
	}

	const isMatch = picomatch(effectivePatterns, { nocase: true })
	const results: string[] = []

	// Iterate over the single, fully-cached master tree
	for (const filePath of tree) {
		if (isMatch(filePath)) {
			results.push(resolve(resolved.path, filePath))
		}
	}

	return sortByDepth(results)
}

/**
 * Sort absolute paths by depth (shallowest first), then alphabetically.
 */
function sortByDepth(paths: string[]): string[] {
	// Pre-compute depths to avoid repeated splitting in the comparator
	const decorated = paths.map((p) => ({ depth: p.split(sep).length, path: p }))
	decorated.sort((a, b) => {
		const depthDelta = a.depth - b.depth
		return depthDelta === 0 ? a.path.localeCompare(b.path) : depthDelta
	})
	return decorated.map((d) => d.path)
}

// ─── Git Repositories ───────────────────────────────────────────────

const GIT_ENTRY = '.git'
const GIT_CONFIG_PATH = '.git/config'

// Keeps recursive crawls out of git's object store and other internals while
// still matching `.git` itself
const GIT_SUBDIRECTORIES_IGNORE = '**/.git/*/**'

/**
 * Keep the paths that exist and pass `accept`.
 */
async function filterByStats(
	paths: string[],
	accept: (stats: Stats) => boolean,
): Promise<string[]> {
	const results: string[] = []
	for (const path of paths) {
		try {
			if (accept(await stat(path))) {
				results.push(path)
			}
		} catch {
			// Doesn't exist
		}
	}

	return results
}

/**
 * Find git working trees at or below a directory by locating their `.git`
 * entries, which the file tree deliberately excludes.
 *
 * - Non-recursive: checks the root and each workspace directory directly, with
 *   no filesystem walk
 * - Recursive: walks the tree for nested repositories, skipping git-ignored
 *   paths like the file tree does
 */
async function findRepositoriesWithin(options: MatchOptions): Promise<string[]> {
	const resolved = defu(options, DEFAULT_MATCH_OPTIONS)

	let candidates: string[]
	if (resolved.recursive) {
		const ignore = await getIgnorePatterns(
			resolved.path,
			resolved.respectIgnored,
			options.matchCache ?? defaultCache,
		)
		const matches = await glob(`**/${GIT_ENTRY}`, {
			cwd: resolved.path,
			dot: true,
			expandDirectories: false,
			followSymbolicLinks: false,
			ignore: [...ignore, GIT_SUBDIRECTORIES_IGNORE],
			onlyFiles: false,
		})
		candidates = matches.map((match) => resolve(resolved.path, match))
	} else {
		const directories =
			resolved.workspaces === false
				? [resolved.path]
				: [resolved.path, ...getWorkspaces(resolved.path, resolved.workspaces, options.matchCache)]
		candidates = directories.map((directory) => resolve(directory, GIT_ENTRY))
	}

	const entries = await filterByStats(candidates, (stats) => stats.isDirectory() || stats.isFile())
	return sortByDepth(entries).map((entry) => dirname(entry))
}

/**
 * Whether the repository that contains a directory tracks nothing in it, such
 * as for a dependency in `node_modules`, or a project below a home directory
 * that is itself a repository.
 */
async function isUntrackedDirectory(directory: string): Promise<boolean> {
	const { exitCode } = await exec('git', ['ls-files', '--error-unmatch', '--', '.'], {
		nodeOptions: { cwd: directory, stdio: 'ignore' },
	})
	// Other failures mean git can't read the repository. Sources that go on to
	// use it report why.
	return exitCode === 1
}

/**
 * Find the git working tree that a directory belongs to, which may be the
 * directory itself. Searches upward and stops at the first working tree root.
 * Returns undefined when that repository is above the directory and tracks
 * nothing in it, since it doesn't describe what's there.
 */
async function findContainingRepository(path: string): Promise<string | undefined> {
	const directory = resolve(path)
	let repository = directory
	while (!existsSync(join(repository, GIT_ENTRY))) {
		const parent = dirname(repository)
		if (parent === repository) {
			return undefined
		}

		repository = parent
	}

	return repository !== directory && (await isUntrackedDirectory(directory))
		? undefined
		: repository
}

/**
 * Find the git working trees that describe a directory. Returns absolute paths
 * to the working tree roots, shallowest first.
 *
 * The first is the repository that the directory belongs to, which may be
 * rooted above it, as for one package in a monorepo. Workspaces and recursive
 * searches add the repositories below the directory.
 *
 * Includes linked worktrees and submodules, whose `.git` is a file rather than
 * a directory.
 */
export async function getGitRepositories(options: MatchOptions): Promise<string[]> {
	// GitConfig and gitStats receive the same phase options. Share both
	// ancestor checks and the potentially recursive search for nested repos.
	const cache = options.matchCache?.repositories
	const pending = cache?.get(options)
	if (pending) {
		return pending
	}

	const repositories = findGitRepositories(options)
	cache?.set(options, repositories)
	return repositories
}

async function findGitRepositories(options: MatchOptions): Promise<string[]> {
	const [containing, within] = await Promise.all([
		findContainingRepository(options.path),
		findRepositoriesWithin(options),
	])
	return containing === undefined ? within : [...new Set([containing, ...within])]
}

/**
 * Find the `.git/config` files of the repositories that `getGitRepositories`
 * returns. Returns absolute paths to the config files, shallowest first.
 *
 * Linked worktrees and submodules are excluded, since their `.git` is a file
 * pointing at another repository's git directory rather than a directory with
 * its own config.
 */
export async function getGitConfigs(options: MatchOptions): Promise<string[]> {
	const repositories = await getGitRepositories(options)
	return filterByStats(
		repositories.map((repository) => join(repository, GIT_CONFIG_PATH)),
		(stats) => stats.isFile(),
	)
}
