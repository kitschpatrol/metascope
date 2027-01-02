/* eslint-disable complexity */
import is from '@sindresorhus/is'
import { replaceCore } from 'case-police'
import abbreviates from 'case-police/dict/abbreviates.json' with { type: 'json' }
import brands from 'case-police/dict/brands.json' with { type: 'json' }
import general from 'case-police/dict/general.json' with { type: 'json' }
import products from 'case-police/dict/products.json' with { type: 'json' }
import softwares from 'case-police/dict/softwares.json' with { type: 'json' }
import path from 'node:path'
import { titleCase } from 'string-ts'
import type { CodeMetaJson } from '../sources/codemeta-json'
import type { NodePackageJsonData } from '../sources/node-package-json'

const casePoliceDict: Record<string, string> = {
	...abbreviates,
	...brands,
	...general,
	...products,
	...softwares,
}

// ─── OneOrMany Helpers ──────────────────────────────────────────────

/**
 * Extract the first element from a `OneOrMany` value.
 *
 * Metadata sources may return a single record or an array of records. This
 * helper normalizes access so you can safely retrieve the first record
 * regardless of cardinality.
 */
export function firstOf<T>(value: T | T[] | undefined): T | undefined {
	if (value === undefined) {
		return undefined
	}

	return Array.isArray(value) ? value[0] : value
}

/**
 * Wrap a value in an array if it isn't one already. Returns an empty array for
 * `undefined` or `null`.
 */
// eslint-disable-next-line unicorn/no-null -- Null is a documented input that produces an empty array.
export function ensureArray<T>(value: null | T | T[] | undefined): T[] {
	if (value === undefined || value === null) {
		return []
	}

	return Array.isArray(value) ? value : [value]
}

/**
 * Collect values from all records in a `OneOrMany<SourceRecord<D>>` source.
 * Runs the accessor on each record's `.data` and returns all non-undefined
 * results.
 *
 * Useful for extracting a specific field from sources that may contain multiple
 * records (e.g. multiple Cargo.toml files in a workspace).
 */
export function collectField<T extends { data: unknown }, R>(
	source: T | T[] | undefined,
	accessor: (data: T['data']) => R | undefined,
): R[] {
	if (source === undefined) {
		return []
	}

	const records = Array.isArray(source) ? source : [source]
	return records
		.map((record) => accessor(record.data))
		.filter((value): value is R => value !== undefined)
}

/**
 * Collect and flatten array values from all records in a
 * `OneOrMany<SourceRecord<D>>` source. Runs the accessor on each record's
 * `.data` and flattens the resulting arrays.
 */
export function collectArrayField<T extends { data: unknown }, R>(
	source: T | T[] | undefined,
	accessor: (data: T['data']) => R[] | undefined,
): R[] {
	if (source === undefined) {
		return []
	}

	const records = Array.isArray(source) ? source : [source]
	return records.flatMap((record) => accessor(record.data) ?? [])
}

/**
 * Return the array if non-empty, otherwise undefined. Useful for converting
 * empty collection results to undefined before `stripUndefined`.
 */
export function nonEmpty<T>(array: T[]): T[] | undefined {
	return array.length > 0 ? array : undefined
}

// ─── String Helpers ─────────────────────────────────────────────────

/**
 * Split a string on commas, trimming each part and filtering out empty strings.
 * Returns an empty array for `undefined` or empty input.
 */
export function splitCommaSeparated(value: string | undefined): string[] {
	return value === undefined
		? []
		: value
				.split(',')
				.map((s) => s.trim())
				.filter((s) => s.length > 0)
}

/**
 * Join an array of strings with a delimiter, filtering out undefined values.
 */
export function toDelimitedString(
	source: Array<string | undefined> | string | string[] | undefined,
	delimiter = ', ',
): string | undefined {
	if (source === undefined) {
		return undefined
	}

	if (Array.isArray(source)) {
		const filtered = source.filter((s): s is string => s !== undefined)
		return filtered.length > 0 ? filtered.join(delimiter) : undefined
	}

	return source
}

/**
 * Convert a URL or path to a markdown link using its basename as the label.
 */
export function toMarkdownLink(value: string | undefined): string | undefined {
	return is.nonEmptyStringAndNotWhitespace(value)
		? `[${path.basename(value)}](${value})`
		: undefined
}

/**
 * Wrap a value in a markdown link if a URL is provided, otherwise return the
 * value as-is.
 */
export function toOptionalMarkdownLink(name: string, url: string | undefined): string {
	return is.nonEmptyStringAndNotWhitespace(url) ? `[${name}](${url})` : name
}

/**
 * Convert bytes to megabytes (rounded). (MB, not MiB.)
 */
export function toMb(bytes: unknown): number | undefined {
	return is.positiveNumber(bytes) ? Math.round((bytes / 1000 / 1000) * 100) / 100 : undefined
}

/**
 * Strip the namespace or directory prefix from a package name or path.
 */
export function stripNamespace(value: string): string {
	return path.basename(value)
}

/**
 * Convert a package name to a human-friendly alias using title case and
 * brand-name corrections.
 */
export function toAlias(value: string | undefined): string | undefined {
	if (is.nonEmptyString(value)) {
		// Trim 2+ spaces to 1 space
		const result = titleCase(stripNamespace(value)).replaceAll(/ {2,}/gv, ' ').trim()
		return replaceCore(result, casePoliceDict) ?? result
	}

	return undefined
}

/**
 * Escape a string for use in a regular expression.
 */
function escapeRegExp(string_: string): string {
	return string_.replaceAll(/[.*+?^$\{\}\(\)\|\[\]\\]/gv, String.raw`\$&`)
}

// Codemeta is casual about capitalization...
export const REPLACEMENTS = new Map<string, string>([
	['javascript', 'JavaScript'],
	['typescript', 'TypeScript'],
])

/**
 * Cache compiled regexes for replacement maps to avoid recompilation on each
 * call.
 */
const compiledReplacementsCache = new WeakMap<Map<string, string>, Array<[RegExp, string]>>()

function getCompiledReplacements(replacements: Map<string, string>): Array<[RegExp, string]> {
	let compiled = compiledReplacementsCache.get(replacements)
	if (!compiled) {
		compiled = Array.from(replacements, ([search, replace]) => [
			new RegExp(escapeRegExp(search), 'giv'),
			replace,
		])
		compiledReplacementsCache.set(replacements, compiled)
	}

	return compiled
}

/**
 * Takes any value and extracts all strings from it. Returns string[] if any
 * strings were found, or undefined otherwise. Optionally performs
 * case-insensitive string replacement with `replacements`.
 */
export function mixedStringsToArray(
	value: unknown,
	replacements?: Map<string, string>,
): string[] | undefined {
	if (value === undefined) {
		return undefined
	}

	const compiled = replacements ? getCompiledReplacements(replacements) : undefined
	const array = ensureArray(value)
	const filtered = array
		.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
		.map((item) => {
			if (!compiled) {
				return item
			}

			let result = item
			for (const [pattern, replace] of compiled) {
				// eslint-disable-next-line unicorn/no-unsafe-string-replacement -- replacement strings come from caller-supplied case-correction maps; `$`-pattern substitution semantics must be preserved
				result = result.replace(pattern, replace)
			}

			return result
		})

	return filtered.length > 0 ? filtered : undefined
}

/**
 * Convert a filename or relative path to a local `file://` URL rooted at
 * `repoPath`.
 */
export function toLocalUrl(
	value: string | undefined,
	repositoryPath: string | undefined,
): string | undefined {
	if (value === undefined || repositoryPath === undefined) {
		return undefined
	}

	const relativePath = path.join(repositoryPath, path.basename(value)).replaceAll('\\', '/')
	return `file://${relativePath.startsWith('/') ? '' : '/'}${relativePath}`
}

// ─── Object Helpers ─────────────────────────────────────────────────

/**
 * Recursively removes `undefined` values and empty objects from an object. Only
 * recurses into plain objects and arrays. Non-plain objects (like Date) are
 * preserved as-is. Array elements that are `undefined` are also removed.
 * Returns `undefined` if the entire input becomes empty after stripping.
 */
export function stripUndefined<T>(value: T): T {
	if (Array.isArray(value)) {
		const filtered = value
			.filter((item) => item !== undefined)
			// eslint-disable-next-line ts/no-unsafe-return
			.map((item) => stripUndefined(item))
			.filter((item) => item !== undefined)

		return (filtered.length > 0 ? filtered : undefined) as T
	}

	if (is.plainObject(value)) {
		const result: Record<string, unknown> = {}
		let hasKeys = false
		for (const [key, theValue] of Object.entries(value)) {
			if (theValue === undefined) {
				continue
			}

			const stripped = stripUndefined(theValue)
			// eslint-disable-next-line ts/no-unnecessary-condition
			if (stripped === undefined) {
				continue
			}

			result[key] = stripped
			hasKeys = true
		}

		return hasKeys ? (result as T) : (undefined as T)
	}

	return value
}

// ─── License Helpers ────────────────────────────────────────────────

/**
 * Strip the SPDX license URL prefix, returning just the license identifier.
 */
export function toBasicLicense(source: string | undefined): string | undefined {
	return source === undefined
		? undefined
		: source.replace('https://spdx.org/licenses/', '').replace('https://spdx.org/licenses/', '')
}

/**
 * Normalize one or more license values to plain SPDX identifiers, stripping URL
 * prefixes.
 */
export function toBasicLicenses(
	...sources: Array<string | string[] | undefined>
): string[] | undefined {
	const result = sources
		.flat()
		.filter((value): value is string => value !== undefined)
		.map((value) => toBasicLicense(value))
		.filter((value) => value !== undefined)

	return result.length === 0 ? undefined : result
}

// ─── CodeMeta Helpers ───────────────────────────────────────────────

type CodeMetaPersonOrOrg = NonNullable<CodeMetaJson['author']>[number]

/**
 * Extract a display name from a `CodeMetaPersonOrOrg`, or else the id of one
 * that's only given as a link.
 */
function toBasicName(basicPersonOrOrg: CodeMetaPersonOrOrg | undefined): string | undefined {
	return basicPersonOrOrg === undefined
		? undefined
		: (basicPersonOrOrg.name ??
				toDelimitedString([basicPersonOrOrg.givenName, basicPersonOrOrg.familyName], ' ') ??
				basicPersonOrOrg.id)
}

/**
 * Extract display names from an array of `CodeMetaPersonOrOrg`.
 */
export function toBasicNames(source: CodeMetaPersonOrOrg[] | undefined): string[] | undefined {
	if (source === undefined) {
		return undefined
	}

	const result = source
		.map((basicPersonOrOrg) => toBasicName(basicPersonOrOrg))
		.filter((value) => value !== undefined)

	return result.length > 0 ? result : undefined
}

// ─── Query Helpers ──────────────────────────────────────────────────

/**
 * Check id a project uses a specific dependency
 */
export function hasDependencyWithId(id: string, codemeta: CodeMetaJson): boolean {
	return [...(codemeta.softwareSuggestions ?? []), ...(codemeta.softwareRequirements ?? [])].some(
		({ identifier, name }) => identifier === id || name === id,
	)
}

/**
 * Simple list of all dependencies
 */
export function dependencyNames(
	codemeta: CodeMetaJson,
	filter: 'all' | 'dev' | 'prod' = 'all',
): string[] | undefined {
	return nonEmpty(
		[
			...new Set(
				[
					...(filter === 'prod' ? [] : (codemeta.softwareSuggestions ?? [])),
					...(filter === 'dev' ? [] : (codemeta.softwareRequirements ?? [])),
				]
					.map((value) => value.name ?? value.identifier)
					.filter((value) => value !== undefined),
			),
		].toSorted(),
	)
}

/**
 * Check if the project uses pnpm as its package manager.
 */
export function usesPnpm(packageJson: NodePackageJsonData): boolean {
	const first = firstOf(packageJson)
	return first
		? (first.data.packageManager?.toLowerCase().startsWith('pnpm') ??
				Object.hasOwn(first.data.engines ?? {}, 'pnpm'))
		: false
}

/**
 * True if project was authored by specific person(s).
 */
export function isAuthoredBy(
	codemetaAuthorName?: CodeMetaPersonOrOrg | CodeMetaPersonOrOrg[],
	expectedAuthorName?: string | string[],
): boolean | undefined {
	if (
		codemetaAuthorName === undefined ||
		expectedAuthorName === undefined ||
		is.emptyArray(codemetaAuthorName) ||
		is.emptyArray(expectedAuthorName)
	) {
		return undefined
	}

	const authors = new Set(
		ensureArray(expectedAuthorName).map((name) => name.toLocaleLowerCase().trim()),
	)

	const basicNamesArray = toBasicNames(ensureArray(codemetaAuthorName))?.map((name) =>
		name.toLocaleLowerCase().trim(),
	)

	return basicNamesArray?.some((name) => authors.has(name))
}

/**
 * True if project is on a specific GitHub account(s).
 */
export function isOnGithubAccountOf(
	codeRepository?: string,
	githubUsername?: string | string[],
): boolean | undefined {
	if (codeRepository === undefined || githubUsername === undefined) {
		return undefined
	}

	const cleanRepository = codeRepository.toLocaleLowerCase().trim()

	return (
		cleanRepository.includes('github.com/') &&
		ensureArray(githubUsername).some((username) =>
			cleanRepository.includes(`/${username.toLocaleLowerCase().trim()}/`),
		)
	)
}

/**
 * Legacy heuristic project status based on authorship and GitHub account.
 */
export function toStatusLegacy(
	codeRepository?: string,
	codemetaAuthorName?: CodeMetaPersonOrOrg | CodeMetaPersonOrOrg[],
	authorName?: string | string[],
	githubUsername?: string | string[],
):
	| /** It's a fork on GitHub */
	  (
			| 'fork'
			/** I am original author, local or on github */
			| 'source'
			/** Someone else's local code */
			| 'unmaintained'
	  )
	| undefined {
	if (codeRepository === undefined || authorName === undefined || githubUsername === undefined) {
		return undefined
	}

	const isAuthoredByAuthorName = isAuthoredBy(codemetaAuthorName, authorName)
	const isOnGithub = isOnGithubAccountOf(codeRepository, githubUsername)

	if (isAuthoredByAuthorName === undefined || isOnGithub === undefined) {
		return undefined
	}

	return !isAuthoredByAuthorName && isOnGithub
		? 'fork'
		: isAuthoredByAuthorName
			? 'source'
			: 'unmaintained'
}

/**
 * Heuristic project status based on authorship and GitHub account.
 */
export function toStatus(
	codeRepository?: string,
	codemetaAuthorName?: CodeMetaPersonOrOrg | CodeMetaPersonOrOrg[],
	codemetaContributorOrMaintainerName?: CodeMetaPersonOrOrg | CodeMetaPersonOrOrg[],
	isGitHubFork?: boolean,
	myAuthorName?: string | string[],
	myGithubUsername?: string | string[],
):
	| 'author' /** I wrote the repo */
	| 'maintainer' /** I contribute or help maintain it */
	| 'observer' /** I look at this repo */
	| 'unknown' /** It's unclear */ {
	const author = isAuthoredBy(codemetaAuthorName, myAuthorName)
	const maintainer = isAuthoredBy(codemetaContributorOrMaintainerName, myAuthorName)
	const githubStatus = isOnGithubAccountOf(codeRepository, myGithubUsername)

	const github =
		githubStatus === undefined
			? 'missing'
			: githubStatus
				? isGitHubFork
					? 'my-fork'
					: 'my-source'
				: isGitHubFork
					? 'their-fork'
					: 'their-source'

	const me = author === true ? 'author' : maintainer === true ? 'maintainer' : 'missing'

	// if (me === 'maintainer') return 'maintainer'
	// if (me === 'author') return isGitHubFork ? 'maintainer' : 'author'

	// // Me === 'missing'
	// if (github === 'my-source') return 'author'
	// if (github === 'missing') return 'unknown'

	// return 'observer'

	if (github === 'missing' && me === 'author') {
		return 'author'
	}

	if (github === 'missing' && me === 'maintainer') {
		return 'maintainer'
	}

	if (github === 'missing' && me === 'missing') {
		return 'unknown'
	} // Assume author?

	if (github === 'my-fork' && me === 'author') {
		return 'maintainer'
	}

	if (github === 'my-fork' && me === 'maintainer') {
		return 'maintainer'
	}

	if (github === 'my-fork' && me === 'missing') {
		return 'observer'
	}

	if (github === 'my-source' && me === 'author') {
		return 'author'
	}

	if (github === 'my-source' && me === 'maintainer') {
		return 'maintainer'
	}

	if (github === 'my-source' && me === 'missing') {
		return 'author'
	}

	if (github === 'their-fork' && me === 'author') {
		return 'maintainer'
	}

	if (github === 'their-fork' && me === 'maintainer') {
		return 'maintainer'
	}

	if (github === 'their-fork' && me === 'missing') {
		return 'observer'
	}

	if (github === 'their-source' && me === 'author') {
		return 'author'
	}

	if (github === 'their-source' && me === 'maintainer') {
		return 'maintainer'
	}

	return github === 'their-source' && me === 'missing' ? 'observer' : 'unknown'
}

/**
 * True if valid url
 */
export function isValidUrl(value: string): boolean {
	return is.urlString(value)
}
