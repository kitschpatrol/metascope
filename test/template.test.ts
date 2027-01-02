import { describe, expect, it } from 'vitest'
import type { MetadataContext, TemplateData } from '../src/lib/metadata-types'
import { templates } from '../src/lib/index'
import { defineTemplate } from '../src/lib/metadata-types'
import { parse as parseArduinoLibraryProperties } from '../src/lib/sources/arduino-library-properties'
import { parse as parsePythonPkgInfo } from '../src/lib/sources/python-pkg-info'
import { codemeta } from '../src/lib/templates/codemeta'
import { metadata } from '../src/lib/templates/metadata'
import { versionJson } from '../src/lib/templates/version-json'
import { firstOf } from '../src/lib/utilities/template-helpers'

const mockContext: MetadataContext = {
	arduinoLibraryProperties: undefined,
	cinderCinderblockXml: undefined,
	codemetaJson: {
		data: {
			author: [
				{
					familyName: 'Doe',
					givenName: 'John',
					type: 'Person',
				},
			],
			description: 'A test package',
			name: 'test-package',
			version: '1.2.3',
		},
		source: '/test/project/codemeta.json',
	},
	codeStats: {
		data: {
			perLanguage: [
				{ blanks: 100, code: 500, comments: 50, files: 10, language: 'TypeScript', lines: 650 },
			],
			total: {
				blanks: 100,
				code: 500,
				comments: 50,
				files: 10,
				languages: ['TypeScript'],
				lines: 650,
			},
		},
		source: 'test',
	},
	dependencyUpdates: undefined,
	fileStats: {
		data: {
			totalDirectoryCount: 20,
			totalFileCount: 150,
			totalSizeBytes: 1_048_576,
		},
		source: 'test',
	},
	gitConfig: {
		data: {
			config: {},
		},
		source: 'test',
	},
	github: {
		data: {
			forkCount: 10,
			issueCountClosed: 3,
			issueCountOpen: 5,
			stargazerCount: 100,
		},
		source: 'test',
	},
	githubActions: undefined,
	gitStats: {
		data: {
			branchCurrent: 'main',
			commitCount: 42,
			isClean: true,
			isDirty: false,
		},
		source: 'test',
	},
	goGoMod: undefined,
	goGoreleaserYaml: undefined,
	javaPomXml: undefined,
	licenseFile: [],
	metadataFile: undefined,
	metascope: {
		data: {
			durationMs: 100,
			options: {
				path: 'test',
			},
			scannedAt: '2026-01-01T00:00:00.000Z',
			version: '0.0.0',
			workspaceDirectories: [],
		},
		source: 'test',
	},
	nodeNpmRegistry: {
		data: {
			downloadsWeekly: 1000,
		},
		source: 'test',
	},
	nodePackageJson: {
		data: {
			// eslint-disable-next-line ts/naming-convention
			_id: 'test-package@1.2.3',
			name: 'test-package',
			readme: '',
			version: '1.2.3',
		},
		source: '/test/project/package.json',
	},
	obsidianPluginManifestJson: undefined,
	obsidianPluginRegistry: undefined,
	openframeworksAddonConfigMk: undefined,
	openframeworksInstallXml: undefined,
	processingLibraryProperties: undefined,
	processingSketchProperties: undefined,
	publiccodeYaml: undefined,
	pythonPkgInfo: undefined,
	pythonPypiRegistry: undefined,
	pythonPyprojectToml: undefined,
	pythonSetupCfg: undefined,
	pythonSetupPy: undefined,
	readmeFile: undefined,
	rubyGemspec: undefined,
	rustCargoToml: undefined,
	xcodeInfoPlist: undefined,
	xcodeProjectPbxproj: undefined,
}

const identityFunction = (context: MetadataContext) => ({
	name: firstOf(context.codemetaJson)?.data.name,
})

describe('defineTemplate', () => {
	it('should be an identity function', () => {
		const template = defineTemplate(identityFunction)
		expect(template).toBe(identityFunction)
	})

	it('should produce the expected output shape', () => {
		const template = defineTemplate(({ codemetaJson, github }) => ({
			name: firstOf(codemetaJson)?.data.name,
			stars: firstOf(github)?.data.stargazerCount,
		}))

		const result = template(mockContext, {})
		expect(result).toEqual({
			name: 'test-package',
			stars: 100,
		})
	})

	it('should support string interpolation', () => {
		const template = defineTemplate(({ codemetaJson }) => {
			const firstAuthor = firstOf(codemetaJson)?.data.author?.[0]
			return {
				author: `${firstAuthor?.givenName ?? ''} ${firstAuthor?.familyName ?? ''}`.trim(),
			}
		})

		const result = template(mockContext, {})
		expect(result).toEqual({ author: 'John Doe' })
	})

	it('should support computed values', () => {
		const template = defineTemplate(({ github }) => ({
			popularity:
				(firstOf(github)?.data.stargazerCount ?? 0) + (firstOf(github)?.data.forkCount ?? 0),
		}))

		const result = template(mockContext, {})
		expect(result).toEqual({ popularity: 110 })
	})

	it('should handle missing optional fields gracefully', () => {
		const template = defineTemplate(({ github }) => ({
			hasWikiEnabled: firstOf(github)?.data.hasWikiEnabled,
			homepageUrl: firstOf(github)?.data.homepageUrl,
		}))

		const result = template(mockContext, {})
		// Fields not set in mockContext are undefined
		expect(result.hasWikiEnabled).toBeUndefined()
		expect(result.homepageUrl).toBeUndefined()
	})

	it('should pass templateData to template function', () => {
		const template = defineTemplate((_context, templateData) => ({
			account: templateData.githubAccount,
			author: templateData.authorName,
		}))

		const data: TemplateData = { authorName: 'Jane Doe', githubAccount: 'fooBar' }
		const result = template(mockContext, data)
		expect(result).toEqual({ account: 'fooBar', author: 'Jane Doe' })
	})

	it('should work with empty templateData', () => {
		const template = defineTemplate((_context, templateData) => ({
			author: templateData.authorName,
		}))

		const result = template(mockContext, {})
		expect(result.author).toBeUndefined()
	})

	it('should support single-arg templates (legacy compat)', () => {
		// Templates that only use the first arg still work since
		// JS allows calling a function with more args than declared

		const singleArgumentTemplate = (context: MetadataContext) => ({
			name: firstOf(context.codemetaJson)?.data.name,
		})
		const template = defineTemplate(singleArgumentTemplate)

		const result = template(mockContext, {})
		expect(result).toEqual({ name: 'test-package' })
	})
})

describe('codemeta template', () => {
	it('should produce a valid JSON-LD structure', () => {
		const result = codemeta(mockContext, {})
		expect(result['@context']).toBe('https://w3id.org/codemeta/4.0')
		expect(result['@type']).toBe('SoftwareSourceCode')
	})

	it('should prefer ecosystem sources (package.json) over codemetaJson for name/version', () => {
		const result = codemeta(mockContext, {})
		// The package.json has name and version, same as codemetaJson in mock
		expect(result.name).toBe('test-package')
		expect(result.version).toBe('1.2.3')
	})

	it('should look past a package.json without a name or version', () => {
		const result = codemeta(
			{
				...mockContext,
				nodePackageJson: {
					// eslint-disable-next-line ts/naming-convention
					data: { _id: '', name: '', readme: '', version: '' },
					source: 'package.json',
				},
			},
			{},
		)
		expect(result.name).toBe('test-package')
		expect(result.version).toBe('1.2.3')
		expect(result.identifier).toBeUndefined()
	})

	it('should fall back to codemetaJson when no ecosystem source is present', () => {
		const contextWithoutEcosystem: MetadataContext = {
			...mockContext,
			nodePackageJson: undefined,
		}
		const result = codemeta(contextWithoutEcosystem, {})
		expect(result.name).toBe('test-package')
		expect(result.description).toBe('A test package')
	})

	it('should convert author from codemetaJson to JSON-LD Person when no ecosystem author', () => {
		const contextWithoutPackageAuthor: MetadataContext = {
			...mockContext,
			// Package.json has no author field in the mock
		}
		const result = codemeta(contextWithoutPackageAuthor, {})
		expect(result.author).toEqual([
			{
				'@type': 'Person',
				familyName: 'Doe',
				givenName: 'John',
			},
		])
	})

	it('should prefer package.json author over codemetaJson author', () => {
		const contextWithPackageAuthor: MetadataContext = {
			...mockContext,
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					author: { email: 'jane@example.com', name: 'Jane Smith' },
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithPackageAuthor, {})
		expect(result.author).toEqual([
			{ '@type': 'Person', email: 'jane@example.com', name: 'Jane Smith' },
		])
	})

	it('should collect dependencies from package.json', () => {
		const contextWithDependencies: MetadataContext = {
			...mockContext,
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					dependencies: { express: '^4.18.0', lodash: '^4.17.21' },
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithDependencies, {})
		expect(result.softwareRequirements).toEqual([
			{ '@type': 'SoftwareApplication', name: 'express', version: '^4.18.0' },
			{ '@type': 'SoftwareApplication', name: 'lodash', version: '^4.17.21' },
		])
	})

	it('should only list development dependencies in codemetaJson, since CodeMeta 4.0 has no term for them', () => {
		const contextWithDevelopmentDependencies: MetadataContext = {
			...mockContext,
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					devDependencies: { vitest: '^1.0.0' },
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithDevelopmentDependencies, {})
		expect(JSON.stringify(result)).not.toContain('vitest')
		expect(templates.codemetaJson(contextWithDevelopmentDependencies, {})).toMatchObject({
			softwareSuggestions: [{ name: 'vitest', type: 'SoftwareApplication', version: '^1.0.0' }],
		})
	})

	it('should normalize license to SPDX URL', () => {
		const contextWithLicense: MetadataContext = {
			...mockContext,
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					license: 'MIT',
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithLicense, {})
		expect(result.license).toBe('https://spdx.org/licenses/MIT')
	})

	it.each([
		['mit', 'https://spdx.org/licenses/MIT'],
		['https://spdx.org/licenses/Apache-2.0', 'https://spdx.org/licenses/Apache-2.0'],
		['MIT OR Apache-2.0', 'MIT OR Apache-2.0'],
		['MIT + Proprietary', 'MIT + Proprietary'],
		['GPL', 'GPL'],
	])('should only build an SPDX URL for a known SPDX ID (%s)', (input, expected) => {
		const result = codemeta(
			{
				...mockContext,
				cinderCinderblockXml: {
					data: {
						author: [],
						id: 'com.example.fixture',
						license: input,
						name: 'Fixture',
						requires: [],
						supports: [],
					},
					source: 'cinderblock.xml',
				},
				nodePackageJson: undefined,
			},
			{},
		)
		expect(result.license).toBe(expected)
	})

	const cinderblockWithRequires = {
		data: {
			author: [],
			id: 'com.example.fixture',
			name: 'Fixture',
			requires: ['com.example.osc'],
			supports: [],
		},
		source: 'cinderblock.xml',
	}

	it('should merge codemeta.json softwareRequirements after cinderblock.xml requires', () => {
		const result = codemeta(
			{
				...mockContext,
				cinderCinderblockXml: cinderblockWithRequires,
				codemetaJson: {
					data: { softwareRequirements: [{ name: 'Cinder', type: 'SoftwareSourceCode' }] },
					source: 'codemeta.json',
				},
				nodePackageJson: undefined,
			},
			{},
		)
		expect(result.softwareRequirements).toEqual([
			{ '@type': 'SoftwareApplication', identifier: 'com.example.osc', name: 'com.example.osc' },
			{ '@type': 'SoftwareSourceCode', name: 'Cinder' },
		])
	})

	it('should enrich a cinderblock.xml requires entry from a codemeta.json entry with the same name', () => {
		const result = codemeta(
			{
				...mockContext,
				cinderCinderblockXml: cinderblockWithRequires,
				codemetaJson: {
					data: {
						softwareRequirements: [
							{
								codeRepository: 'https://github.com/example/osc.git',
								name: 'com.example.osc',
								type: 'SoftwareSourceCode',
								url: 'https://example.com/osc',
							},
						],
					},
					source: 'codemeta.json',
				},
				nodePackageJson: undefined,
			},
			{},
		)
		expect(result.softwareRequirements).toEqual([
			{
				'@type': 'SoftwareSourceCode',
				codeRepository: 'https://github.com/example/osc.git',
				identifier: 'com.example.osc',
				name: 'com.example.osc',
				url: 'https://example.com/osc',
			},
		])
	})

	it('should match a cinderblock.xml requires entry to a codemeta.json entry by identifier', () => {
		const result = codemeta(
			{
				...mockContext,
				cinderCinderblockXml: cinderblockWithRequires,
				codemetaJson: {
					data: {
						softwareRequirements: [
							{
								codeRepository: 'https://github.com/example/Cinder-OSC.git',
								identifier: 'COM.EXAMPLE.OSC',
								name: 'Cinder-OSC',
								type: 'SoftwareSourceCode',
								version: '2.0.0',
							},
						],
					},
					source: 'codemeta.json',
				},
				nodePackageJson: undefined,
			},
			{},
		)
		expect(result.softwareRequirements).toEqual([
			{
				'@type': 'SoftwareSourceCode',
				codeRepository: 'https://github.com/example/Cinder-OSC.git',
				identifier: 'com.example.osc',
				name: 'Cinder-OSC',
				version: '2.0.0',
			},
		])
	})

	it('should replace codemeta.json softwareRequirements with package.json dependencies', () => {
		const result = codemeta(
			{
				...mockContext,
				cinderCinderblockXml: cinderblockWithRequires,
				codemetaJson: {
					data: { softwareRequirements: [{ name: 'stale-dependency' }] },
					source: 'codemeta.json',
				},
				nodePackageJson: {
					data: {
						// eslint-disable-next-line ts/naming-convention
						_id: 'test@1.0.0',
						dependencies: { express: '^4.18.0' },
						name: 'test',
						readme: '',
						version: '1.0.0',
					},
					source: 'package.json',
				},
			},
			{},
		)
		expect(result.softwareRequirements).toEqual([
			{ '@type': 'SoftwareApplication', name: 'express', version: '^4.18.0' },
			{ '@type': 'SoftwareApplication', identifier: 'com.example.osc', name: 'com.example.osc' },
		])
	})

	it('should leave optional dependencies in PKG-INFO out of softwareRequirements', () => {
		const result = codemeta(
			{
				...mockContext,
				nodePackageJson: undefined,
				pythonPkgInfo: {
					data: parsePythonPkgInfo(
						[
							'Requires-Dist: numpy>=2; python_version >= "3.11"',
							'Requires-Dist: sphinx>=7; extra == "docs"',
							"Requires-Dist: pytest; (python_version < '3.11') and extra == 'test'",
						].join('\n'),
					),
					source: 'PKG-INFO',
				},
			},
			{},
		)
		expect(result.softwareRequirements).toEqual([
			{ '@type': 'SoftwareApplication', name: 'numpy', version: '>=2; python_version >= "3.11"' },
		])
	})

	it('should pass through UNLICENSED as a literal proprietary sentinel', () => {
		const contextWithLicense: MetadataContext = {
			...mockContext,
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					license: 'UNLICENSED',
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithLicense, {})
		expect(result.license).toBe('UNLICENSED')
	})

	it('should pass through "SEE LICENSE IN <file>" as a literal sentinel', () => {
		const contextWithLicense: MetadataContext = {
			...mockContext,
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					license: 'SEE LICENSE IN LICENSE.md',
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithLicense, {})
		expect(result.license).toBe('SEE LICENSE IN LICENSE.md')
	})

	it('should tolerate a licenseFile record with no SPDX match (unidentified file)', () => {
		const contextWithUnidentifiedLicenseFile: MetadataContext = {
			...mockContext,
			licenseFile: {
				data: { type: 'unknown' },
				source: 'license.txt',
			},
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					license: 'UNLICENSED',
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithUnidentifiedLicenseFile, {})
		expect(result.license).toBe('UNLICENSED')
	})

	it.each(['modified', 'uncertain'] as const)(
		'does not promote a %s license candidate to a CodeMeta SPDX assertion',
		(status) => {
			const result = codemeta(
				{
					...mockContext,
					licenseFile: {
						data: {
							match: {
								confidence: 0.99,
								name: 'MIT License',
								osiApproved: true,
								spdxId: 'MIT',
								spdxUrl: 'https://spdx.org/licenses/MIT',
								status,
							},
							type: status,
						},
						source: 'LICENSE',
					},
				},
				{},
			)
			expect(result.license).toBeUndefined()
		},
	)

	it('should truncate dates to date-only format', () => {
		const contextWithDates: MetadataContext = {
			...mockContext,
			gitStats: {
				data: {
					commitDateFirst: '2024-01-15T10:30:00Z',
					commitDateLast: '2025-06-20T14:00:00Z',
				},
				source: 'test',
			},
		}
		const result = codemeta(contextWithDates, {})
		expect(result.dateCreated).toBe('2024-01-15')
		expect(result.dateModified).toBe('2025-06-20')
	})

	it('should prefer a declared creation date over the first commit date', () => {
		const result = codemeta(
			{
				...mockContext,
				codemetaJson: { data: { dateCreated: '2008-05-12' }, source: 'codemeta.json' },
				gitStats: { data: { commitDateFirst: '2010-05-20T16:32:40-04:00' }, source: 'test' },
			},
			{},
		)
		expect(result.dateCreated).toBe('2008-05-12')
	})

	it('should prefer a declared codemeta license over a detected license file', () => {
		const result = codemeta(
			{
				...mockContext,
				codemetaJson: {
					data: { license: 'https://spdx.org/licenses/LGPL-3.0-or-later' },
					source: 'codemeta.json',
				},
				licenseFile: {
					data: {
						match: {
							confidence: 1,
							name: 'GNU Lesser General Public License v3.0 only',
							osiApproved: true,
							spdxId: 'LGPL-3.0-only',
							spdxUrl: 'https://spdx.org/licenses/LGPL-3.0-only',
							status: 'exact',
						},
						type: 'spdx',
					},
					source: 'COPYING.LESSER',
				},
				nodePackageJson: undefined,
			},
			{},
		)
		expect(result.license).toBe('https://spdx.org/licenses/LGPL-3.0-or-later')
	})

	it('should merge keywords from multiple sources and deduplicate', () => {
		const contextWithKeywords: MetadataContext = {
			...mockContext,
			codemetaJson: {
				data: {
					keywords: ['typescript', 'metadata'],
					name: 'test',
				},
				source: 'codemeta.json',
			},
			github: {
				data: { topics: ['TypeScript', 'cli'] },
				source: 'test',
			},
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					keywords: ['metadata', 'tools'],
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = codemeta(contextWithKeywords, {})
		// 'metadata' appears twice (package.json + codemeta), 'typescript'/'TypeScript' deduplicated
		// First occurrence wins: 'TypeScript' from github.topics appears before 'typescript' from codemeta
		expect(result.keywords).toEqual(['metadata', 'tools', 'TypeScript', 'cli'])
	})

	it('should preserve codemeta-specific fields from existing codemeta.json', () => {
		const contextWithCodemetaSpecific: MetadataContext = {
			...mockContext,
			codemetaJson: {
				data: {
					buildInstructions: 'https://example.com/build',
					developmentStatus: 'https://www.repostatus.org/#active',
					funding: [{ name: 'NSF grant #12345' }],
					name: 'test',
				},
				source: 'codemeta.json',
			},
		}
		const result = codemeta(contextWithCodemetaSpecific, {})
		expect(result.developmentStatus).toBe('https://www.repostatus.org/#active')
		expect(result.funding).toBe('NSF grant #12345')
		expect(result.buildInstructions).toBe('https://example.com/build')
	})

	it('should strip undefined values from output', () => {
		const result = codemeta(mockContext, {})
		const json = JSON.stringify(result)
		expect(json).not.toContain('undefined')
		// Verify specific absent fields are truly gone
		expect(result).not.toHaveProperty('downloadUrl')
		expect(result).not.toHaveProperty('installUrl')
	})

	it('should produce stable round-trip output', () => {
		// Simulate: generate codemeta from package.json → save → regenerate
		const run1 = codemeta(mockContext, {})

		// Second run: codemetaJson now has the values from run1.
		// The codemetaJson source parser strips @-prefixed keys and normalizes:
		// @type → type, @id → id. We simulate that here using the same
		// author data that's in the mock codemetaJson (which is what the
		// codemetaJson source would produce after parsing the saved output).
		const contextWithSavedCodemeta: MetadataContext = {
			...mockContext,
			codemetaJson: {
				data: {
					author: [
						{
							familyName: 'Doe',
							givenName: 'John',
							type: 'Person' as const,
						},
					],
					description: 'A test package',
					name: 'test-package',
					version: '1.2.3',
				},
				source: 'codemeta.json',
			},
		}

		const run2 = codemeta(contextWithSavedCodemeta, {})
		expect(run2).toEqual(run1)
	})

	it('should handle completely empty context', () => {
		const emptyContext: MetadataContext = {
			...mockContext,
			codemetaJson: undefined,
			codeStats: undefined,
			fileStats: undefined,
			gitConfig: undefined,
			github: undefined,
			gitStats: undefined,
			licenseFile: undefined,
			metascope: undefined,
			nodeNpmRegistry: undefined,
			nodePackageJson: undefined,
		}
		const result = codemeta(emptyContext, {})
		expect(result['@context']).toBe('https://w3id.org/codemeta/4.0')
		expect(result['@type']).toBe('SoftwareSourceCode')
		// Should just have the boilerplate, nothing else
		expect(Object.keys(result)).toEqual(['@context', '@type'])
	})
})

describe('public person templates', () => {
	it('should show the id of a person in frontmatter only if there is no name', () => {
		const id = 'https://orcid.org/0000-0002-1825-0097'
		const ada = { familyName: 'Lovelace', givenName: 'Ada', id: 'https://example.org/ada' }
		const context: MetadataContext = {
			...mockContext,
			codemetaJson: { data: { maintainer: [{ id }, ada] }, source: 'codemeta.json' },
		}

		expect(templates.frontmatter(context, {}).Maintainer).toEqual([id, 'Ada Lovelace'])
	})

	it('should retain supplemental person fields in codemetaJson and plain names in frontmatter', () => {
		const person = {
			affiliation: 'Example Lab',
			email: 'eric@ericmika.com',
			familyName: 'Mika',
			givenName: 'Eric',
			id: 'https://example.com/people/eric',
			name: 'Eric Mika',
			type: 'Person' as const,
			url: 'https://ericmika.com',
		}
		const context: MetadataContext = {
			...mockContext,
			arduinoLibraryProperties: {
				data: parseArduinoLibraryProperties(
					'name=Brain\nauthor=Eric Mika <eric@ericmika.com>\nmaintainer=Eric Mika <eric@ericmika.com>',
				),
				source: 'library.properties',
			},
			codemetaJson: {
				data: { author: [person], contributor: [person], maintainer: [person] },
				source: 'codemeta.json',
			},
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'brain@1.0.0',
					contributors: [{ name: 'Eric Mika' }],
					name: 'brain',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const before = structuredClone(context)
		const normalized = templates.codemetaJson(context, {})
		const frontmatter = templates.frontmatter(context, {})

		expect(normalized.author).toEqual([person])
		expect(normalized.contributor).toEqual([person])
		expect(normalized.maintainer).toEqual([person])
		expect(frontmatter.Author).toEqual(['Eric Mika'])
		expect(frontmatter.Contributor).toEqual(['Eric Mika'])
		expect(frontmatter.Maintainer).toEqual(['Eric Mika'])
		expect(context).toEqual(before)
	})
})

describe('metadata template', () => {
	it('should produce description, homepage, and topics', () => {
		const result = metadata(mockContext, {})
		expect(result).toHaveProperty('description')
		expect(result).toHaveProperty('homepage')
		expect(result).toHaveProperty('topics')
	})

	it('should return codemeta description and undefined topics when no metadata file or keywords exist', () => {
		const result = metadata(mockContext, {})
		expect(result.description).toBe('A test package')
		expect(result.topics).toBeUndefined()
	})

	it('should let metadata file override codemeta values', () => {
		const contextWithMetadataFile: MetadataContext = {
			...mockContext,
			metadataFile: {
				data: {
					description: 'Override description',
					homepage: 'https://example.com',
					keywords: ['override-tag'],
					repository: undefined,
				},
				source: 'metadata.json',
			},
		}
		const result = metadata(contextWithMetadataFile, {})
		expect(result.description).toBe('Override description')
		expect(result.homepage).toBe('https://example.com')
		expect(result.topics).toEqual(['override-tag'])
	})

	it('should use codemeta url or codeRepository for homepage', () => {
		const contextWithRepository: MetadataContext = {
			...mockContext,
			nodePackageJson: {
				data: {
					// eslint-disable-next-line ts/naming-convention
					_id: 'test@1.0.0',
					homepage: 'https://my-site.com',
					name: 'test',
					readme: '',
					version: '1.0.0',
				},
				source: 'package.json',
			},
		}
		const result = metadata(contextWithRepository, {})
		expect(result.homepage).toBe('https://my-site.com')
	})

	it('should return undefined for all fields when no sources are available', () => {
		const emptyContext: MetadataContext = {
			...mockContext,
			codemetaJson: undefined,
			codeStats: undefined,
			fileStats: undefined,
			gitConfig: undefined,
			github: undefined,
			gitStats: undefined,
			licenseFile: undefined,
			metascope: undefined,
			nodeNpmRegistry: undefined,
			nodePackageJson: undefined,
		}
		const result = metadata(emptyContext, {})
		expect(result.description).toBeUndefined()
		expect(result.homepage).toBeUndefined()
		expect(result.topics).toBeUndefined()
	})
})

describe('versionJson template', () => {
	const packageJson = (name: string, version: string): MetadataContext['nodePackageJson'] => ({
		// eslint-disable-next-line ts/naming-convention
		data: { _id: '', name, readme: '', version },
		source: 'package.json',
	})

	it('should produce the full schema', () => {
		const { date, ...result } = versionJson(
			{
				...mockContext,
				gitStats: {
					data: {
						branchCurrent: 'main',
						commitDateLast: '2020-01-01T00:00:00Z',
						commitHashLast: 'abc1234',
						committerDateLast: '2026-01-01T22:30:00-05:00',
						isDetached: false,
						tagNameLatest: 'v9.0.0',
						tagNameNearest: 'v1.2.3',
					},
					source: 'test',
				},
			},
			{},
		)
		expect(new Date(date).toISOString()).toBe(date)
		expect(result).toEqual({
			deployment: 'main',
			git: {
				branch: 'main',
				commit: 'abc1234',
				commitDate: '2026-01-02T03:30:00.000Z',
				tag: 'v1.2.3',
			},
			package: { name: 'test-package', version: '1.2.3' },
		})
	})

	it('should report a detached HEAD literally', () => {
		const result = versionJson(
			{
				...mockContext,
				gitStats: { data: { branchCurrent: 'v1.0.0', isDetached: true }, source: 'test' },
			},
			{},
		)
		expect(result.git.branch).toBe('HEAD')
	})

	it('should not use the readme title or folder name as a package name', () => {
		const result = versionJson(
			{
				...mockContext,
				codemetaJson: undefined,
				fileStats: { data: { folderName: 'folder' }, source: 'test' },
				gitStats: undefined,
				nodePackageJson: undefined,
				readmeFile: { data: { name: 'Readme Title' }, source: 'readme.md' },
			},
			{},
		)
		expect(result).toMatchObject({
			deployment: 'main',
			/* eslint-disable unicorn/no-null -- The schema uses null for missing values */
			git: { branch: null, commit: null, commitDate: null, tag: null },
			package: null,
			/* eslint-enable unicorn/no-null */
		})
	})

	it('should use null for a missing name or version', () => {
		const context = { ...mockContext, codemetaJson: undefined, readmeFile: undefined }
		/* eslint-disable unicorn/no-null -- The schema uses null for missing values */
		expect(
			versionJson({ ...context, nodePackageJson: packageJson('site', '') }, {}).package,
		).toEqual({ name: 'site', version: null })
		expect(
			versionJson({ ...context, nodePackageJson: packageJson('', '1.0.0') }, {}).package,
		).toEqual({ name: null, version: '1.0.0' })
		expect(versionJson({ ...context, nodePackageJson: packageJson('', '') }, {}).package).toBeNull()
		/* eslint-enable unicorn/no-null */
	})

	it.each([
		['1.0.0', 'main'],
		['1.0.0-preview.1', 'preview'],
		['1.0.0-0', 'preview'],
		['1.0.0+build-1', 'main'],
		['1.0.0-rc.1+build-1', 'preview'],
		['1.0-beta', 'main'],
		['not-a-version', 'main'],
		['', 'main'],
	])('should deploy version %j to %s', (version, deployment) => {
		const context = { ...mockContext, nodePackageJson: packageJson('site', version) }
		expect(versionJson(context, {}).deployment).toBe(deployment)
	})

	it.each([
		['2.0.0', 'main'],
		['2.0.0a1', 'preview'],
		['2.0b2', 'preview'],
		['2.0.0rc1', 'preview'],
		['2.0.0-RC.1', 'preview'],
		['1!2.0.0c1', 'preview'],
		['2.0.0.dev1', 'preview'],
		['2.0.0.post1.dev2', 'preview'],
		['2.0.0rc1.post1', 'preview'],
		['2.0.0.post1', 'main'],
		['2.0.0-1', 'main'],
		['2.0.0+rc1', 'main'],
		['2.0.0+local.dev1', 'main'],
		['latest-dev', 'main'],
	])('should deploy Python version %j to %s', (version, deployment) => {
		const context = {
			...mockContext,
			nodePackageJson: undefined,
			pythonPkgInfo: {
				data: parsePythonPkgInfo(`Metadata-Version: 2.1\nName: site\nVersion: ${version}\n`),
				source: 'PKG-INFO',
			},
		}
		const result = versionJson(context, {})
		expect(result.package).toEqual({ name: 'site', version })
		expect(result.deployment).toBe(deployment)
	})
})
