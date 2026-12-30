import { relative } from 'node:path'
import { DEFAULT_GET_METADATA_OPTIONS } from '../metadata-types'

const URL_PROTOCOL_REGEX = /^[a-z]+:\/\//iv

// ─── Path Formatting ────────────────────────────────────────────────

/**
 * Format an absolute path as either absolute or relative, based on the
 * `absolute` option. When relative, paths identical to `basePath` are returned
 * as `'.'`. Correctly handles Windows paths (normalizes to POSIX) and ignores
 * URLs.
 */
export function formatPath(
	absolutePath: string,
	basePath: string,
	absolute = DEFAULT_GET_METADATA_OPTIONS.absolute,
): string {
	// Don't format URLs (roughly detected by protocol prefix)
	if (URL_PROTOCOL_REGEX.test(absolutePath)) {
		return absolutePath
	}

	if (absolute) {
		return absolutePath.replaceAll('\\', '/')
	}

	const relativePath = relative(basePath, absolutePath).replaceAll('\\', '/')
	return relativePath === '' ? '.' : relativePath
}
