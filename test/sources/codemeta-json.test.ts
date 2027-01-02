import { readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetMatchCache } from '../../src/lib/file-matching'
import { codemetaJsonSource, parse as parseCodemetaJson } from '../../src/lib/sources/codemeta-json'

// Fixture contents: cspell:ignore Carberry

const fixturesDirectory = resolve('test/fixtures/codemeta-json')

describe('codemeta-json source', () => {
	beforeEach(() => {
		resetMatchCache()
	})

	it('should be available in a directory with a codemeta.json file', async () => {
		expect(
			await codemetaJsonSource.discover({
				options: { path: resolve(fixturesDirectory, 'caltechlibrary-iga') },
			}),
		).not.toHaveLength(0)
	})

	it('should not be available in a directory without codemeta.json', async () => {
		expect(
			await codemetaJsonSource.discover({ options: { path: resolve('test/fixtures/_empty') } }),
		).toHaveLength(0)
	})

	it('should extract parsed metadata from a fixture', async () => {
		const result = await codemetaJsonSource.parse('codemeta.json', {
			options: { path: resolve(fixturesDirectory, 'caltechlibrary-iga') },
		})

		expect(result).toBeDefined()
		expect(result!.data.name).toBe('InvenioRDM GitHub Archiver (IGA)')
		expect(result!.data.version).toBe('1.3.5')
		expect(result!.data.author).toBeDefined()
		expect(result!.data.author).toHaveLength(2)
	})
})

/** Parse an object as if it were the content of a codemeta.json file. */
function parseObject(content: Record<string, unknown>) {
	return parseCodemetaJson(JSON.stringify(content))
}

function parseFixture(name: string) {
	return parseCodemetaJson(readFileSync(resolve(fixturesDirectory, name, 'codemeta.json'), 'utf8'))
}

describe('parse', () => {
	it('should keep dependency node types and links', () => {
		const result = parseCodemetaJson(
			JSON.stringify({
				softwareRequirements: [
					{
						'@type': 'SoftwareSourceCode',
						codeRepository: 'https://github.com/cinder/Cinder.git',
						name: 'Cinder',
						runtimePlatform: 'C++',
					},
					{ '@type': 'SoftwareApplication', name: 'Vendor SDK', url: 'https://example.com/sdk' },
					{ '@type': 'Thing', name: 'Untyped' },
				],
			}),
		)

		expect(result!.softwareRequirements).toEqual([
			{
				codeRepository: 'https://github.com/cinder/Cinder.git',
				name: 'Cinder',
				runtimePlatform: 'C++',
				type: 'SoftwareSourceCode',
			},
			{ name: 'Vendor SDK', type: 'SoftwareApplication', url: 'https://example.com/sdk' },
			{ name: 'Untyped' },
		])
	})

	it('should keep dependency authors', () => {
		const result = parseCodemetaJson(
			JSON.stringify({
				softwareRequirements: [
					{
						author: { '@id': 'https://orcid.org/0000', '@type': 'Person', name: 'Ada' },
						name: 'nn',
					},
					{ author: ['Grace', { '@type': 'Organization', name: 'Acme' }], name: 'Vendor SDK' },
					{ author: [{ url: 'https://example.com' }], name: 'Anonymous' },
				],
			}),
		)

		expect(result!.softwareRequirements).toEqual([
			{ author: [{ id: 'https://orcid.org/0000', name: 'Ada', type: 'Person' }], name: 'nn' },
			{
				author: [{ name: 'Grace' }, { name: 'Acme', type: 'Organization' }],
				name: 'Vendor SDK',
			},
			{ name: 'Anonymous' },
		])
	})

	it('should parse basic fields', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, 'caltechlibrary-iga/codemeta.json'),
			'utf8',
		)
		const result = parseCodemetaJson(content)

		expect(result).toBeDefined()
		expect(result!.name).toBe('InvenioRDM GitHub Archiver (IGA)')
		expect(result!.version).toBe('1.3.5')
		expect(result!.description).toContain('InvenioRDM GitHub Archiver')
	})

	it('should parse authors with structured fields', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, 'caltechlibrary-iga/codemeta.json'),
			'utf8',
		)
		const result = parseCodemetaJson(content)

		expect(result!.author).toBeDefined()
		expect(result!.author!.length).toBe(2)
		expect(result!.author![0]!.givenName).toBe('Michael')
		expect(result!.author![0]!.familyName).toBe('Hucka')
		expect(result!.author![0]!.type).toBe('Person')
		expect(result!.author![0]!.affiliation).toBe('California Institute of Technology Library')
	})

	it('should parse keywords', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, 'caltechlibrary-iga/codemeta.json'),
			'utf8',
		)
		const result = parseCodemetaJson(content)

		expect(result!.keywords).toContain('software')
		expect(result!.keywords).toContain('archiving')
	})

	it('should parse URLs', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, 'caltechlibrary-iga/codemeta.json'),
			'utf8',
		)
		const result = parseCodemetaJson(content)

		expect(result!.codeRepository).toBe('https://github.com/caltechlibrary/iga')
		expect(result!.url).toBe('https://caltechlibrary.github.io/iga')
		expect(result!.issueTracker).toBe('https://github.com/caltechlibrary/iga/issues')
	})

	it('should parse license', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, 'caltechlibrary-iga/codemeta.json'),
			'utf8',
		)
		const result = parseCodemetaJson(content)

		expect(result!.license).toBe('https://github.com/caltechlibrary/iga/blob/main/LICENSE')
	})

	it('should parse maintainers and copyrightHolder', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, 'caltechlibrary-iga/codemeta.json'),
			'utf8',
		)
		const result = parseCodemetaJson(content)

		expect(result!.maintainer).toBeDefined()
		expect(result!.maintainer!.length).toBe(1)
		expect(result!.maintainer![0]!.familyName).toBe('Morrell')

		expect(result!.copyrightHolder).toBeDefined()
		expect(result!.copyrightHolder!.length).toBe(1)
		expect(result!.copyrightHolder![0]!.type).toBe('Organization')
	})

	it('should parse programming languages', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, 'amey-thakur-cloud-services-website/codemeta.json'),
			'utf8',
		)
		const result = parseCodemetaJson(content)

		expect(result!.programmingLanguage).toEqual(['HTML', 'CSS', 'JavaScript'])
	})

	it('should parse a v1 file', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'v1-example/codemeta.json'), 'utf8')
		const result = parseCodemetaJson(content)

		expect(result).toBeDefined()
		expect(result!.name).toBe('DeepSeaTreasure')
		expect(result!.author).toBeDefined()
		expect(result!.author!.length).toBe(2)
		expect(result!.author![0]!.name).toBe('Thomas Cassimon')
	})

	it('should read v1 property names', () => {
		expect(
			parseObject({
				agents: 'Ada',
				controlledTerms: ['tides', 'waves'],
				depends: 'numpy',
				downloadLink: 'https://example.com/tides.tar.gz',
				licenseId: 'MIT',
				operatingSystems: ['Linux', 'macOS'],
				suggests: 'pytest',
				title: 'Tides',
				uploadedBy: 'Grace',
				// eslint-disable-next-line ts/naming-convention -- How CodeMeta 1.0 spells it
				URL: 'https://example.com',
			}),
		).toEqual({
			author: [{ name: 'Ada' }],
			downloadUrl: 'https://example.com/tides.tar.gz',
			keywords: ['tides', 'waves'],
			license: 'MIT',
			maintainer: [{ name: 'Grace' }],
			name: 'Tides',
			operatingSystem: ['Linux', 'macOS'],
			softwareRequirements: [{ name: 'numpy' }],
			softwareSuggestions: [{ name: 'pytest' }],
			url: 'https://example.com',
		})
	})

	it('should read dateReleased as the publication date', () => {
		expect(parseObject({ dateReleased: '2020-01-02' })).toEqual({ datePublished: '2020-01-02' })
	})

	it('should handle v1 dependencies', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'v1-all-fields/codemeta.json'), 'utf8')
		const result = parseCodemetaJson(content)

		// V1 "depends" → "softwareRequirements"
		expect(result!.softwareRequirements).toBeDefined()
		expect(result!.softwareRequirements!.length).toBeGreaterThan(0)
		expect(result!.softwareRequirements![0]!.name).toBe('export_fig')
	})

	it('should read the numbered dependencies of an R package', () => {
		expect(
			parseObject({
				softwareRequirements: {
					1: { '@type': 'SoftwareApplication', identifier: 'R', name: 'R', version: '>= 4.1.0' },
					2: { '@type': 'SoftwareApplication', identifier: 'curl', name: 'curl' },
					// eslint-disable-next-line ts/naming-convention -- The name of the field in R
					SystemRequirements: '\n  pandoc (>= 1.14)',
				},
			}),
		).toEqual({
			softwareRequirements: [
				{ identifier: 'R', name: 'R', type: 'SoftwareApplication', version: '>= 4.1.0' },
				{ identifier: 'curl', name: 'curl', type: 'SoftwareApplication' },
				{ name: 'pandoc (>= 1.14)' },
			],
		})
	})

	it.each([
		['{"1": {"name": "R"}, "SystemRequirements": null}', [{ name: 'R' }]],
		['{"SystemRequirements": "pandoc"}', [{ name: 'pandoc' }]],
		['{"SystemRequirements": null}', undefined],
		['{"identifier": "curl"}', [{ identifier: 'curl' }]],
	])('should read an object in place of a list of dependencies: %s', (requirements, expected) => {
		const result = parseCodemetaJson(`{"softwareRequirements": ${requirements}}`)
		expect(result!.softwareRequirements).toEqual(expected)
	})

	it('should strip JSON-LD boilerplate', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'with-id/codemeta.json'), 'utf8')
		const result = parseCodemetaJson(content)

		// @context, @type, @id should not appear as keys
		expect(result).not.toHaveProperty('@context')
		expect(result).not.toHaveProperty('@type')
		expect(result).not.toHaveProperty('@id')
	})

	it('should read a lone node in place of a list of names', () => {
		expect(
			parseObject({ programmingLanguage: { '@type': 'ComputerLanguage', name: 'R' } }),
		).toEqual({ programmingLanguage: ['R'] })
	})

	it('should read the value of a typed literal', () => {
		// These links are {"@type": "xsd:anyURI", "@value": "..."} objects in the file
		expect(parseFixture('v3-all-fields')).toMatchObject({
			buildInstructions: 'https://github.com/codemeta/codemeta/buildInstructions',
			continuousIntegration: 'https://github.com/codemeta/codemeta/minitest',
			readme: 'https://github.com/codemeta/codemeta/README.md',
		})
		expect(parseObject({ keywords: [{ '@value': 'tides' }] })).toEqual({ keywords: ['tides'] })
	})

	it('should ignore empty values', () => {
		const blankNode = { '@id': '', '@type': 'Thing', name: ' ' }
		expect(
			parseObject({
				author: ['', blankNode, { name: 'Ada' }],
				featureList: ['', blankNode],
				funding: ['', blankNode, {}, { '@type': 'Grant', funder: {}, identifier: [] }],
				license: ['', blankNode],
				maintainer: '',
				relatedLink: '',
				softwareRequirements: ['', blankNode],
			}),
		).toEqual({ author: [{ name: 'Ada' }] })
	})

	it('should not take false or zero for an empty value', () => {
		const grant = { amount: 0, open: { '@value': false }, rounds: [0, 1] }
		expect(parseObject({ funding: grant, isAccessibleForFree: false })).toEqual({
			funding: [{ ...grant, open: false }],
			isAccessibleForFree: false,
		})
	})

	it('should not discard a file because of an empty value', () => {
		expect(parseCodemetaJson('{"isAccessibleForFree": null, "name": "Tides"}')).toEqual({
			name: 'Tides',
		})
	})

	it.each(['"yes"', '1', '{"name": "yes"}', '["yes"]'])(
		'should not discard a file because a value has the wrong type: %s',
		(value) => {
			expect(parseCodemetaJson(`{"isAccessibleForFree": ${value}, "name": "Tides"}`)).toEqual({
				name: 'Tides',
			})
		},
	)

	it.each(['{"name": "New", "title": "Old"}', '{"title": "Old", "name": "New"}'])(
		'should prefer a current property name over the one it replaced: %s',
		(content) => {
			expect(parseCodemetaJson(content)).toEqual({ name: 'New' })
		},
	)

	it.each(['{"name": "", "title": "Old"}', '{"title": "Old", "name": null}'])(
		'should read an old property name if the current one is empty: %s',
		(content) => {
			expect(parseCodemetaJson(content)).toEqual({ name: 'Old' })
		},
	)

	it('should read the first value of a list in a property that has one value', () => {
		expect(
			parseObject({
				contIntegration: ['https://example.org/ci', 'https://example.org/coverage'],
				contributor: {
					affiliation: { '@type': 'Organization', name: ['Tide Institute', 'TI'] },
					familyName: ['Harbour', 'Harbour Lee'],
					givenName: 'Ada',
				},
				copyrightYear: [2019, 2024],
				description: ['', 'Predicts tides.', 'Plots them, too.'],
				funder: { '@type': 'Organization', name: ['Harbour Foundation', 'HF'] },
				funding: {
					'@type': 'Grant',
					name: ['Open Tide Data', 'Tide data for everyone'],
					url: ['https://example.org/grant', 'https://example.org/grant/report'],
				},
				isAccessibleForFree: [true],
				softwareHelp: [{ name: 'Manual' }, { name: 'Forum', url: 'https://forum.example.org' }],
				softwareRequirements: { name: ['NumPy', 'Numerical Python'], version: ['2.0', '2.1'] },
			}),
		).toEqual({
			continuousIntegration: 'https://example.org/ci',
			contributor: [{ affiliation: 'Tide Institute', familyName: 'Harbour', givenName: 'Ada' }],
			copyrightYear: 2019,
			description: 'Predicts tides.',
			funder: [{ name: 'Harbour Foundation', type: 'Organization' }],
			funding: [{ name: 'Open Tide Data', type: 'Grant', url: 'https://example.org/grant' }],
			isAccessibleForFree: true,
			softwareHelp: 'https://forum.example.org',
			softwareRequirements: [{ name: 'NumPy', version: '2.0' }],
		})
	})

	it('should return undefined for invalid JSON', () => {
		expect(parseCodemetaJson('not json')).toBeUndefined()
	})

	// TODO: Revisit these fixtures — they were known to fail with the old parser
	// Our basic parser handles them, but they may expose edge cases in
	// normalization or downstream consumption.
	it('should parse known-failing fixtures without returning undefined', async () => {
		const failingDirectory = resolve('test/fixtures/codemeta-json-failing')
		const entries = await readdir(failingDirectory, { withFileTypes: true })
		const directories = entries.filter((entry) => entry.isDirectory())

		expect(directories.length).toBe(51)

		for (const directory of directories) {
			const directoryPath = resolve(failingDirectory, directory.name)
			const content = readFileSync(resolve(directoryPath, 'codemeta.json'), 'utf8')
			const result = parseCodemetaJson(content)
			expect(result, `failing fixture "${directory.name}" should still parse`).toBeDefined()
		}
	})

	it('should parse all fixtures without returning undefined', async () => {
		const entries = await readdir(fixturesDirectory, { withFileTypes: true })
		const directories = entries.filter((entry) => entry.isDirectory())

		expect(directories.length).toBeGreaterThan(0)

		let parsedCount = 0
		for (const directory of directories) {
			const directoryPath = resolve(fixturesDirectory, directory.name)
			const files = await readdir(directoryPath)
			if (!files.includes('codemeta.json')) {
				continue
			}

			const content = readFileSync(resolve(directoryPath, 'codemeta.json'), 'utf8')
			const result = parseCodemetaJson(content)
			expect(result, `fixture "${directory.name}" should parse`).toBeDefined()
			parsedCount++
		}

		expect(parsedCount).toBe(43)
	})
})

describe('parse CodeMeta 4.0', () => {
	it('should read every term that 4.0 added', () => {
		expect(parseFixture('v4-all-fields')).toMatchObject({
			alternateName: ['TideTables', 'Tide Tables, the Toolkit'],
			archivedAt: [
				'https://archive.softwareheritage.org/swh:1:dir:d198bc9d7a6bcf6db04f476d29314f157507d505',
				'https://doi.org/10.5555/tide-tables.4',
			],
			citeAsID: 'https://doi.org/10.5555/tide-tables.4',
			citeWith: [
				{ url: 'https://doi.org/10.5555/tides.2019' },
				{
					author: [{ id: 'https://orcid.org/0000-0002-1825-0097' }],
					id: 'https://doi.org/10.5555/tides.2024',
					name: 'Predicting tides, quickly',
					type: 'ScholarlyArticle',
				},
			],
			contactPoint: [{ contactType: 'support', email: 'help@example.org', type: 'ContactPoint' }],
			creditText:
				'Carberry, J. (2026). Tide Tables (4.0.0) [Computer software]. Institute of Tidal Research.',
			documentation: [
				{ url: 'https://docs.example.org/tide-tables' },
				{
					documentation: 'https://api.example.org/tides/reference',
					name: 'Tide prediction service',
					type: 'WebAPI',
					url: 'https://api.example.org/tides',
				},
			],
			encodingFormat: 'application/gzip',
			featureList: ['Fast, reliable predictions', 'Works offline'],
			relatedSoftware: [
				{ url: 'https://example.org/software/tide-plots' },
				{
					id: 'https://example.org/software/moon-phases',
					name: 'Moon Phases',
					type: 'SoftwareSourceCode',
				},
				{ name: 'Tide Map', type: 'WebApplication', url: 'https://map.example.org' },
			],
		})
	})

	it('should read the properties that 4.0 shares with earlier versions', () => {
		expect(parseFixture('v4-all-fields')).toMatchObject({
			applicationCategory: 'Oceanography',
			applicationSubCategory: 'Tide prediction',
			buildInstructions: 'https://example.org/tide-tables/build',
			codeRepository: 'https://example.org/git/tide-tables',
			continuousIntegration: 'https://example.org/tide-tables/ci',
			copyrightYear: 2019,
			dateCreated: '2019-02-11',
			dateModified: '2026-10-05',
			datePublished: '2026-10-06',
			description: 'Predicts tides from harmonic constituents.',
			developmentStatus: [
				'https://www.repostatus.org/#active',
				'https://w3id.org/research-technology-readiness-levels#Level9Proven',
			],
			downloadUrl: 'https://example.org/tide-tables/releases/4.0.0.tar.gz',
			identifier: '10.5555/tide-tables.4',
			installUrl: 'https://example.org/tide-tables/install',
			isAccessibleForFree: true,
			issueTracker: 'https://example.org/tide-tables/issues',
			keywords: ['tides', 'harmonic analysis'],
			license: ['https://spdx.org/licenses/Apache-2.0', 'https://spdx.org/licenses/CC-BY-4.0'],
			name: 'Tide Tables',
			operatingSystem: ['Linux', 'macOS'],
			programmingLanguage: ['Python'],
			readme: 'https://example.org/tide-tables/readme',
			relatedLink: ['https://example.org/tides', 'https://example.org/harmonics'],
			releaseNotes: 'Adds the CodeMeta 4.0 terms.',
			runtimePlatform: ['CPython 3.14', 'PyPy'],
			softwareHelp: 'https://forum.example.org/tide-tables',
			softwareRequirements: [
				{ identifier: 'numpy', name: 'NumPy', type: 'SoftwareApplication', version: '>=2.0' },
				{
					name: 'Ephemeris service',
					type: 'WebAPI',
					url: 'https://api.example.org/ephemeris',
				},
			],
			softwareVersion: '4.0.0',
			url: 'https://example.org/tide-tables',
			version: '4.0.0',
		})
	})

	it('should read the people and organizations that a file only describes once', () => {
		const institute = {
			id: 'https://example.org/institute',
			name: 'Institute of Tidal Research',
			type: 'Organization',
		}
		const josiah = {
			affiliation: 'Institute of Tidal Research',
			contactPoint: [
				{
					contactType: 'maintenance',
					type: 'ContactPoint',
					url: 'https://example.org/people/josiah/contact',
				},
			],
			email: 'josiah@example.org',
			familyName: 'Carberry',
			givenName: 'Josiah',
			id: 'https://orcid.org/0000-0002-1825-0097',
			type: 'Person',
		}
		const result = parseFixture('v4-all-fields')!

		// The second author entry is a Role, which isn't a person
		expect(result.author).toEqual([josiah])
		expect(result.contributor).toEqual([
			{ familyName: 'Harbour', givenName: 'Ada', type: 'Person' },
			institute,
		])
		expect(result.copyrightHolder).toEqual([institute])
		expect(result.maintainer).toEqual([josiah])
	})

	it('should read the codemeta.json of CodeMeta itself', () => {
		const result = parseFixture('codemeta-codemeta')!

		expect(result.author).toHaveLength(2)
		expect(result.contributor).toHaveLength(28)
		expect(result.maintainer).toHaveLength(8)
		expect(result.funding).toHaveLength(4)
		expect(result.funding![0]).toEqual({
			funder: {
				id: 'https://doi.org/10.13039/100000001',
				name: 'National Science Foundation',
				type: 'Organization',
			},
			identifier: '1549758',
			name: 'Codemeta: A Rosetta Stone for Metadata in Scientific Software',
			type: 'Grant',
		})
	})

	it('should read id and type like @id and @type, even if a file uses both', () => {
		const result = parseObject({
			author: { '@id': 'https://example.org/ada', name: 'Ada', type: 'Person' },
			contributor: { '@type': 'Person', id: 'https://example.org/grace', name: 'Grace' },
			softwareRequirements: { name: 'Ephemeris service', type: 'WebAPI' },
			type: 'SoftwareSourceCode',
		})

		expect(result).toEqual({
			author: [{ id: 'https://example.org/ada', name: 'Ada', type: 'Person' }],
			contributor: [{ id: 'https://example.org/grace', name: 'Grace', type: 'Person' }],
			softwareRequirements: [{ name: 'Ephemeris service', type: 'WebAPI' }],
		})
	})

	it('should read a reference like the link it stands for', () => {
		expect(
			parseObject({
				author: { name: 'Ada', url: { id: 'https://example.org/ada' } },
				codeRepository: { id: 'https://example.org/git' },
				continuousIntegration: { '@id': 'https://example.org/ci' },
				developmentStatus: { id: 'https://www.repostatus.org/#wip' },
				softwareRequirements: {
					codeRepository: { id: 'https://example.org/numpy/git' },
					identifier: { id: 'numpy' },
					name: 'NumPy',
					url: { id: 'https://example.org/numpy' },
				},
			}),
		).toEqual({
			author: [{ name: 'Ada', url: 'https://example.org/ada' }],
			codeRepository: 'https://example.org/git',
			continuousIntegration: 'https://example.org/ci',
			developmentStatus: 'https://www.repostatus.org/#wip',
			softwareRequirements: [
				{
					codeRepository: 'https://example.org/numpy/git',
					identifier: 'numpy',
					name: 'NumPy',
					url: 'https://example.org/numpy',
				},
			],
		})
	})

	it('should read a node in place of text as its id, or else its link or name', () => {
		expect(
			parseObject({
				applicationCategory: { '@type': 'DefinedTerm', name: 'Oceanography' },
				developmentStatus: {
					'@id': 'https://www.repostatus.org/#active',
					'@type': 'DefinedTerm',
					name: 'Active',
					url: 'https://www.repostatus.org',
				},
				relatedLink: { '@type': 'WebPage', name: 'Tides', url: 'https://example.org/tides' },
			}),
		).toEqual({
			applicationCategory: 'Oceanography',
			developmentStatus: 'https://www.repostatus.org/#active',
			relatedLink: 'https://example.org/tides',
		})
	})

	it.each([
		[{ '@id': 'https://spdx.org/licenses/MIT', name: 'MIT' }, 'https://spdx.org/licenses/MIT'],
		[{ identifier: 'https://spdx.org/licenses/MIT' }, 'https://spdx.org/licenses/MIT'],
		[{ name: 'MIT' }, 'MIT'],
		[{ name: ['MIT License', 'MIT'] }, 'MIT'],
	])('should read the license %j as the SPDX license, not as its link', (fields, license) => {
		// The link is often that of the project's own license file
		const node = { ...fields, '@type': 'CreativeWork', url: 'https://example.org/LICENSE' }
		expect(parseObject({ license: node })).toEqual({ license })
		expect(parseObject({ license: [node] })).toEqual({ license: [license] })
	})

	it('should prefer the identifier of a license to its link', () => {
		const identifier = 'https://spdx.org/licenses/MIT'
		const url = 'https://spdx.org/licenses/Apache-2.0'
		expect(parseObject({ license: { identifier, url } })).toEqual({ license: identifier })
	})

	it('should read any other license node as its link', () => {
		const url = 'https://example.org/LICENSE'
		expect(parseObject({ license: { name: 'Tide License', url } })).toEqual({ license: url })
	})

	it.each(['value', 'schema:value'])('should read an identifier from its %s', (key) => {
		expect(
			parseObject({ identifier: { '@type': 'PropertyValue', [key]: '10.5555/12345678' } }),
		).toEqual({ identifier: '10.5555/12345678' })
	})

	it('should not read the label of an identifier as its value', () => {
		expect(
			parseObject({ identifier: { '@type': 'PropertyValue', name: 'Repository ID', value: 1234 } }),
		).toEqual({})
	})

	it('should read a page as its link, not its id or name', () => {
		expect(
			parseObject({
				buildInstructions: { '@type': 'WebPage', name: 'Build guide' },
				softwareHelp: {
					'@id': 'https://example.org/#forum',
					'@type': 'WebSite',
					name: 'Forum',
					url: 'https://forum.example.org',
				},
			}),
		).toEqual({ softwareHelp: 'https://forum.example.org' })
	})

	it('should read a page as its link if that is a reference itself', () => {
		const page = { name: 'Page', type: 'schema:WebPage', url: { id: 'https://example.org/page' } }
		expect(parseObject({ relatedLink: page, softwareHelp: page })).toEqual({
			relatedLink: 'https://example.org/page',
			softwareHelp: 'https://example.org/page',
		})
	})

	// eslint-disable-next-line unicorn/prefer-https -- The vocabulary used HTTP before CodeMeta 4.0
	it.each(['Grant', 'schema:Grant', 'http://schema.org/Grant', 'https://schema.org/Grant'])(
		'should read the type %s without its prefix',
		(type) => {
			expect(parseObject({ funding: { '@type': type, name: 'Open Tide Data' } })).toEqual({
				funding: [{ name: 'Open Tide Data', type: 'Grant' }],
			})
		},
	)

	it('should find a known type in a list of types', () => {
		const type = ['https://example.org/types#Tool', 'schema:WebApplication']
		expect(parseObject({ softwareRequirements: { '@type': type, name: 'Tide Map' } })).toEqual({
			softwareRequirements: [{ name: 'Tide Map', type: 'WebApplication' }],
		})
	})

	it('should tell links from text in properties that accept both', () => {
		const archived = 'swh:1:dir:d198bc9d7a6bcf6db04f476d29314f157507d505'
		expect(
			parseObject({
				funding: ['https://example.org/grant', 'NSF: 12345', ' NSF, NIH '],
				relatedSoftware: [archived, 'Tide Map'],
			}),
		).toEqual({
			funding: [{ url: 'https://example.org/grant' }, { name: 'NSF: 12345' }, { name: 'NSF, NIH' }],
			relatedSoftware: [{ url: archived }, { name: 'Tide Map' }],
		})
	})

	it('should not split names and features on commas', () => {
		expect(
			parseObject({ alternateName: 'Tides, the Toolkit', featureList: ' Fast, reliable ' }),
		).toEqual({ alternateName: ['Tides, the Toolkit'], featureList: ['Fast, reliable'] })
	})

	it('should read a feature that is a link', () => {
		const link = 'https://example.org/features/offline'
		expect(parseObject({ featureList: ['Fast', { '@id': link, name: 'Offline' }] })).toEqual({
			featureList: ['Fast', link],
		})
	})

	it.each(['archivedAt', 'citeAsID', 'creditText', 'encodingFormat'])(
		'should keep every value of %s',
		(property) => {
			expect(parseObject({ [property]: 'one' })).toEqual({ [property]: 'one' })
			expect(parseObject({ [property]: ['one', 'two'] })).toEqual({ [property]: ['one', 'two'] })
		},
	)

	it('should read properties that have a vocabulary prefix', () => {
		expect(
			parseObject({
				'codemeta:contIntegration': 'https://example.org/ci',
				'schema:featureList': ['Fast'],
			}),
		).toEqual({ continuousIntegration: 'https://example.org/ci', featureList: ['Fast'] })
	})

	it('should read the file format under its 4.0 name', () => {
		expect(parseObject({ fileFormat: 'application/zip' })).toEqual({
			encodingFormat: 'application/zip',
		})
	})

	it('should name a dependency after its id if that is all it has', () => {
		const id = 'https://example.org/software/numpy'
		expect(parseObject({ softwareRequirements: [{ id }, { id, identifier: 'numpy' }] })).toEqual({
			softwareRequirements: [{ name: id }, { identifier: 'numpy' }],
		})
	})
})

describe('parse references to people', () => {
	const ada = { id: 'https://orcid.org/0000-0002-1825-0097', name: 'Ada', type: 'Person' }

	it.each([ada.id, { id: ada.id }, { '@id': ada.id, '@type': 'Person' }, { name: ada.id }])(
		'should replace %j with the person it refers to, wherever that is',
		(reference) => {
			const described = { contributor: [ada] }
			expect(parseObject({ author: ada, contributor: reference })).toMatchObject(described)
			expect(parseObject({ contributor: reference, maintainer: ada })).toMatchObject(described)
			expect(
				parseObject({ citeWith: { author: ada, name: 'Tides' }, contributor: reference }),
			).toMatchObject(described)
		},
	)

	it.each(['author', 'contributor', 'copyrightHolder', 'funder', 'maintainer'])(
		'should replace a reference in %s',
		(role) => {
			expect(
				parseObject({ citeWith: { author: ada, name: 'Tides' }, [role]: ada.id }),
			).toMatchObject({ [role]: [ada] })
		},
	)

	it('should keep a reference to someone the file does not describe', () => {
		expect(parseObject({ author: [ada.id, { id: 'https://example.org/grace' }] })).toEqual({
			author: [{ id: ada.id }, { id: 'https://example.org/grace' }],
		})
	})

	it('should combine what a file says about the same person, but only to complete a reference', () => {
		const described = { ...ada, email: 'ada@example.org', name: 'A. L.' }
		expect(
			parseObject({
				author: ada,
				contributor: described,
				maintainer: { id: ada.id, url: 'https://ada.example.org' },
			}),
		).toEqual({
			author: [ada],
			contributor: [described],
			maintainer: [{ ...ada, email: 'ada@example.org', url: 'https://ada.example.org' }],
		})
	})

	it('should not let empty fields hide what a file says about the same person', () => {
		expect(
			parseObject({
				author: { ...ada, email: '' },
				contributor: { ...ada, email: 'ada@example.org' },
				maintainer: { '@id': ada.id, '@type': 'Person', email: ' ', name: '' },
			})!.maintainer,
		).toEqual([{ ...ada, email: 'ada@example.org' }])
	})

	it('should resolve blank node ids, but not keep them', () => {
		expect(
			parseObject({
				author: { '@id': '_:b0', name: 'Ada' },
				contributor: { '@id': '_:b1' },
				maintainer: { '@id': '_:b0' },
			}),
		).toEqual({ author: [{ name: 'Ada' }], maintainer: [{ name: 'Ada' }] })
	})

	it('should not mistake missing ids for references', () => {
		expect(
			parseObject({
				author: [
					{ '@id': '', '@type': 'Person', name: 'Ada' },
					{ '@type': 'Person', affiliation: '', name: 'Grace' },
				],
				funder: { '@type': 'Organization', url: 'https://example.org' },
				maintainer: { '@id': '', '@type': 'Person' },
			}),
		).toEqual({
			author: [
				{ name: 'Ada', type: 'Person' },
				{ name: 'Grace', type: 'Person' },
			],
		})
	})

	it('should not mistake a page for the person or organization behind it', () => {
		const link = 'https://example.org'
		expect(
			parseObject({
				documentation: { '@id': link, '@type': 'WebSite', name: 'Manual' },
				maintainer: link,
			})!.maintainer,
		).toEqual([{ id: link }])
	})

	it('should keep a person who only has an email address', () => {
		expect(parseObject({ author: { '@type': 'Person', email: 'ada@example.org' } })).toEqual({
			author: [{ email: 'ada@example.org', type: 'Person' }],
		})
	})

	it('should not read a Role as a person', () => {
		expect(
			parseObject({
				author: [ada, { '@id': '_:role', '@type': 'Role', 'schema:author': { '@id': ada.id } }],
				contributor: { '@id': 'https://example.org/role', '@type': 'schema:Role' },
			}),
		).toEqual({ author: [ada] })
	})

	it('should use the first affiliation that has a name', () => {
		expect(
			parseObject({
				author: {
					affiliation: [
						{ '@id': 'https://example.org/unknown' },
						{ '@id': 'https://example.org/institute', '@type': 'CollegeOrUniversity' },
						'Example Lab',
					],
					name: 'Ada',
				},
				copyrightHolder: { '@id': 'https://example.org/institute', name: 'Institute' },
			})!.author,
		).toEqual([{ affiliation: 'Institute', name: 'Ada' }])
	})
})
