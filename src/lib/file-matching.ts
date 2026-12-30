import type { Stats } from 'node:fs'
import is from '@sindresorhus/is'
import { defu } from 'defu'
import { existsSync, readFileSync } from 'node:fs'
import { opendir, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import picomatch from 'picomatch'
import { exec } from 'tinyexec'
import { escapePath, glob } from 'tinyglobby'
import { log } from './log'

// ─── Caches ─────────────────────────────────────────────────────────

type FileTree = {
	byName?: Map<string, string[]>
	depth: number
	files: Promise<string[]>
	namesIndexed?: boolean
	root?: string[]
	shallow?: string[]
}
type IgnoreRules = { files: Set<string>; patterns: string[] }

/** One extraction's shared discovery results, including work still in flight. */
export class MatchCache {
	readonly ignores = new Map<string, Promise<IgnoreRules>>()
	readonly repositories = new WeakMap<MatchOptions, Promise<string[]>>()
	readonly trees = new Map<string, FileTree>()
	readonly workspaces = new Map<string, Promise<string[]>>()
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
const MAX_LITERAL_PATHS = 1000
const MAX_SHALLOW_DIRECTORIES = 32
const MAX_DIRECTORY_ENTRIES = 2048
const MAX_CHILD_FILES = 64
const LITERAL_PATH = /^[\w@.\/ \-]+$/v
const isDefaultIgnored = picomatch(DEFAULT_IGNORE, { dot: true, posix: true })
const isTreeFile = picomatch('**', { dot: true, ignore: GIT_INTERNALS_IGNORE, posix: true })

/**
 * Rules for paths excluded from the file tree: git-ignored paths when
 * `respectIgnored` is set (falling back to a default list outside a git
 * repository), or nothing.
 */
async function readIgnoreRules(
	path: string,
	respectIgnored: boolean,
	paths?: string[],
): Promise<IgnoreRules> {
	const ignoredFiles = new Set<string>()
	if (!respectIgnored) {
		return { files: ignoredFiles, patterns: [] }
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
		// If Git already has global settings for pathspecs, keep the
		// unrestricted query to avoid conflicts with --literal-pathspecs.
		if (
			paths &&
			process.env.GIT_GLOB_PATHSPECS === undefined &&
			process.env.GIT_ICASE_PATHSPECS === undefined &&
			process.env.GIT_NOGLOB_PATHSPECS === undefined
		) {
			// Literal paths let git skip unrelated directories, even for names
			// containing glob characters or starting with a colon or dash.
			gitArguments.unshift('--literal-pathspecs')
			gitArguments.push('--', ...paths)
		}

		const { stdout } = await exec('git', gitArguments, {
			nodeOptions: { cwd: path, stdio: ['ignore', 'pipe', 'ignore'] },
			throwOnError: true,
		})

		const patterns: string[] = []
		for (const entry of stdout.split('\0')) {
			if (entry.endsWith('/')) {
				// Prune entire ignored directories during traversal.
				patterns.push(`${escapePath(entry)}**`)
			} else if (LITERAL_PATH.test(entry)) {
				// Git already expanded the ignore rules. Avoid compiling one
				// matcher per file and testing every other path against it.
				ignoredFiles.add(entry)
			} else if (entry !== '') {
				patterns.push(escapePath(entry))
			}
		}

		return { files: ignoredFiles, patterns }
	} catch {
		// Fallback to default ignore list if the command fails (e.g., not a git repository)
		return { files: new Set(), patterns: DEFAULT_IGNORE }
	}
}

function treeKey(path: string, respectIgnored: boolean): string {
	return `${path}\0${respectIgnored ? '1' : '0'}`
}

/** Memoized `readIgnoreRules`, keyed by path + respectIgnored. */
async function getIgnoreRules(
	path: string,
	respectIgnored: boolean,
	cache: MatchCache,
): Promise<IgnoreRules> {
	const key = treeKey(path, respectIgnored)
	let ignore = cache.ignores.get(key)

	if (!ignore) {
		ignore = readIgnoreRules(path, respectIgnored)
		cache.ignores.set(key, ignore)
	}

	return ignore
}

/**
 * Walk a directory up to the requested depth, excluding ignored paths and git's
 * internal `.git` directory.
 */
async function walkTree(path: string, ignore: IgnoreRules, depth?: number): Promise<string[]> {
	// Never traverse into symlinked directories: pnpm layouts contain
	// symlink cycles (e.g. monorepo test fixtures linking back to the
	// repo root), which multiply the tree without bound
	const files = await glob('**', {
		cwd: path,
		deep: depth,
		dot: true,
		followSymbolicLinks: false,
		ignore: [...ignore.patterns, GIT_INTERNALS_IGNORE],
	})
	const tree = ignore.files.size === 0 ? files : files.filter((file) => !ignore.files.has(file))
	log.debug(`File tree contains ${tree.length} entries`)
	return tree
}

/**
 * Give Git literal filenames for small directories and just the directory path
 * for wide ones. This lets Git prune ignored build output without also
 * searching unrelated source trees. The iterator closes on early return.
 */
async function readChildPaths(path: string, prefix: string): Promise<string[]> {
	// Ask Git about common output directories before opening them. These
	// names are only hints here. Git can still leave the directory visible.
	if (isDefaultIgnored(prefix)) {
		return [prefix]
	}

	const files: string[] = []
	try {
		const directory = await opendir(join(path, prefix), { bufferSize: MAX_CHILD_FILES })
		let count = 0
		for await (const child of directory) {
			// A directory of workspace folders or symlinks can have many
			// entries but very few files to check.
			if (++count > MAX_DIRECTORY_ENTRIES || files.length >= MAX_CHILD_FILES) {
				return [prefix]
			}

			// Apply the same file and path checks as the full tinyglobby walk.
			if (!child.isFile()) {
				continue
			}

			const file = `${prefix}${child.name}`
			if (isTreeFile(file)) {
				files.push(file)
			}
		}
	} catch {
		// Leave unreadable or disappearing directories to the normal walk.
		return [prefix]
	}

	return files
}

/** Bound open directory handles as well as entries per directory. */
async function shallowPaths(path: string, entries: string[]): Promise<string[] | undefined> {
	// Tinyglobby returns directory paths with a trailing slash.
	const directories = entries.filter((entry) => entry.endsWith('/'))
	if (directories.length > MAX_SHALLOW_DIRECTORIES || entries.length >= MAX_LITERAL_PATHS) {
		return undefined
	}

	const children = await Promise.all(
		directories.map(async (prefix) => readChildPaths(path, prefix)),
	)
	return [...entries.filter((entry) => !entry.endsWith('/')), ...children.flat()]
}

/**
 * A root manifest or a first-level Xcode file needs at most two directory
 * levels. Walk those first so git can limit its ignore search to the files we
 * actually found. Large argument lists fall back to the usual ignore query.
 */
async function buildTree(
	path: string,
	respectIgnored: boolean,
	depth: number,
	key: string,
	cache: MatchCache,
): Promise<string[]> {
	if (depth === Infinity) {
		log.debug(`Building file tree (respectIgnored: ${respectIgnored})...`)
		return walkTree(path, await getIgnoreRules(path, respectIgnored, cache))
	}

	// If another source (notably fileStats) needs a deeper walk in this
	// phase, share that walk before doing any I/O.
	await setImmediate()
	const deeper = cache.trees.get(key)
	if (deeper && deeper.depth > depth) {
		return filesAtDepth(deeper, depth)
	}

	const bounded = depth === 1 && respectIgnored
	const entries = await glob('**', {
		cwd: path,
		deep: bounded ? 0 : depth,
		dot: true,
		followSymbolicLinks: false,
		ignore: [GIT_INTERNALS_IGNORE],
		onlyFiles: !bounded,
	})
	if (!respectIgnored || entries.length === 0) {
		return entries
	}

	const paths = bounded ? await shallowPaths(path, entries) : entries
	if (!paths) {
		return walkTree(path, await getIgnoreRules(path, true, cache), depth)
	}

	if (paths.length === 0) {
		return []
	}

	// Leave room for quoting on Windows and for the git options.
	const ignore =
		paths.length < MAX_LITERAL_PATHS && paths.join('\0').length < 12_000
			? await readIgnoreRules(path, true, paths)
			: await getIgnoreRules(path, true, cache)
	const isIgnored = picomatch(ignore.patterns, { dot: true, posix: true })
	const visible = paths.filter((entry) => !ignore.files.has(entry) && !isIgnored(entry))

	// Finish the walk only if a directory we stopped reading is still visible.
	return bounded && visible.some((entry) => entry.endsWith('/'))
		? walkTree(path, ignore, depth)
		: visible
}

/**
 * A recursive walk can serve many manifest sources. Restrict it once per
 * requested depth so root patterns never have to test every nested file.
 */
async function filesAtDepth(tree: FileTree, depth: number): Promise<string[]> {
	const files = await tree.files
	if (depth === tree.depth) {
		return files
	}

	if (depth === 0) {
		tree.root ??= files.filter((file) => !file.includes('/'))
		return tree.root
	}

	// Depth 1 includes files in the root and its immediate children.
	tree.shallow ??= files.filter((file) => file.indexOf('/') === file.lastIndexOf('/'))
	return tree.shallow
}

function requestTree(
	path: string,
	respectIgnored: boolean,
	depth: number,
	cache = defaultCache,
): FileTree {
	const key = treeKey(path, respectIgnored)
	const cached = cache.trees.get(key)
	if (cached && cached.depth >= depth) {
		return cached
	}

	const files = buildTree(path, respectIgnored, depth, key, cache)
	const tree = { depth, files }
	cache.trees.set(key, tree)
	return tree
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
	return requestTree(path, respectIgnored, Infinity, cache).files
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
async function hasSettingsOnlyPnpmWorkspace(directory: string): Promise<boolean> {
	const pnpmWorkspacePath = join(directory, 'pnpm-workspace.yaml')
	if (!existsSync(pnpmWorkspacePath)) {
		return false
	}

	const { parse } = await import('yaml')
	const pnpmWorkspace = readConfigFile(pnpmWorkspacePath, parse)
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

async function findWorkspaceLocations(
	directory: string,
	workspaces: string[] | true,
): Promise<string[]> {
	if (workspaces !== true) {
		return validateWorkspaces(directory, workspaces)
	}

	if (await hasSettingsOnlyPnpmWorkspace(directory)) {
		return []
	}

	const { findWorkspaces } = await import('find-workspaces')
	const found = findWorkspaces(directory, { stopDir: dirname(directory) }) ?? []
	return validateWorkspaces(
		directory,
		found.map((workspace) => workspace.location),
	)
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
export async function getWorkspaces(
	directory: string,
	workspaces: boolean | string[] = true,
	cache = defaultCache,
): Promise<string[]> {
	// User opts out
	if (workspaces === false) {
		return []
	}

	let locations = cache.workspaces.get(directory)
	if (!locations) {
		locations = findWorkspaceLocations(directory, workspaces)
		cache.workspaces.set(directory, locations)
	}

	return locations
}

/**
 * Submodules, nested repositories and bare repositories have their own Git
 * context.
 */
function crossesRepository(root: string, workspace: string): boolean {
	let directory = workspace
	while (directory !== root) {
		if (existsSync(join(directory, GIT_ENTRY)) || existsSync(join(directory, 'HEAD'))) {
			return true
		}

		const parent = dirname(directory)
		if (parent === directory) {
			return true
		}

		directory = parent
	}

	return false
}

/**
 * Share the root walk with file statistics for workspaces in the same working
 * tree. Keep each path relative to its workspace so a hidden parent doesn't
 * hide files in the workspace's own totals.
 */
export async function cacheWorkspaceTrees(
	root: string,
	tree: string[],
	respectIgnored: boolean,
	cache: MatchCache,
): Promise<void> {
	const workspaces = await cache.workspaces.get(root)
	if (
		!workspaces ||
		workspaces.length === 0 ||
		(respectIgnored &&
			(process.env.GIT_DIR !== undefined ||
				process.env.GIT_WORK_TREE !== undefined ||
				process.env.GIT_CEILING_DIRECTORIES !== undefined))
	) {
		return
	}

	const subtrees = new Map<string, string[]>()
	for (const workspace of workspaces) {
		const prefix = relative(root, workspace).replaceAll(sep, '/')
		// Tinyglobby handles a literal backslash differently in its working directory.
		if (!prefix.includes('\\') && (!respectIgnored || !crossesRepository(root, workspace))) {
			subtrees.set(prefix, [])
		}
	}

	if (subtrees.size === 0) {
		return
	}

	for (const file of tree) {
		// A file may belong to several nested workspaces.
		for (let end = file.lastIndexOf('/'); end > 0; end = file.lastIndexOf('/', end - 1)) {
			subtrees.get(file.slice(0, end))?.push(file.slice(end + 1))
		}
	}

	for (const [prefix, files] of subtrees) {
		// Ignored or symlinked workspaces can be absent from the root walk.
		// Let them discover their files independently.
		if (files.length === 0) {
			continue
		}

		const key = treeKey(resolve(root, prefix), respectIgnored)
		cache.trees.set(key, { depth: Infinity, files: Promise.resolve(files) })
	}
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
const RECURSIVE_FILENAME = /^\*\*\/([\w.\-]+)$/v

/**
 * Collect recursive filename requests while the walk is in flight. Index only
 * those names, then let picomatch check hidden paths and other matching rules
 * on the candidates. Later requests can still use the tree.
 */
async function filesByName(tree: FileTree, name: string): Promise<string[]> {
	tree.byName ??= new Map()
	if (!tree.namesIndexed && !tree.byName.has(name)) {
		tree.byName.set(name, [])
	}

	const files = await tree.files
	if (!tree.namesIndexed && tree.byName.size > 1) {
		for (const file of files) {
			const basename = file.slice(file.lastIndexOf('/') + 1).toLowerCase()
			tree.byName.get(basename)?.push(file)
		}

		tree.namesIndexed = true
	}

	return tree.namesIndexed ? (tree.byName.get(name) ?? files) : files
}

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
			group.every((path) => path.length <= 512 && LITERAL_PATH.test(path) && !path.includes('..'))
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
	const locations = resolved.recursive
		? []
		: await getWorkspaces(resolved.path, resolved.workspaces, options.matchCache)
	const workspaces = locations.map((workspace) =>
		relative(resolved.path, workspace).replaceAll('\\', '/'),
	)
	let depth = matchDepth(effectivePatterns)
	if (workspaces.length > 0) {
		depth = depth === 0 && matchDepth(workspaces) === 0 ? 1 : Infinity
	}

	const tree = requestTree(resolved.path, resolved.respectIgnored, depth, options.matchCache)
	const name =
		effectivePatterns.length === 1 && workspaces.length === 0
			? RECURSIVE_FILENAME.exec(effectivePatterns[0]!)?.[1]
			: undefined
	const files =
		name === undefined
			? await filesAtDepth(tree, depth)
			: await filesByName(tree, name.toLowerCase())
	for (const prefix of workspacePrefixes(workspaces, files)) {
		effectivePatterns.push(...patterns.map((p) => `${prefix}/${p}`))
	}

	const isMatch = picomatch(effectivePatterns, { nocase: true })
	const results: string[] = []

	for (const filePath of files) {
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
		const ignore = await getIgnoreRules(
			resolved.path,
			resolved.respectIgnored,
			options.matchCache ?? defaultCache,
		)
		const matches = await glob(`**/${GIT_ENTRY}`, {
			cwd: resolved.path,
			dot: true,
			expandDirectories: false,
			followSymbolicLinks: false,
			ignore: [...ignore.patterns, GIT_SUBDIRECTORIES_IGNORE],
			onlyFiles: false,
		})
		candidates = matches
			.filter((match) => !ignore.files.has(match))
			.map((match) => resolve(resolved.path, match))
	} else {
		const directories =
			resolved.workspaces === false
				? [resolved.path]
				: [
						resolved.path,
						...(await getWorkspaces(resolved.path, resolved.workspaces, options.matchCache)),
					]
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
