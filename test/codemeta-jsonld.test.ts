import type { Options } from 'jsonld'
import jsonld from 'jsonld'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { MetadataContext } from '../src/lib/metadata-types'
import { customLoader } from '../scripts/jsonld-loader'
import { getMetadata, sourceNames } from '../src/lib/metadata'
import { parse as parseCodemetaJson } from '../src/lib/sources/codemeta-json'
import { codemeta } from '../src/lib/templates/codemeta'

// Fixture repository names: cspell:ignore ndav nlppln ornl

const emptyContext = Object.fromEntries(
	sourceNames.map((name) => [name, undefined]),
) as MetadataContext

/** Fixtures whose authors have an id that isn't a URL, which is an error. */
const invalidFixtures = new Set(['nlppln-nlppln', 'ornl-ndav-django-remote-submission'])

const fixtureDirectories = [
	'test/fixtures/codemeta-json',
	'test/fixtures/codemeta-json-failing',
].flatMap((directory) =>
	readdirSync(directory, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && !invalidFixtures.has(entry.name))
		.map((entry) => `${directory}/${entry.name}`),
)

/** The template's output for a project that has nothing but a codemeta.json. */
function generateFromFixture(directory: string) {
	const data = parseCodemetaJson(readFileSync(`${directory}/codemeta.json`, 'utf8'))!
	return codemeta({ ...emptyContext, codemetaJson: { data, source: 'codemeta.json' } }, {})
}

/**
 * Expand a document in safe mode, which rejects everything that a JSON-LD
 * processor would otherwise drop without a warning, like unknown terms.
 */
async function expandSafely(document: Record<string, unknown>) {
	const options: Options.Expand & { safe: boolean } = { documentLoader: customLoader, safe: true }
	return jsonld.expand(document, options)
}

describe('codemeta template output as JSON-LD', { timeout: 30_000 }, () => {
	it('should only use terms and types that CodeMeta 4.0 defines, for every fixture', async () => {
		expect(fixtureDirectories.length).toBeGreaterThan(90)

		for (const directory of fixtureDirectories) {
			await expect(
				expandSafely(generateFromFixture(directory)),
				`fixture "${directory}"`,
			).resolves.toHaveLength(1)
		}
	})

	it('should only use terms and types that CodeMeta 4.0 defines, with every other source', async () => {
		const output = await getMetadata({
			offline: true,
			path: 'test/fixtures/all-sources',
			template: 'codemeta',
			workspaces: false,
		})

		await expect(expandSafely(output)).resolves.toHaveLength(1)
	})

	it.each([
		{ softwareSuggestions: { '@type': 'SoftwareApplication', name: 'vitest' } },
		{ funding: { '@type': 'Grant', name: 'Open Tide Data' } },
	])('should find a term or type that 4.0 leaves out: %j', async (content) => {
		await expect(
			expandSafely({ '@context': 'https://w3id.org/codemeta/4.0', ...content }),
		).rejects.toThrow('Safe mode validation error')
	})

	it('should be read the same after a JSON-LD processor rewrites it', async () => {
		const output = generateFromFixture('test/fixtures/codemeta-json/v4-all-fields')
		const rewritten = await jsonld.compact(
			await expandSafely(output),
			{ '@context': 'https://w3id.org/codemeta/4.0' },
			{ documentLoader: customLoader },
		)

		// Processors prefer id and type, and write a list of one as the item itself
		expect(rewritten).not.toHaveProperty('@type')
		expect(rewritten.contactPoint).not.toBeInstanceOf(Array)
		expect(parseCodemetaJson(JSON.stringify(rewritten))).toEqual(
			parseCodemetaJson(JSON.stringify(output)),
		)
	})
})
