/**
 * Parser for `pyproject.toml` files.
 *
 * Uses `read-pyproject` to parse and normalize pyproject.toml content.
 */

import type { PyprojectData } from 'read-pyproject'
import { parsePyproject } from 'read-pyproject'

/**
 * Parse pyproject.toml content and return structured metadata.
 */
export function parse(content: string): PyprojectData {
	return parsePyproject(content, {
		camelCase: true,
		unknownKeyPolicy: 'strip',
	})
}
