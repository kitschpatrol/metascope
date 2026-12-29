/**
 * Shared WASM loader for web-tree-sitter. Provides singleton initialization and
 * cached language loading.
 */

import { Language, Parser } from 'web-tree-sitter'
import { resolveGrammar } from './grammar-directory'

let initialization: Promise<void> | undefined

/** Initialize web-tree-sitter (idempotent) and return a new Parser instance. */
export async function initParser(): Promise<Parser> {
	// Cache the pending initialization too: sources can start parsing concurrently.
	// eslint-disable-next-line unicorn/prefer-await -- Share rejection handling across concurrent callers.
	initialization ??= Parser.init().catch((error: unknown) => {
		initialization = undefined
		throw error
	})
	await initialization

	return new Parser()
}

let pythonLanguage: Promise<Language> | undefined
/** Get the Python language (cached after first load). */
export async function getPythonLanguage(): Promise<Language> {
	// eslint-disable-next-line unicorn/prefer-await -- Share rejection handling across concurrent callers.
	pythonLanguage ??= Language.load(resolveGrammar('tree-sitter-python.wasm')).catch(
		(error: unknown) => {
			pythonLanguage = undefined
			throw error
		},
	)
	return pythonLanguage
}

let rubyLanguage: Promise<Language> | undefined
/** Get the Ruby language (cached after first load). */
export async function getRubyLanguage(): Promise<Language> {
	// eslint-disable-next-line unicorn/prefer-await -- Share rejection handling across concurrent callers.
	rubyLanguage ??= Language.load(resolveGrammar('tree-sitter-ruby.wasm')).catch(
		(error: unknown) => {
			rubyLanguage = undefined
			throw error
		},
	)
	return rubyLanguage
}
