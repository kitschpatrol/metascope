import { readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	extractRfc822Body,
	parseRfc822Headers,
	splitMultiValues,
} from '../../src/lib/parsers/rfc822-header-parser'

const fixturesDirectory = resolve('test/fixtures/python-pkg-info')

describe('parseRfc822Headers', () => {
	it('should parse header key-value pairs', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const headers = parseRfc822Headers(content)

		expect(headers.name).toBe('example-package')
		expect(headers.version).toBe('1.2.3')
		expect(headers.summary).toBe('A short description of the package')
		expect(headers.author).toBe('Jane Smith')
		expect(headers.license).toBe('MIT')
	})

	it('should collect multi-value headers as newline-separated strings', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const headers = parseRfc822Headers(content)

		const classifiers = splitMultiValues(headers.classifier)
		expect(classifiers).toContain('Development Status :: 5 - Production/Stable')
		expect(classifiers).toContain('Programming Language :: Python :: 3')
		expect(classifiers.length).toBe(5)
	})

	it('should collect Requires-Dist as multi-value', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const headers = parseRfc822Headers(content)

		const requiresDistribution = splitMultiValues(headers['requires-dist'])
		expect(requiresDistribution).toContain('requests>=2.25.0')
		expect(requiresDistribution).toContain('click>=7.0')
		expect(requiresDistribution).toContain('pyyaml')
	})

	it('should read the headers after a multi-line description, up to the first blank line', () => {
		const headers = parseRfc822Headers(
			[
				'Description: Tides',
				'        =====',
				' '.repeat(8),
				'        Predicts tides::',
				' '.repeat(12),
				'            predict()',
				' '.repeat(8),
				'Keywords: tides,waves',
				'',
				'Author: Not a header',
			].join('\n'),
		)

		expect(headers.description).toBe('Tides\n=====\n\nPredicts tides::\n\n    predict()')
		expect(headers.keywords).toBe('tides,waves')
		expect(headers).not.toHaveProperty('author')
	})

	it('should only remove the indentation of a multi-line value, whatever its width', () => {
		const headers = parseRfc822Headers(
			[
				'License:      MIT License',
				' '.repeat(9),
				'             Permission is granted  ',
				'           to everyone.',
				'Summary: Predicts  ',
				' tides',
			].join('\n'),
		)

		expect(headers.license).toBe('MIT License\n\n  Permission is granted  \nto everyone.')
		expect(headers.summary).toBe('Predicts  \ntides')
	})

	it('should parse all fixtures without throwing', async () => {
		const entries = await readdir(fixturesDirectory, { withFileTypes: true })
		const directories = entries.filter((entry) => entry.isDirectory())

		expect(directories.length).toBeGreaterThan(0)

		let parsedCount = 0
		for (const directory of directories) {
			const directoryPath = resolve(fixturesDirectory, directory.name)
			const files = await readdir(directoryPath)
			const pkgInfoFile = files.find((name) => name === 'PKG-INFO')
			if (pkgInfoFile === undefined) {
				continue
			}

			const content = readFileSync(resolve(directoryPath, pkgInfoFile), 'utf8')
			expect(
				() => parseRfc822Headers(content),
				`fixture "${directory.name}" should parse`,
			).not.toThrow()
			parsedCount++
		}

		expect(parsedCount).toBe(109)
	})
})

describe('extractRfc822Body', () => {
	it('should extract body text after the first blank line', () => {
		const content = readFileSync(resolve(fixturesDirectory, 'basic/PKG-INFO'), 'utf8')
		const body = extractRfc822Body(content)

		expect(body).toBeDefined()
		expect(body).toContain('Example Package')
	})

	it('should return undefined when there is no body', () => {
		const headerOnly = 'Name: test\nVersion: 1.0'
		expect(extractRfc822Body(headerOnly)).toBeUndefined()
	})
})

describe('splitMultiValues', () => {
	it('should split newline-separated values into an array', () => {
		expect(splitMultiValues('a\nb\nc')).toEqual(['a', 'b', 'c'])
	})

	it('should return an empty array for undefined', () => {
		const nothing: string | undefined = undefined
		expect(splitMultiValues(nothing)).toEqual([])
	})
})
