/**
 * Parser for `package.json` files.
 *
 * Uses `read-pkg` to parse and normalize package.json content.
 */

// eslint-disable-next-line depend/ban-dependencies
import type { NormalizedPackageJson } from 'read-pkg'
// eslint-disable-next-line depend/ban-dependencies
import { parsePackage } from 'read-pkg'
import { valid } from 'semver'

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
