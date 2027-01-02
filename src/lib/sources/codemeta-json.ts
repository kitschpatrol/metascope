// CSpell:words codemetar SWHID

/**
 * CodeMeta JSON metadata source.
 *
 * Reads a codemeta.json file (v1 through v4) and normalizes it into a
 * consistent shape with predictable types. No enrichment, no JSON-LD expansion
 * — just an honest representation of what's in the file.
 *
 * The same data can be written in several ways, so the document is first
 * reduced to one of them:
 *
 * - `@id` and `@type` renamed to `id` and `type`, the aliases CodeMeta defines
 * - `{"@type": "xsd:anyURI", "@value": "..."}` unwrapped to plain values
 * - Fields that nobody filled in left out
 * - At the top level, other `@` keys and prefixes like `schema:` stripped, and
 *   renamed properties remapped
 * - References to people replaced with the people they refer to
 *
 * Zod preprocess schemas then handle the rest:
 *
 * - Nodes in place of strings reduced to their id, URL, value, or name
 * - Lists in place of a single value reduced to their first item
 * - Person/org objects normalized (affiliation-as-object)
 * - Comma-separated strings split to arrays, `{"name":"..."}` objects unwrapped
 * - Dependencies normalized (string → `{name: string}`), and the objects that
 *   codemetar writes in place of a list of them turned into lists
 * - Grants, publications, and other nodes kept whole (string → `{url: string}`
 *   or `{name: string}`)
 */

import is from '@sindresorhus/is'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'
import { toSpdxLicenseUrl } from '../utilities/codemeta-helpers'
import { nonEmptyString, optionalUrl, parseJsonRecord } from '../utilities/schema-primitives'
import {
	ensureArray,
	firstOf,
	isValidUrl,
	nonEmpty,
	splitCommaSeparated,
} from '../utilities/template-helpers'
import { exists } from '../utilities/validation'

// ─── Preprocess primitives ───────────────────────────────────────────

const WHITESPACE_REGEX = /\s/v

/**
 * True if text is a URL or another absolute IRI, like a SWHID. Prose such as
 * "NSF: 12345" also parses as a URL, but only prose has whitespace.
 */
function isIri(text: string): boolean {
	return isValidUrl(text) && !WHITESPACE_REGEX.test(text)
}

/** Discard a blank node id (`_:b0`), which means nothing outside its own file. */
function withoutBlankId(id: unknown): string | undefined {
	return is.string(id) && !id.startsWith('_:') ? id : undefined
}

/**
 * The first text among one or more values of a URL property. A node in place of
 * a URL is reduced to its own URL, or else to its id.
 */
function toUrl(value: unknown): string | undefined {
	return ensureArray(value)
		.map((item) => (is.plainObject(item) ? (toUrl(item.url) ?? withoutBlankId(item.id)) : item))
		.find((item) => is.string(item))
}

/** The text of one or more values, with nodes in place of text reduced to it. */
function toTexts(value: unknown): string[] {
	return ensureArray(value)
		.map((item) => (is.plainObject(item) ? toText(item) : item))
		.filter((item) => is.string(item))
		.map((text) => text.trim())
}

/**
 * Reduce a node in place of text to its id, or else to its URL, its value
 * (PropertyValue), or its name (DefinedTerm).
 */
function toText(node: Record<string, unknown>): string | undefined {
	// The name of a PropertyValue only says what its value is. No CodeMeta context
	// defines `value`, so JSON-LD tools add a prefix.
	const valueOrName = node.value ?? node['schema:value'] ?? node.name
	return withoutBlankId(node.id) ?? toUrl(node.url) ?? toTexts(valueOrName)[0]
}

/** The names among one or more values, which can be text or named nodes. */
function toNames(value: unknown): string[] {
	return toTexts(ensureArray(value).flatMap((item) => (is.plainObject(item) ? item.name : item)))
}

/** The first text among one or more values. */
const codeMetaString = z.preprocess((value) => toTexts(value)[0], nonEmptyString).optional()

/**
 * Same as codeMetaString but semantically a URL field, so a node like a WebSite
 * is reduced to its URL and never to its name.
 */
const codeMetaUrl = z.preprocess((value) => toUrl(value), optionalUrl).optional()

/** The id of a node, unless it only has meaning inside its own file. */
const codeMetaId = z.preprocess((value) => withoutBlankId(value), nonEmptyString).optional()

/**
 * A string array that handles CodeMeta's polymorphic inputs:
 *
 * - Single comma-separated string → split to array (common in v1)
 * - Array of strings → pass through
 * - `{"name":"..."}` objects, alone or in an array → extract name strings (e.g.
 *   programmingLanguage)
 */
const codeMetaStringArray = z
	.preprocess(
		(value) => nonEmpty(is.string(value) ? splitCommaSeparated(value) : toNames(value)),
		z.array(z.string()).optional(),
	)
	.optional()

/** A string array for text that may contain commas, or for links. */
const codeMetaTextArray = z
	.preprocess((value) => nonEmpty(toTexts(value)), z.array(z.string()).optional())
	.optional()

/**
 * A field that usually has one value, like a citation — preserve as string or
 * string[].
 */
const codeMetaStringOrArray = z
	.preprocess(
		(value) => {
			const texts = toTexts(value)
			return Array.isArray(value) ? nonEmpty(texts) : texts[0]
		},
		z.union([z.string(), z.array(z.string())]).optional(),
	)
	.optional()

/**
 * Reduce a license node to the field that names an SPDX license, if one does.
 * Its URL is often only that of the project's own license file.
 */
function toLicense(value: unknown): unknown {
	return is.plainObject(value)
		? (toTexts([value.id, value.identifier, value.url, value.name].flat()).find((text) =>
				toSpdxLicenseUrl(text).startsWith('https://spdx.org/licenses/'),
			) ?? value)
		: value
}

/** Same as codeMetaStringOrArray, but prefers the SPDX license in a node. */
const codeMetaLicense = z
	.preprocess(
		(value) => (Array.isArray(value) ? value.map((item) => toLicense(item)) : toLicense(value)),
		codeMetaStringOrArray,
	)
	.optional()

/**
 * An array that normalizes single values to arrays, and each element through
 * `preprocess`, which returns undefined for elements to leave out.
 */
function codeMetaArray<T extends z.ZodType>(
	schema: T,
	preprocess: (value: unknown) => Record<string, unknown> | undefined,
) {
	return z
		.preprocess(
			(value) =>
				nonEmpty(
					ensureArray(value)
						.map((item) => preprocess(item))
						.filter((item) => item !== undefined),
				),
			z.array(schema).optional(),
		)
		.optional()
}

/** Find which of the given types a node has, ignoring case. */
function findType<T extends string>(
	node: Record<string, unknown>,
	types: readonly T[],
): T | undefined {
	const nodeTypes = new Set(toTexts(node.type).map((type) => type.toLowerCase()))
	return types.find((type) => nodeTypes.has(type.toLowerCase()))
}

// ─── Node sub-schema ─────────────────────────────────────────────────

/**
 * Something other than a person or a dependency, like a grant, a publication, a
 * documentation page, or a contact point. Properties not listed here are kept
 * as written.
 */
const codeMetaNodeSchema = z.looseObject({
	id: codeMetaId,
	name: codeMetaString,
	type: codeMetaStringOrArray,
	url: codeMetaUrl,
})

/**
 * Preprocess a raw node value into a normalized shape. Handles: plain string →
 * {url: string} or {name: string}.
 */
function preprocessNode(value: unknown): Record<string, unknown> | undefined {
	if (is.string(value)) {
		const text = value.trim()
		return isIri(text) ? { url: text } : { name: text }
	}

	// A type is all that's left of a node that nobody filled in
	return is.plainObject(value) && Object.keys(value).some((key) => key !== 'type')
		? value
		: undefined
}

const codeMetaNodeArray = codeMetaArray(codeMetaNodeSchema, preprocessNode)

// ─── Person/Org sub-schema ───────────────────────────────────────────

const personOrOrgTypes = ['Organization', 'Person'] as const

const codeMetaPersonOrOrgSchema = z.object({
	affiliation: codeMetaString,
	contactPoint: codeMetaNodeArray,
	email: codeMetaString,
	familyName: codeMetaString,
	givenName: codeMetaString,
	id: codeMetaId,
	name: codeMetaString,
	type: z.enum(personOrOrgTypes).optional(),
	url: codeMetaUrl,
})

/** True if a node says who it is about, rather than only referring to them. */
function hasIdentity(node: Record<string, unknown>): boolean {
	return toTexts([node.name, node.givenName, node.familyName, node.email].flat()).length > 0
}

/** True unless a node is known to be something else, like a Role. */
function canBePersonOrOrg(node: Record<string, unknown>): boolean {
	return node.type === undefined || findType(node, personOrOrgTypes) !== undefined
}

/**
 * Preprocess a raw person/org value into a normalized shape. Handles: plain
 * string → {name: string} or {id: string}, affiliation-as-object → affiliation
 * string.
 */
function preprocessPersonOrOrg(value: unknown): Record<string, unknown> | undefined {
	if (is.string(value)) {
		const text = value.trim()
		return isIri(text) ? { id: text } : { name: text }
	}

	if (!is.plainObject(value)) {
		return undefined
	}

	const isReference = canBePersonOrOrg(value) && withoutBlankId(value.id) !== undefined
	if (!isReference && !hasIdentity(value)) {
		return undefined
	}

	return {
		...value,
		affiliation: toNames(value.affiliation)[0],
		type: findType(value, personOrOrgTypes),
	}
}

const codeMetaPersonArray = codeMetaArray(codeMetaPersonOrOrgSchema, preprocessPersonOrOrg)

// ─── Dependency sub-schema ───────────────────────────────────────────

/** Node types that CodeMeta uses for software, including web services. */
const dependencyTypes = [
	'SoftwareApplication',
	'SoftwareSourceCode',
	'WebAPI',
	'WebApplication',
] as const

const codeMetaDependencySchema = z.object({
	author: codeMetaPersonArray,
	codeRepository: codeMetaUrl,
	identifier: codeMetaString,
	name: codeMetaString,
	runtimePlatform: codeMetaString,
	type: z.enum(dependencyTypes).optional(),
	url: codeMetaUrl,
	version: codeMetaString,
})

/**
 * Preprocess a raw dependency value into a normalized shape. Handles: plain
 * string → {name: string}, and a node without a name or identifier, which is
 * named after its id.
 */
function preprocessDependency(value: unknown): Record<string, unknown> | undefined {
	if (is.string(value)) {
		return { name: value }
	}

	if (!is.plainObject(value)) {
		return undefined
	}

	const type = findType(value, dependencyTypes)
	if (toTexts([value.name, value.identifier].flat()).length > 0) {
		return { ...value, type }
	}

	const id = withoutBlankId(value.id)
	return id === undefined ? undefined : { ...value, name: id, type }
}

/**
 * List the dependencies in an object like `{"1": {...}, "2": {...},
 * "SystemRequirements": "pandoc"}`, which codemetar writes for R packages. A
 * package can lack either part.
 */
function listNumberedDependencies(value: unknown): unknown {
	return is.plainObject(value) &&
		(Object.hasOwn(value, '1') || Object.hasOwn(value, 'SystemRequirements'))
		? Object.values(value)
		: value
}

const codeMetaDependencyArray = z
	.preprocess(
		(value) => listNumberedDependencies(value),
		codeMetaArray(codeMetaDependencySchema, preprocessDependency),
	)
	.optional()

// ─── Top-level schema ────────────────────────────────────────────────

const codeMetaJsonDataSchema = z.object({
	alternateName: codeMetaTextArray,
	applicationCategory: codeMetaString,
	applicationSubCategory: codeMetaString,
	archivedAt: codeMetaStringOrArray,
	author: codeMetaPersonArray,
	buildInstructions: codeMetaUrl,
	citeAsID: codeMetaStringOrArray,
	citeWith: codeMetaNodeArray,
	codeRepository: codeMetaUrl,
	contactPoint: codeMetaNodeArray,
	continuousIntegration: codeMetaUrl,
	contributor: codeMetaPersonArray,
	copyrightHolder: codeMetaPersonArray,
	copyrightYear: z
		.preprocess((value) => {
			const v = firstOf(value)
			if (typeof v === 'number') {
				return v
			}

			if (typeof v !== 'string') {
				return
			}

			// eslint-disable-next-line unicorn/prefer-number-coercion -- parseInt prefix-parses copyright year ranges like "2019-2021" → 2019; Number() would yield NaN
			const parsed = Number.parseInt(v, 10)
			return Number.isNaN(parsed) ? undefined : parsed
		}, z.number().optional())
		.optional(),
	creditText: codeMetaStringOrArray,
	dateCreated: codeMetaString,
	dateModified: codeMetaString,
	datePublished: codeMetaString,
	description: codeMetaString,
	developmentStatus: codeMetaStringOrArray,
	documentation: codeMetaNodeArray,
	downloadUrl: codeMetaUrl,
	encodingFormat: codeMetaStringOrArray,
	featureList: codeMetaTextArray,
	funder: codeMetaPersonArray,
	funding: codeMetaNodeArray,
	identifier: codeMetaString,
	installUrl: codeMetaUrl,
	isAccessibleForFree: z
		.preprocess(
			(value) => ensureArray(value).find((item) => is.boolean(item)),
			z.boolean().optional(),
		)
		.optional(),
	issueTracker: codeMetaUrl,
	keywords: codeMetaStringArray,
	license: codeMetaLicense,
	maintainer: codeMetaPersonArray,
	name: codeMetaString,
	operatingSystem: codeMetaStringArray,
	programmingLanguage: codeMetaStringArray,
	readme: codeMetaUrl,
	relatedLink: codeMetaStringOrArray,
	relatedSoftware: codeMetaNodeArray,
	releaseNotes: codeMetaString,
	runtimePlatform: codeMetaStringArray,
	softwareHelp: codeMetaUrl,
	softwareRequirements: codeMetaDependencyArray,
	/** Optional and development dependencies. Removed from CodeMeta in v4. */
	softwareSuggestions: codeMetaDependencyArray,
	softwareVersion: codeMetaString,
	url: codeMetaUrl,
	version: codeMetaString,
})

export type CodeMetaJson = z.infer<typeof codeMetaJsonDataSchema>

export type CodeMetaJsonDependency = z.infer<typeof codeMetaDependencySchema>

/** A grant, publication, documentation page, contact point, or other node. */
export type CodeMetaJsonNode = z.infer<typeof codeMetaNodeSchema>

export type CodeMetaJsonPersonOrOrg = z.infer<typeof codeMetaPersonOrOrgSchema>

export type CodeMetaJsonData = OneOrMany<SourceRecord<CodeMetaJson>> | undefined

// ─── Property name mapping ───────────────────────────────────────────

/**
 * Map property names that later versions renamed, or that files use by mistake,
 * to their current names.
 */
const renamedProperties: Record<string, string> = {
	agents: 'author',
	contIntegration: 'continuousIntegration',
	controlledTerms: 'keywords',
	dateReleased: 'datePublished',
	depends: 'softwareRequirements',
	downloadLink: 'downloadUrl',
	fileFormat: 'encodingFormat',
	licenseId: 'license',
	operatingSystems: 'operatingSystem',
	suggests: 'softwareSuggestions',
	title: 'name',
	uploadedBy: 'maintainer',
	// eslint-disable-next-line ts/naming-convention -- How CodeMeta 1.0 spells it
	URL: 'url',
}

/** Properties that refer to people or organizations. */
const personOrOrgProperties = ['author', 'contributor', 'copyrightHolder', 'funder', 'maintainer']

// ─── Parser ──────────────────────────────────────────────────────────

/**
 * Parse a codemeta.json file, normalizing v1 through v4 into a consistent
 * shape.
 */
export function parse(content: string): CodeMetaJson | undefined {
	const raw = parseJsonRecord(content)
	return raw === undefined ? undefined : normalizeCodeMeta(raw)
}

/**
 * Normalize a CodeMeta JSON-LD document into a consistent shape.
 */
export function normalizeCodeMeta(document: Record<string, unknown>): CodeMetaJson {
	return codeMetaJsonDataSchema.parse(
		resolvePersonOrOrgReferences(migrateProperties(simplifyNode(document))),
	)
}

// ─── Helpers ─────────────────────────────────────────────────────────

const SCHEMA_ORG_PREFIX_REGEX = /^(?:schema:|https?:\/\/schema\.org\/)/v
const PROPERTY_PREFIX_REGEX = /^(?:codemeta|schema):/v

/**
 * Rename `@id` and `@type` to `id` and `type` at every level, strip the
 * schema.org prefix from types, and leave out fields that nobody filled in.
 */
function simplifyNode(node: Record<string, unknown>): Record<string, unknown> {
	const result: Record<string, unknown> = {}
	for (const [key, rawValue] of Object.entries(node)) {
		const value = simplifyValue(rawValue)
		if (!exists(value)) {
			continue
		}

		if (key === '@id') {
			result.id = value
		} else if (key === '@type' || key === 'type') {
			result.type = Array.isArray(value)
				? value.map((type) => stripSchemaOrgPrefix(type))
				: stripSchemaOrgPrefix(value)
		} else {
			result[key] = value
		}
	}

	return result
}

function stripSchemaOrgPrefix(type: unknown): unknown {
	return is.string(type) ? type.replace(SCHEMA_ORG_PREFIX_REGEX, '') : type
}

/** Simplify nested nodes, and unwrap `{"@value": "..."}` JSON-LD typed values. */
function simplifyValue(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map((item) => simplifyValue(item)).filter((item) => exists(item))
	}

	return is.plainObject(value) ? (value['@value'] ?? simplifyNode(value)) : value
}

/**
 * Strip `@`-prefixed JSON-LD keys and vocabulary prefixes, and remap renamed
 * properties.
 */
function migrateProperties(raw: Record<string, unknown>): Record<string, unknown> {
	const result: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(raw)) {
		if (key.startsWith('@')) {
			continue
		}

		const name = key.replace(PROPERTY_PREFIX_REGEX, '')
		const mappedKey = renamedProperties[name] ?? name
		// Prefer the current name if a file has both
		if (mappedKey === key || !Object.hasOwn(raw, mappedKey)) {
			result[mappedKey] ??= value
		}
	}

	return result
}

/**
 * Replace references to people and organizations, like `"maintainer":
 * "https://orcid.org/..."` or `{"id": "..."}`, with the node they refer to. A
 * JSON-LD file can describe someone once, and use only their id elsewhere.
 */
function resolvePersonOrOrgReferences(document: Record<string, unknown>): Record<string, unknown> {
	const nodes = nestedNodes(Object.values(document))
	const nodesById = new Map<unknown, Record<string, unknown>>()
	for (const node of nodes) {
		if (node.id !== undefined && hasIdentity(node) && canBePersonOrOrg(node)) {
			// Descriptions of the same node add up, and the first takes precedence
			nodesById.set(node.id, { ...node, ...nodesById.get(node.id) })
		}
	}

	const resolveReference = (value: unknown): unknown => {
		if (!is.plainObject(value)) {
			return nodesById.get(value) ?? value
		}

		// Some files give a reference as the name of a person
		return hasIdentity(value)
			? (nodesById.get(value.name) ?? value)
			: { ...nodesById.get(value.id), ...value }
	}

	const resolvePersonOrOrg = (value: unknown): unknown => {
		const node = resolveReference(value)
		return is.plainObject(node)
			? {
					...node,
					affiliation: ensureArray(node.affiliation).map((item) => resolveReference(item)),
				}
			: node
	}

	const result = { ...document }
	for (const property of personOrOrgProperties) {
		if (Object.hasOwn(document, property)) {
			result[property] = ensureArray(document[property]).map((item) => resolvePersonOrOrg(item))
		}
	}

	return result
}

/** Every node in a value, at any depth. */
function nestedNodes(value: unknown): Array<Record<string, unknown>> {
	const descendants = is.object(value)
		? Object.values(value).flatMap((item) => nestedNodes(item))
		: []
	return is.plainObject(value) ? [value, ...descendants] : descendants
}

// ─── Source ──────────────────────────────────────────────────────────

export const codemetaJsonSource = defineSource<'codemetaJson'>({
	async discover(context) {
		return getMatches(context.options, ['codemeta.json'])
	},
	key: 'codemetaJson',
	async parse(input, context) {
		const content = await readFile(resolve(context.options.path, input), 'utf8')
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
