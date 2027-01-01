import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetMatchCache } from '../../src/lib/file-matching'
import { parse, pythonPkgInfoSource } from '../../src/lib/sources/python-pkg-info'

// Fixture repository names and contents: cspell:ignore foutaise texttable
const fixturesDirectory = resolve('test/fixtures/python-pkg-info')

describe('pythonPkgInfo source', () => {
	beforeEach(() => {
		resetMatchCache()
	})

	it('should be available in a directory with a PKG-INFO file', async () => {
		expect(
			await pythonPkgInfoSource.discover({
				options: { path: resolve(fixturesDirectory, 'basic') },
			}),
		).not.toHaveLength(0)
	})

	it('should not be available in a directory without PKG-INFO', async () => {
		expect(
			await pythonPkgInfoSource.discover({ options: { path: resolve('test/fixtures/_empty') } }),
		).toHaveLength(0)
	})

	it('should extract parsed metadata from a fixture', async () => {
		const result = await pythonPkgInfoSource.parse('PKG-INFO', {
			options: { path: resolve(fixturesDirectory, 'basic') },
		})

		expect(result).toBeDefined()
		expect(result!.source).toBe('PKG-INFO')
		expect(result!.data.name).toBe('example-package')
		expect(result!.data.version).toBe('1.2.3')
		expect(result!.data.license).toBe('MIT')
		expect(result!.data.requires_dist).toContain('requests>=2.25.0')
	})
})

describe('parse', () => {
	it('should parse basic fields', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.name).toBe('example-package')
		expect(result.version).toBe('1.2.3')
		expect(result.summary).toBe('A short description of the package')
		expect(result.description).toBe('A short description of the package')
		expect(result.home_page).toBe('https://example.com/example-package')
		expect(result.author).toBe('Jane Smith')
		expect(result.author_email).toBe('jane@example.com')
		expect(result.maintainer).toBe('Bob Jones')
		expect(result.maintainer_email).toBe('bob@example.com')
		expect(result.license).toBe('MIT')
		expect(result.requires_python).toBe('>=3.8')
		expect(result.metadata_version).toBe('2.1')
	})

	it('should read header names in any case', () => {
		const result = parse(
			[
				'Name: tides',
				'Home-Page: https://example.com',
				'Author-Email: ada@example.com',
				'MAINTAINER-EMAIL: grace@example.com',
				'Download-url: https://example.com/tides.tar.gz',
				'Requires-dist: numpy',
				'classifier: Development Status :: 4 - Beta',
			].join('\n'),
		)

		expect(result.home_page).toBe('https://example.com')
		expect(result.author_email).toBe('ada@example.com')
		expect(result.maintainer_email).toBe('grace@example.com')
		expect(result.download_url).toBe('https://example.com/tides.tar.gz')
		expect(result.requires_dist).toEqual(['numpy'])
		expect(result.classifiers).toEqual(['Development Status :: 4 - Beta'])
	})

	it('should read the License-Expression of current metadata versions', () => {
		const result = parse('Name: tides\nLicense-Expression: MIT OR Apache-2.0\n')

		expect(result.license_expression).toBe('MIT OR Apache-2.0')
		expect(result.license).toBeUndefined()
	})

	it('should parse keywords', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.keywords).toEqual(['example', 'test', 'metadata'])
	})

	it('should parse multi-value classifiers', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.classifiers).toContain('Development Status :: 5 - Production/Stable')
		expect(result.classifiers).toContain('Programming Language :: Python :: 3')
		expect(result.classifiers.length).toBe(5)
	})

	it('should parse multi-value Requires-Dist', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.requires_dist).toContain('requests>=2.25.0')
		expect(result.requires_dist).toContain('click>=7.0')
		expect(result.requires_dist).toContain('pyyaml')
	})

	it('should parse Project-URL with "Label, URL" format', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.project_urls.Repository).toBe('https://github.com/example/example-package')
		expect(result.project_urls['Bug Tracker']).toBe(
			'https://github.com/example/example-package/issues',
		)
		expect(result.project_urls.Documentation).toBe('https://example-package.readthedocs.io')
	})

	it('should extract long_description from body', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.long_description).toContain('Example Package')
		expect(result.long_description).toContain('longer description')
	})

	it('should read the long_description of an older file from its header', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'foutaise-texttable/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.long_description).toBe(
			'texttable is a module to generate a formatted text table, using ASCII\ncharacters.',
		)
	})

	it('should keep both parts of a long_description that is cut in two by a blank line', () => {
		expect(parse('Description: Tides\n\nPredicts tides.\n').long_description).toBe(
			'Tides\n\nPredicts tides.',
		)
	})

	it.each(['Description: UNKNOWN\n', '\nUNKNOWN\n\n'])(
		'should skip an UNKNOWN long_description: %j',
		(description) => {
			expect(parse(`Name: tides\n${description}`).long_description).toBeUndefined()
		},
	)

	it('should read a file with Windows line endings like any other', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')

		expect(parse(content.replaceAll('\n', '\r\n'))).toEqual(parse(content))
	})

	it('should skip UNKNOWN values', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'axel-events-axel/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.name).toBe('axel')
		expect(result.author).toBe('Adrian Cristea')
		expect(result.home_page).toBeUndefined()
		expect(result.platforms).toEqual([])
	})

	it('should read the headers after a multi-line description', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'axel-events-axel/PKG-INFO'), 'utf8')
		const result = parse(content)

		expect(result.keywords).toEqual(['event raise handle'])
		expect(result.classifiers).toContain('License :: OSI Approved :: MIT License')
		expect(result.classifiers).toHaveLength(8)
	})

	it('should parse a real-world PKG-INFO (bflb-mcu-tool)', () => {
		const content = readFileSync(
			resolve(fixturesDirectory, '9names-bflb-mcu-tool/PKG-INFO'),
			'utf8',
		)
		const result = parse(content)

		expect(result.name).toBe('bflb-mcu-tool')
		expect(result.version).toBe('1.8.6')
		expect(result.author).toBe('bouffalolab')
		expect(result.license).toBe('MIT')
		expect(result.requires_python).toBe('>=3.6')
		expect(result.classifiers.length).toBeGreaterThan(3)
	})
})
