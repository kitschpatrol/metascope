/**
 * Source and parser for `package.json` files.
 *
 * Uses `read-pkg` to parse and normalize package.json content.
 */

// eslint-disable-next-line depend/ban-dependencies
import type { NormalizedPackageJson } from 'read-pkg'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
// eslint-disable-next-line depend/ban-dependencies
import { parsePackage } from 'read-pkg'
import { valid } from 'semver'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type NodePackageJsonData = OneOrMany<SourceRecord<NormalizedPackageJson>> | undefined

/**
 * Parse package.json content and return structured metadata. Versions that
 * aren't valid semver, like "1.0", are kept as written.
 */
export function parse(content: string): NormalizedPackageJson {
	const packageJson = parsePackage(content, { normalize: false })
	const { version }: { version?: unknown } = packageJson
	const isInvalidVersion =
		(typeof version === 'string' || typeof version === 'number') &&
		version !== '' &&
		valid(String(version), { loose: true }) === null
	if (!isInvalidVersion) {
		return parsePackage(content)
	}

	// Normalization throws if the version is invalid, which would lose every other field
	packageJson.version = ''
	const normalized = parsePackage(packageJson)
	normalized.version = String(version)
	return normalized
}

export const nodePackageJsonSource = defineSource<'nodePackageJson'>({
	async discover(context) {
		return getMatches(context.options, ['package.json'])
	},
	key: 'nodePackageJson',
	async parse(input, context) {
		const content = await readFile(resolve(context.options.path, input), 'utf8')
		return {
			data: parse(content),
			source: input,
		}
	},
	phase: 1,
})
