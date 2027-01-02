import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { MetadataContext } from '../src/lib/metadata-types'
import type { CodemetaPersonOrOrgLd } from '../src/lib/utilities/codemeta-helpers'
import { sourceNames } from '../src/lib/metadata'
import { parse as parsePomXml } from '../src/lib/parsers/java-pom-xml-parser'
import { parse as parsePubliccodeYaml } from '../src/lib/parsers/publiccode-yaml-parser'
import { parse as parsePyprojectToml } from '../src/lib/parsers/python-pyproject-toml-parser'
import { parse as parseCargoToml } from '../src/lib/parsers/rust-cargo-toml-parser'
import { parse as parseArduinoLibraryProperties } from '../src/lib/sources/arduino-library-properties'
import { parse as parseCodemetaJson } from '../src/lib/sources/codemeta-json'
import { parse as parsePkgInfo } from '../src/lib/sources/python-pkg-info'
import { parse as parseSetupCfg } from '../src/lib/sources/python-setup-cfg'
import { parse as parseSetupPy } from '../src/lib/sources/python-setup-py'
import { parse as parseGemspec } from '../src/lib/sources/ruby-gemspec'
import { codemeta } from '../src/lib/templates/codemeta'
import { codemetaJson } from '../src/lib/templates/codemeta-json'
import { metadata } from '../src/lib/templates/metadata'
import { resolvePersonsOrOrgs } from '../src/lib/utilities/codemeta-helpers'

const emptyContext = Object.fromEntries(
	sourceNames.map((name) => [name, undefined]),
) as MetadataContext

function codemetaJsonRecord(content: Record<string, unknown>): MetadataContext['codemetaJson'] {
	return { data: parseCodemetaJson(JSON.stringify(content))!, source: 'codemeta.json' }
}

function packageJsonRecord(
	fields: Record<string, unknown> = {},
): MetadataContext['nodePackageJson'] {
	return {
		data: {
			// eslint-disable-next-line ts/naming-convention
			_id: 'package-name@1.0.0',
			name: 'package-name',
			readme: '',
			version: '1.0.0',
			...fields,
		},
		source: 'package.json',
	}
}

function cargoTomlRecord(content: string): MetadataContext['rustCargoToml'] {
	return { data: parseCargoToml(`[package]\nname = "tides"\n${content}`)!, source: 'Cargo.toml' }
}

function pyprojectTomlRecord(content: string): MetadataContext['pythonPyprojectToml'] {
	return { data: parsePyprojectToml(content), source: 'pyproject.toml' }
}

function publiccodeRecord(description: string): MetadataContext['publiccodeYaml'] {
	const content = `publiccodeYmlVersion: "0.4"\nname: Tides\ndescription:\n  en:\n${description}`
	return { data: parsePubliccodeYaml(content)!, source: 'publiccode.yml' }
}

function gitConfigRecord(remoteUrl: string): MetadataContext['gitConfig'] {
	return { data: { remote: { origin: { url: remoteUrl } } }, source: '.git/config' }
}

const authoredRequirements = [
	{
		'@type': 'SoftwareApplication',
		author: [{ '@type': 'Person', email: 'ada@example.com', name: 'Ada' }],
		name: 'react',
	},
	{ '@type': 'SoftwareApplication', author: 'Grace', name: 'Vendor SDK' },
]

describe('people in the CodeMeta cascade', () => {
	it('should retain Brain author and maintainer URLs from codemeta.json', () => {
		const person = {
			'@type': 'Person',
			email: 'eric@ericmika.com',
			name: 'Eric Mika',
			url: 'https://ericmika.com',
		}
		const context = {
			...emptyContext,
			arduinoLibraryProperties: {
				data: parseArduinoLibraryProperties(
					'name=Brain\nauthor=Eric Mika <eric@ericmika.com>\nmaintainer=Eric Mika <eric@ericmika.com>',
				),
				source: 'library.properties',
			},
			codemetaJson: codemetaJsonRecord({ author: person, maintainer: person }),
		}

		expect(codemeta(context, {})).toMatchObject({ author: [person], maintainer: [person] })
	})

	it.each(['author', 'contributor', 'maintainer'] as const)(
		'should keep ecosystem %s fields ahead of matching CodeMeta fields',
		(role) => {
			const ecosystemPerson = {
				email: 'ERIC@ericmika.com',
				name: 'Eric Mika',
				url: 'https://example.com/ecosystem',
			}
			const context = {
				...emptyContext,
				codemetaJson: codemetaJsonRecord({
					[role]: {
						email: 'mailto:eric@ericmika.com',
						givenName: 'Eric',
						name: 'Eric',
						url: 'https://ericmika.com',
					},
				}),
				nodePackageJson: packageJsonRecord({
					author: ecosystemPerson,
					contributors: [ecosystemPerson],
					maintainers: [ecosystemPerson],
				}),
			}

			expect(codemeta(context, {})[role]).toEqual([
				{ ...ecosystemPerson, '@type': 'Person', givenName: 'Eric' },
			])
		},
	)

	it.each([{ name: '  ERIC   mika ' }, { familyName: 'Mika', givenName: 'Eric' }])(
		'should fill all supported missing fields using an unambiguous normalized name: %j',
		(nameFields) => {
			const supplemental = {
				'@id': 'https://example.com/people/eric',
				'@type': 'Person',
				affiliation: { '@type': 'Organization', name: 'Example Lab' },
				email: 'eric@ericmika.com',
				familyName: 'Mika',
				givenName: 'Eric',
				url: 'https://ericmika.com',
				...nameFields,
			}
			const context = {
				...emptyContext,
				codemetaJson: codemetaJsonRecord({ author: supplemental }),
				nodePackageJson: packageJsonRecord({ author: { name: 'Eric Mika' } }),
			}

			expect(codemeta(context, {}).author).toEqual([{ ...supplemental, name: 'Eric Mika' }])
		},
	)

	it('should prefer an email match over a name-only candidate', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				author: [
					{ name: 'Eric Mika', url: 'https://example.com/wrong' },
					{ email: 'eric@ericmika.com', name: 'Eric', url: 'https://ericmika.com' },
				],
			}),
			nodePackageJson: packageJsonRecord({
				author: { email: 'eric@ericmika.com', name: 'Eric Mika' },
			}),
		}

		expect(codemeta(context, {}).author).toEqual([
			{
				'@type': 'Person',
				email: 'eric@ericmika.com',
				name: 'Eric Mika',
				url: 'https://ericmika.com',
			},
		])
	})

	it('should keep ecosystem membership and order without appending unrelated CodeMeta people', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				contributor: [
					{ name: 'Ada', url: 'https://example.com/ada' },
					{ name: 'Unrelated', url: 'https://example.com/unrelated' },
					{ name: 'Grace', url: 'https://example.com/grace' },
				],
			}),
			nodePackageJson: packageJsonRecord({ contributors: ['Grace', 'Ada', 'Alan'] }),
		}

		expect(codemeta(context, {}).contributor).toEqual([
			{ '@type': 'Person', name: 'Grace', url: 'https://example.com/grace' },
			{ '@type': 'Person', name: 'Ada', url: 'https://example.com/ada' },
			{ '@type': 'Person', name: 'Alan' },
		])
	})

	it('should match people only within the same role', () => {
		const person = { name: 'Eric Mika' }
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				author: { ...person, url: 'https://example.com/author' },
				maintainer: { ...person, url: 'https://example.com/maintainer' },
			}),
			nodePackageJson: packageJsonRecord({
				author: person,
				contributors: [person],
				maintainers: [person],
			}),
		}

		expect(codemeta(context, {})).toMatchObject({
			author: [{ ...person, '@type': 'Person', url: 'https://example.com/author' }],
			contributor: [{ ...person, '@type': 'Person' }],
			maintainer: [{ ...person, '@type': 'Person', url: 'https://example.com/maintainer' }],
		})
		expect(codemeta(context, {}).contributor?.[0]).not.toHaveProperty('url')
	})

	it('should leave ambiguous CodeMeta names unenriched', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				author: [
					{ email: 'first@example.com', name: 'Alex Smith', url: 'https://example.com/first' },
					{ email: 'second@example.com', name: 'Alex Smith', url: 'https://example.com/second' },
				],
			}),
			nodePackageJson: packageJsonRecord({ author: { name: 'Alex Smith' } }),
		}

		expect(codemeta(context, {}).author).toEqual([{ '@type': 'Person', name: 'Alex Smith' }])
	})

	it('should preserve distinct ecosystem people sharing a name without reusing a name-only match', () => {
		const contributors = [
			{ email: 'first@example.com', name: 'Alex Smith' },
			{ email: 'second@example.com', name: 'Alex Smith' },
		]
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				contributor: { name: 'Alex Smith', url: 'https://example.com/ambiguous' },
			}),
			nodePackageJson: packageJsonRecord({ contributors }),
		}

		expect(codemeta(context, {}).contributor).toEqual(
			contributors.map((person) => ({ ...person, '@type': 'Person' })),
		)
	})

	it('should retain CodeMeta-only people for every resolver role', () => {
		const person = {
			'@id': 'https://example.com/people/eric',
			'@type': 'Person',
			affiliation: { '@type': 'Organization', name: 'Example Lab' },
			email: 'eric@ericmika.com',
			familyName: 'Mika',
			givenName: 'Eric',
			url: 'https://ericmika.com',
		}
		const organization = {
			'@type': 'Organization',
			name: 'Example Lab',
			url: 'https://example.com',
		}
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				author: person,
				contributor: person,
				copyrightHolder: organization,
				funder: organization,
				maintainer: person,
			}),
		}

		expect(codemeta(context, {})).toMatchObject({
			author: [person],
			contributor: [person],
			copyrightHolder: [organization],
			funder: [organization],
			maintainer: [person],
		})
	})

	it('should preserve enriched people after generating, parsing, and regenerating CodeMeta', () => {
		const person = {
			'@id': 'https://example.com/people/eric',
			'@type': 'Person',
			affiliation: { '@type': 'Organization', name: 'Example Lab' },
			email: 'eric@ericmika.com',
			familyName: 'Mika',
			givenName: 'Eric',
			url: 'https://ericmika.com',
		}
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ author: person, contributor: person, maintainer: person }),
			nodePackageJson: packageJsonRecord({
				author: { name: 'Eric Mika' },
				contributors: ['Eric Mika', 'Grace'],
				maintainers: ['Eric Mika'],
			}),
		}
		const before = structuredClone(context)
		const generated = codemeta(context, {})
		const regenerated = codemeta({ ...context, codemetaJson: codemetaJsonRecord(generated) }, {})

		expect(generated.author).toEqual([{ ...person, name: 'Eric Mika' }])
		expect(regenerated).toEqual(generated)
		expect(context).toEqual(before)
	})
})

describe('shared person resolver', () => {
	it('should prefer matching identifiers even when names and emails differ', () => {
		const ecosystem: CodemetaPersonOrOrgLd = {
			'@id': 'https://example.com/people/eric',
			'@type': 'Person',
			email: 'current@example.com',
			name: 'Eric Mika',
		}
		const result = resolvePersonsOrOrgs(
			[ecosystem],
			[
				{
					'@type': 'Person',
					email: 'current@example.com',
					name: 'Eric Mika',
					url: 'https://example.com/wrong',
				},
				{
					'@id': ecosystem['@id'],
					'@type': 'Person',
					email: 'old@example.com',
					name: 'Eric',
					url: 'https://ericmika.com',
				},
			],
		)

		expect(result).toEqual([{ ...ecosystem, url: 'https://ericmika.com' }])
	})

	it.each([
		{ '@id': 'https://example.com/different' },
		{ '@type': 'Organization' as const },
		{ '@id': undefined, email: 'different@example.com' },
	])('should reject conflicting identities instead of merging by name: %j', (conflict) => {
		const ecosystem: CodemetaPersonOrOrgLd = {
			'@id': 'https://example.com/people/eric',
			'@type': 'Person',
			email: 'eric@ericmika.com',
			name: 'Eric Mika',
		}

		expect(
			resolvePersonsOrOrgs(
				[ecosystem],
				[{ ...ecosystem, ...conflict, url: 'https://example.com/wrong' }],
			),
		).toEqual([ecosystem])
	})

	it('should not choose arbitrarily between equally strong email matches', () => {
		const ecosystem: CodemetaPersonOrOrgLd = { '@type': 'Person', email: 'shared@example.com' }

		expect(
			resolvePersonsOrOrgs(
				[ecosystem],
				[
					{ ...ecosystem, name: 'Ada', url: 'https://example.com/ada' },
					{ ...ecosystem, name: 'Grace', url: 'https://example.com/grace' },
				],
			),
		).toEqual([ecosystem])
	})

	it('should return fresh records and affiliations while preserving defined ecosystem fields', () => {
		const ecosystem: CodemetaPersonOrOrgLd = {
			'@type': 'Person',
			affiliation: { '@type': 'Organization', name: 'Ecosystem Lab' },
			name: 'Eric Mika',
			url: undefined,
		}
		const fallback: CodemetaPersonOrOrgLd = {
			'@type': 'Person',
			affiliation: { '@type': 'Organization', name: 'CodeMeta Lab' },
			name: 'Eric Mika',
			url: 'https://ericmika.com',
		}
		const before = structuredClone([ecosystem, fallback])
		const merged = resolvePersonsOrOrgs([undefined, ecosystem], [undefined, fallback])?.[0]
		const fallbackOnly = resolvePersonsOrOrgs([undefined], [undefined, fallback])?.[0]
		const ecosystemOnly = resolvePersonsOrOrgs([ecosystem])?.[0]

		expect(merged).toEqual({ ...ecosystem, url: fallback.url })
		expect(merged).not.toBe(ecosystem)
		expect(merged?.affiliation).not.toBe(ecosystem.affiliation)
		expect(fallbackOnly).toEqual(fallback)
		expect(fallbackOnly).not.toBe(fallback)
		expect(fallbackOnly?.affiliation).not.toBe(fallback.affiliation)
		expect(ecosystemOnly).toEqual(ecosystem)
		expect(ecosystemOnly).not.toBe(ecosystem)
		expect(ecosystemOnly?.affiliation).not.toBe(ecosystem.affiliation)
		expect([ecosystem, fallback]).toEqual(before)
		expect(resolvePersonsOrOrgs([undefined], [undefined])).toBeUndefined()
	})

	it('should retain first-occurrence deduplication and order for unambiguous ecosystem names', () => {
		const person: CodemetaPersonOrOrgLd = {
			'@type': 'Person',
			name: 'Eric Mika',
			url: 'https://ericmika.com',
		}
		const other: CodemetaPersonOrOrgLd = { '@type': 'Person', name: 'Ada' }

		expect(
			resolvePersonsOrOrgs([
				person,
				other,
				{ ...person, name: ' ERIC MIKA ', url: 'https://example.com/later' },
			]),
		).toEqual([person, other])
	})
})

describe('dependency authors in the CodeMeta cascade', () => {
	it('should keep authors on codemeta.json dependencies', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ softwareRequirements: authoredRequirements }),
		}

		expect(codemeta(context, {}).softwareRequirements).toEqual([
			{
				'@type': 'SoftwareApplication',
				author: [{ '@type': 'Person', email: 'ada@example.com', name: 'Ada' }],
				name: 'react',
			},
			{
				'@type': 'SoftwareApplication',
				author: [{ '@type': 'Person', name: 'Grace' }],
				name: 'Vendor SDK',
			},
		])
	})

	it('should add codemeta.json authors to matching package manager dependencies', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ softwareRequirements: authoredRequirements }),
			nodePackageJson: packageJsonRecord({ dependencies: { lodash: '^4.0.0', react: '^19.0.0' } }),
		}

		const { softwareRequirements } = codemeta(context, {})
		expect(softwareRequirements?.map((d) => d.name)).toEqual(['lodash', 'react'])
		expect(softwareRequirements?.[0]?.author).toBeUndefined()
		expect(softwareRequirements?.[1]).toMatchObject({
			author: [{ '@type': 'Person', email: 'ada@example.com', name: 'Ada' }],
			version: '^19.0.0',
		})
	})

	it('should add codemeta.json authors to matching development dependencies', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				softwareSuggestions: [{ author: 'Ada', name: 'vitest' }],
			}),
			nodePackageJson: packageJsonRecord({ devDependencies: { vitest: '^4.0.0' } }),
		}

		expect(codemetaJson(context, {}).softwareSuggestions).toEqual([
			expect.objectContaining({ author: [{ name: 'Ada', type: 'Person' }], name: 'vitest' }),
		])
	})

	it('should produce the same dependency authors when its output is read back', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ softwareRequirements: authoredRequirements }),
		}
		const generated = codemeta(context, {})
		const regenerated = codemeta(
			{ ...emptyContext, codemetaJson: codemetaJsonRecord(generated) },
			{},
		)

		expect(regenerated.softwareRequirements).toEqual(generated.softwareRequirements)
	})
})

describe('CodeMeta 4.0 terms in the CodeMeta cascade', () => {
	const allFields = JSON.parse(
		readFileSync('test/fixtures/codemeta-json/v4-all-fields/codemeta.json', 'utf8'),
	) as Record<string, unknown>

	it('should write the 4.0 terms of a codemeta.json back', () => {
		const result = codemeta({ ...emptyContext, codemetaJson: codemetaJsonRecord(allFields) }, {})

		expect(result).toMatchObject({
			alternateName: allFields.alternateName,
			archivedAt: allFields.archivedAt,
			citeAsID: allFields.citeAsID,
			citeWith: [
				'https://doi.org/10.5555/tides.2019',
				{
					'@id': 'https://doi.org/10.5555/tides.2024',
					'@type': 'schema:ScholarlyArticle',
					author: [{ '@id': 'https://orcid.org/0000-0002-1825-0097' }],
					name: 'Predicting tides, quickly',
				},
			],
			contactPoint: [
				{ '@type': 'ContactPoint', contactType: 'support', email: 'help@example.org' },
			],
			creditText: allFields.creditText,
			developmentStatus: [
				'https://www.repostatus.org/#active',
				'https://w3id.org/research-technology-readiness-levels#Level9Proven',
			],
			documentation: [
				'https://docs.example.org/tide-tables',
				{
					'@type': 'WebAPI',
					documentation: 'https://api.example.org/tides/reference',
					name: 'Tide prediction service',
					url: 'https://api.example.org/tides',
				},
			],
			encodingFormat: allFields.encodingFormat,
			featureList: allFields.featureList,
			funding: [
				{
					'@type': 'schema:Grant',
					funder: { '@id': 'https://example.org/foundation' },
					identifier: 'TIDE-2019-01',
					name: 'Open Tide Data',
				},
			],
			relatedSoftware: [
				'https://example.org/software/tide-plots',
				{
					'@id': 'https://example.org/software/moon-phases',
					'@type': 'SoftwareSourceCode',
					name: 'Moon Phases',
				},
				{ '@type': 'WebApplication', name: 'Tide Map', url: 'https://map.example.org' },
			],
			softwareRequirements: [
				{ '@type': 'SoftwareApplication', name: 'NumPy' },
				{ '@type': 'WebAPI', name: 'Ephemeris service' },
			],
		})
	})

	it('should produce the same output when it is read back', () => {
		const generated = codemeta({ ...emptyContext, codemetaJson: codemetaJsonRecord(allFields) }, {})
		const regenerated = codemeta(
			{ ...emptyContext, codemetaJson: codemetaJsonRecord(generated) },
			{},
		)

		expect(regenerated).toEqual(generated)
	})

	it('should keep a single funding text as text, which older tools need', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ funding: ['NSF grant #12345'] }),
		}

		expect(codemeta(context, {}).funding).toBe('NSF grant #12345')
	})

	it('should only add a prefix to types that need one', () => {
		const type = ['Grant', 'DefinedTerm', 'https://example.org/types#Grant']
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ funding: { '@type': type, name: 'Open Tide Data' } }),
		}

		expect(codemeta(context, {}).funding).toEqual([
			{
				'@type': ['schema:Grant', 'DefinedTerm', 'https://example.org/types#Grant'],
				name: 'Open Tide Data',
			},
		])
	})

	it('should keep the contact point of a person that a manifest also lists', () => {
		const contactPoint = [{ '@type': 'ContactPoint', url: 'https://example.org/contact' }]
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ author: { contactPoint, name: 'Ada' } }),
			nodePackageJson: packageJsonRecord({ author: { email: 'ada@example.org', name: 'Ada' } }),
		}

		expect(codemeta(context, {}).author).toEqual([
			{ '@type': 'Person', contactPoint, email: 'ada@example.org', name: 'Ada' },
		])
	})

	it('should not guess whether an unknown reference is to a person or an organization', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				copyrightHolder: 'https://example.org/institute',
				maintainer: { '@type': 'Organization', id: 'https://example.org/team' },
			}),
		}

		expect(codemeta(context, {})).toMatchObject({
			copyrightHolder: [{ '@id': 'https://example.org/institute' }],
			maintainer: [{ '@id': 'https://example.org/team', '@type': 'Organization' }],
		})
		expect(codemeta(context, {}).copyrightHolder![0]).not.toHaveProperty('@type')
	})

	it('should describe related software that only has a name, since text would be read as a link', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({
				relatedSoftware: ['Tide Map', { id: 'https://example.org/tides' }],
			}),
		}

		expect(codemeta(context, {}).relatedSoftware).toEqual([
			{ '@type': 'SoftwareApplication', name: 'Tide Map' },
			{ '@id': 'https://example.org/tides' },
		])
	})

	it('should prefer the features in publiccode.yml', () => {
		const codemetaJsonFeatures = codemetaJsonRecord({ featureList: ['Fast'] })
		const publiccodeYaml = publiccodeRecord('    features:\n      - Reliable\n')
		const withoutFeatures = publiccodeRecord('    shortDescription: Predicts tides.\n')

		expect(
			codemeta({ ...emptyContext, codemetaJson: codemetaJsonFeatures, publiccodeYaml }, {})
				.featureList,
		).toEqual(['Reliable'])
		expect(
			codemeta(
				{
					...emptyContext,
					codemetaJson: codemetaJsonFeatures,
					publiccodeYaml: withoutFeatures,
				},
				{},
			).featureList,
		).toEqual(['Fast'])
	})
})

describe('documentation in the CodeMeta cascade', async () => {
	const url = 'https://docs.example.org'

	it.each([
		['Cargo.toml', { rustCargoToml: cargoTomlRecord(`documentation = "${url}"`) }],
		[
			'pyproject.toml',
			{
				pythonPyprojectToml: pyprojectTomlRecord(
					`[project]\nname = "tides"\nurls.Documentation = "${url}"`,
				),
			},
		],
		[
			'pyproject.toml with Poetry',
			{
				pythonPyprojectToml: pyprojectTomlRecord(
					`[tool.poetry]\nname = "tides"\ndocumentation = "${url}"`,
				),
			},
		],
		[
			'setup.py',
			{
				pythonSetupPy: {
					data: await parseSetupPy(`setup(project_urls={"Documentation": "${url}"})`),
					source: 'setup.py',
				},
			},
		],
		[
			'setup.cfg',
			{
				pythonSetupCfg: {
					data: parseSetupCfg(`[metadata]\nproject_urls =\n    Documentation = ${url}\n`),
					source: 'setup.cfg',
				},
			},
		],
		[
			'PKG-INFO',
			{
				pythonPkgInfo: {
					data: parsePkgInfo(`Name: tides\nProject-URL: Documentation, ${url}\n`),
					source: 'PKG-INFO',
				},
			},
		],
		[
			'a gemspec',
			{
				rubyGemspec: {
					data: await parseGemspec(`s.metadata = { "documentation_uri" => "${url}" }`),
					source: 'tides.gemspec',
				},
			},
		],
		['publiccode.yml', { publiccodeYaml: publiccodeRecord(`    documentation: ${url}\n`) }],
		[
			'publiccode.yml, as a block of text',
			{ publiccodeYaml: publiccodeRecord(`    documentation: >\n      ${url}\n`) },
		],
	])('should use the documentation link in %s', (_, records: Partial<MetadataContext>) => {
		const result = codemeta({ ...emptyContext, ...records }, {})

		expect(result.documentation).toBe(url)
		expect(result.softwareHelp).toBeUndefined()
	})

	it.each([
		'[project]\nname = "tides"\nurls.Documentation = ""',
		'[tool.poetry]\nname = "tides"\ndocumentation = " "',
	])('should ignore an empty link: %j', (content) => {
		const context = {
			...emptyContext,
			pythonPyprojectToml: pyprojectTomlRecord(content),
			rustCargoToml: cargoTomlRecord(`documentation = "${url}"`),
		}

		expect(codemeta(context, {}).documentation).toBe(url)
	})

	it('should replace a single link in codemeta.json when the manifest has a new one', () => {
		const generated = codemeta(
			{
				...emptyContext,
				rustCargoToml: cargoTomlRecord('documentation = "https://old.example.org"'),
			},
			{},
		)
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord(generated),
			rustCargoToml: cargoTomlRecord(`documentation = "${url}"`),
		}

		expect(codemeta(context, {}).documentation).toBe(url)
	})

	it.each([
		['several links', ['https://example.org/guide', 'https://example.org/api']],
		['a described page', [{ '@type': 'WebAPI', name: 'API', url: 'https://example.org/api' }]],
	])('should add a manifest link to %s in codemeta.json', (_, documentation) => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ documentation }),
			rustCargoToml: cargoTomlRecord(`documentation = "${url}"`),
		}

		expect(codemeta(context, {}).documentation).toEqual([url, ...documentation])
	})

	it.each([url, { '@id': url }, { '@type': 'WebPage', name: 'Manual', url }])(
		'should not repeat a manifest link that codemeta.json has as %j',
		(entry) => {
			const codemetaJsonOnly = {
				...emptyContext,
				codemetaJson: codemetaJsonRecord({ documentation: [entry] }),
			}
			const context = {
				...codemetaJsonOnly,
				rustCargoToml: cargoTomlRecord(`documentation = "${url}"`),
			}

			expect(codemeta(context, {}).documentation).toEqual(
				codemeta(codemetaJsonOnly, {}).documentation,
			)
		},
	)

	it('should not repeat text that a manifest has instead of a link', () => {
		const pages = ['https://example.org/guide', 'https://example.org/api']
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ documentation: pages }),
			rustCargoToml: cargoTomlRecord('documentation = "See the wiki"'),
		}
		const generated = codemeta(context, {})
		const regenerated = codemeta({ ...context, codemetaJson: codemetaJsonRecord(generated) }, {})

		expect(generated.documentation).toEqual(['See the wiki', ...pages])
		expect(regenerated.documentation).toEqual(generated.documentation)
	})

	it.each([
		[
			'differs from the documentation link in Cargo.toml',
			'https://forum.example.org',
			{ rustCargoToml: cargoTomlRecord(`documentation = "${url}"`) },
		],
		[
			'is also the documentation link in pyproject.toml',
			url,
			{
				pythonPyprojectToml: pyprojectTomlRecord(
					`[project]\nname = "tides"\nurls.Documentation = "${url}"`,
				),
			},
		],
	])('should keep a help link that %s', (_, softwareHelp, records: Partial<MetadataContext>) => {
		const context = {
			...emptyContext,
			...records,
			codemetaJson: codemetaJsonRecord({ softwareHelp }),
		}

		expect(codemeta(context, {})).toMatchObject({ documentation: url, softwareHelp })
	})

	it('should move the link that was written to softwareHelp before 4.0', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ softwareHelp: url }),
			rustCargoToml: cargoTomlRecord(`documentation = "${url}"`),
		}

		const result = codemeta(context, {})
		expect(result.documentation).toBe(url)
		expect(result.softwareHelp).toBeUndefined()
	})
})

describe('development dependencies in the CodeMeta cascade', async () => {
	const formerSuggestions = codemetaJsonRecord({
		relatedSoftware: 'https://example.org/tides',
		softwareSuggestions: [
			{ '@type': 'SoftwareApplication', author: 'Ada', name: 'tester', version: '>= 3.0.0' },
		],
	})
	const tester = { name: 'tester', version: '>= 3.0.0' }

	it('should move suggestions to relatedSoftware if no manifest has development dependencies', () => {
		const context = {
			...emptyContext,
			codemetaJson: formerSuggestions,
			nodePackageJson: packageJsonRecord({ dependencies: { react: '^19.0.0' } }),
		}

		const result = codemeta(context, {})
		expect(result).not.toHaveProperty('softwareSuggestions')
		expect(result.relatedSoftware).toEqual([
			'https://example.org/tides',
			{
				'@type': 'SoftwareApplication',
				author: [{ '@type': 'Person', name: 'Ada' }],
				...tester,
			},
		])
	})

	it.each<[string, Partial<MetadataContext>]>([
		['package.json', { nodePackageJson: packageJsonRecord({ devDependencies: { vitest: '^4' } }) }],
		['Cargo.toml', { rustCargoToml: cargoTomlRecord('[dev-dependencies]\nvitest = "4"') }],
		[
			'pom.xml',
			{
				javaPomXml: {
					data: parsePomXml(
						'<project><dependencies><dependency><groupId>org.example</groupId><artifactId>vitest</artifactId><scope>test</scope></dependency></dependencies></project>',
					)!,
					source: 'pom.xml',
				},
			},
		],
		[
			'a gemspec',
			{
				rubyGemspec: {
					data: await parseGemspec(
						'Gem::Specification.new do |s|\n  s.add_development_dependency "vitest"\nend',
					),
					source: 'tides.gemspec',
				},
			},
		],
	])('should not move suggestions that %s has replaced', (_, records) => {
		const context = { ...emptyContext, codemetaJson: formerSuggestions, ...records }

		expect(codemeta(context, {}).relatedSoftware).toBe('https://example.org/tides')
		expect(codemetaJson(context, {}).softwareSuggestions).toEqual([
			expect.objectContaining({ name: 'vitest' }),
		])
	})

	it('should keep suggestions and related software apart in codemetaJson', () => {
		const result = codemetaJson({ ...emptyContext, codemetaJson: formerSuggestions }, {})

		expect(result.relatedSoftware).toEqual([{ url: 'https://example.org/tides' }])
		expect(result.softwareSuggestions).toEqual([
			{ author: [{ name: 'Ada', type: 'Person' }], type: 'SoftwareApplication', ...tester },
		])
	})

	it('should leave out empty lists', () => {
		const context = {
			...emptyContext,
			codemetaJson: codemetaJsonRecord({ relatedSoftware: [], softwareSuggestions: [] }),
		}

		expect(Object.keys(codemeta(context, {}))).toEqual(['@context', '@type'])
		expect(codemetaJson(context, {})).toEqual({})
	})
})

describe('git remote in the CodeMeta cascade', () => {
	it('should use the git remote when there is no GitHub data', () => {
		const context = { ...emptyContext, gitConfig: gitConfigRecord('git@gitlab.com:owner/repo.git') }

		expect(codemeta(context, {}).codeRepository).toBe('https://gitlab.com/owner/repo')
	})

	it('should prefer GitHub data over the git remote', () => {
		const context = {
			...emptyContext,
			gitConfig: gitConfigRecord('git@github.com:owner/old-name.git'),
			github: { data: { url: 'https://github.com/owner/new-name' }, source: 'owner/old-name' },
		}

		expect(codemeta(context, {}).codeRepository).toBe('https://github.com/owner/new-name')
	})

	it('should prefer the git remote over a manifest repository', () => {
		const context = {
			...emptyContext,
			gitConfig: gitConfigRecord('git@github.com:fork/repo.git'),
			nodePackageJson: packageJsonRecord({
				repository: { type: 'git', url: 'https://github.com/upstream/repo' },
			}),
		}

		expect(codemeta(context, {}).codeRepository).toBe('https://github.com/fork/repo')
	})

	it('should give metadata.json a homepage from the git remote', () => {
		const context = { ...emptyContext, gitConfig: gitConfigRecord('git@github.com:owner/repo.git') }

		expect(metadata(context, {}).homepage).toBe('https://github.com/owner/repo')
	})
})

describe('readme link in the CodeMeta cascade', () => {
	/**
	 * Scan records for a readme, as if `path` were scanned in a repository rooted
	 * at `repository`.
	 */
	function readmeContext(path: string, readme: string, repository?: string): MetadataContext {
		return {
			...emptyContext,
			gitConfig: gitConfigRecord('git@github.com:owner/repo.git'),
			gitStats:
				repository === undefined
					? undefined
					: { data: { branchCurrent: 'main' }, source: repository },
			metascope: {
				data: {
					durationMs: 0,
					options: { path },
					scannedAt: '',
					version: '',
					workspaceDirectories: [],
				},
				source: path,
			},
			readmeFile: { data: { name: 'Readme' }, source: readme },
		}
	}

	it.each([
		['the repository root', '/repo', '/repo/readme.md', '/repo', 'readme.md'],
		[
			'a monorepo package',
			'/repo/packages/foo',
			'/repo/packages/foo/readme.md',
			'/repo',
			'packages/foo/readme.md',
		],
		['relative output', '.', 'docs/readme.md', '.', 'docs/readme.md'],
		['a scan without git statistics', '/repo', '/repo/readme.md', undefined, 'readme.md'],
	])('should link to the readme of %s', (_, path, readme, repository, expected) => {
		expect(codemeta(readmeContext(path, readme, repository), {}).readme).toBe(
			`https://github.com/owner/repo/blob/main/${expected}`,
		)
	})

	it.each([
		// Relative output has no directory names between the package and the root
		['relative output of a monorepo package', '.', 'readme.md', '../..'],
		['a readme outside the repository', '/folder', '/folder/readme.md', '/folder/repo'],
	])('should use the local path for %s', (_, path, readme, repository) => {
		expect(codemeta(readmeContext(path, readme, repository), {}).readme).toBe('readme.md')
	})

	it('should drop the git+ prefix of a manifest repository', () => {
		const context = {
			...readmeContext('/package', '/package/readme.md'),
			gitConfig: undefined,
			nodePackageJson: packageJsonRecord({
				repository: { type: 'git', url: 'git+https://github.com/owner/repo.git' },
			}),
		}
		expect(codemeta(context, {}).readme).toBe('https://github.com/owner/repo/blob/main/readme.md')
	})
})
