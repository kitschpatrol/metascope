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

/**
 * Sources to run for templates that don't need all of them.
 */
const templateSources = new Map<Template<unknown>, SourceName[]>([
	[codemeta, codemetaSources],
	[codemetaJson, codemetaSources],
	[metadata, metadataSources],
	[project, projectSources],
	[versionJson, versionJsonSources],
])

/**
 * Get the sources a template needs. Undefined when it needs all of them.
 */
export function getTemplateSources(
	template: Template<unknown> | undefined,
): SourceName[] | undefined {
	return template && templateSources.get(template)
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
