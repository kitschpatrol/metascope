/**
 * Locates the tree-sitter WASM grammars. Kept apart from the loader because
 * `setGrammarDirectory` is public, and the declaration file of its module would
 * otherwise import web-tree-sitter, whose types only compile with
 * `skipLibCheck`.
 */

import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

let grammarDirectoryOverride: string | undefined

/**
 * Override the directory where tree-sitter WASM grammars are loaded from. Can
 * be useful in commonjs projects.
 */
export function setGrammarDirectory(directory: string): void {
	grammarDirectoryOverride = directory
}

/**
 * Find the grammar directory from a module's directory path. Exported for
 * testing — not part of the public API.
 */
export function findGrammarDirectory(moduleDirectory: string): string {
	// Walk up to find the dist/ directory, then resolve grammars/ within it.
	// Works from both dist/lib/utilities/ (unbundled library) and dist/bin/ (bundled CLI).
	// Falls back to ../../grammars/ for source/test context (src/lib/utilities/).
	const distributionSegment = `${sep}dist${sep}`
	const distributionDirectory = moduleDirectory.includes(distributionSegment)
		? moduleDirectory.slice(
				0,
				moduleDirectory.indexOf(distributionSegment) + distributionSegment.length - 1,
			)
		: resolve(moduleDirectory, '..', '..')
	return resolve(distributionDirectory, 'grammars')
}

/** Resolve a grammar WASM file path relative to the dist/ directory. */
export function resolveGrammar(filename: string): string {
	if (grammarDirectoryOverride !== undefined && grammarDirectoryOverride !== '') {
		return resolve(grammarDirectoryOverride, filename)
	}

	const thisDirectory = dirname(fileURLToPath(import.meta.url))
	return resolve(findGrammarDirectory(thisDirectory), filename)
}
