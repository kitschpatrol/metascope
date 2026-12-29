import type { SourceName } from '../metadata-types'
import { defineTemplate } from '../metadata-types'
import { firstOf } from '../utilities/template-helpers'
import { codemetaSources } from './codemeta'
import { codemetaJson as codemetaJsonTemplate } from './codemeta-json'

export type TemplateDataMetadata = ReturnType<typeof metadata>

/**
 * Codemeta sources that never supply a description, URL, or keywords.
 */
const unusedSources = new Set<SourceName>([
	'codeStats',
	'fileStats',
	'gitStats',
	'licenseFile',
	'metascope',
	'nodeNpmRegistry',
	'pythonPypiRegistry',
	'readmeFile',
])

/**
 * Sources that can affect this template's output.
 */
export const metadataSources: SourceName[] = codemetaSources.filter(
	(name) => !unusedSources.has(name),
)

/**
 * Strip `git+` prefix and `.git` suffix from a URL.
 */
function normalizeGitUrl(url: string | undefined): string | undefined {
	if (url === undefined) {
		return undefined
	}

	let normalized = url
	if (normalized.startsWith('git+')) {
		normalized = normalized.slice(4)
	}

	if (normalized.endsWith('.git')) {
		normalized = normalized.slice(0, -4)
	}

	return normalized
}

/**
 * A minimal metadata template for populating a GitHub repository's description,
 * homepage, and topics via metadata.json / metadata.yaml.
 *
 * Builds on the codemeta template for baseline values, then lets any
 * metadata.json source fields override the result.
 */
export const metadata = defineTemplate((context, templateData) => {
	const codemeta = codemetaJsonTemplate(context, templateData)

	const metadataFile = firstOf(context.metadataFile)?.data

	const homepage = metadataFile?.homepage ?? codemeta.url ?? codemeta.codeRepository

	return {
		description: metadataFile?.description ?? codemeta.description,
		homepage: normalizeGitUrl(homepage),
		topics: metadataFile?.keywords ?? codemeta.keywords,
	}
})
