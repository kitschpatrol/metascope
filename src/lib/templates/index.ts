import type { SourceName, Template } from '../metadata-types'
import type { TemplateDataCodemeta } from './codemeta'
import type { TemplateDataCodemetaJson } from './codemeta-json'
import type { TemplateDataFrontmatter } from './frontmatter'
import type { TemplateDataMetadata } from './metadata'
import type { TemplateDataProject } from './project'
import type { TemplateDataVersionJson } from './version-json'
import { codemeta, codemetaSources } from './codemeta'
import { codemetaJson } from './codemeta-json'
import { frontmatter } from './frontmatter'
import { metadata, metadataSources } from './metadata'
import { project, projectSources } from './project'
import { versionJson, versionJsonSources } from './version-json'

/**
 * Built-in templates, keyed by name.
 */
export const templates = {
	codemeta,
	codemetaJson,
	frontmatter,
	metadata,
	project,
	versionJson,
}

type TemplateRequirements = {
	/**
	 * Read git statistics from the repository that contains the project
	 * directory, instead of only from repositories rooted in it.
	 */
	findEnclosingRepository?: boolean
	/** Sources to run. Undefined runs all of them. */
	sources?: SourceName[]
}

/**
 * Scan settings for templates that differ from the defaults.
 */
const templateRequirements = new Map<Template<unknown>, TemplateRequirements>([
	[codemeta, { sources: codemetaSources }],
	[codemetaJson, { sources: codemetaSources }],
	[metadata, { sources: metadataSources }],
	[project, { sources: projectSources }],
	[versionJson, { findEnclosingRepository: true, sources: versionJsonSources }],
])

/**
 * Get the scan settings a template needs. Empty when it uses the defaults.
 */
export function getTemplateRequirements(
	template: Template<unknown> | undefined,
): TemplateRequirements {
	return (template && templateRequirements.get(template)) ?? {}
}

/**
 * Maps built-in template names to their return types.
 */
export type TemplateMap = {
	codemeta: TemplateDataCodemeta
	codemetaJson: TemplateDataCodemetaJson
	frontmatter: TemplateDataFrontmatter
	metadata: TemplateDataMetadata
	project: TemplateDataProject
	versionJson: TemplateDataVersionJson
}

/**
 * Names of built-in templates.
 */
export type TemplateName = keyof TemplateMap

/**
 * Type guard
 */
export function isKeyOfTemplate(value: unknown): value is keyof typeof templates {
	return typeof value === 'string' && Object.hasOwn(templates, value)
}
