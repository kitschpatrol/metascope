import { describe, expect, it } from 'vitest'
import type { MetadataContext } from '../src/lib/metadata-types'
import { sourceNames } from '../src/lib/metadata'
import { parse as parsePyprojectToml } from '../src/lib/parsers/python-pyproject-toml-parser'
import { codemeta } from '../src/lib/templates/codemeta'

const emptyContext = Object.fromEntries(
	sourceNames.map((name) => [name, undefined]),
) as MetadataContext

describe('Poetry in the codemeta template', () => {
	it.each([
		['Ada Lovelace <ada@example.com>', { email: 'ada@example.com', name: 'Ada Lovelace' }],
		['Tides, Inc. <info@example.com>', { email: 'info@example.com', name: 'Tides, Inc.' }],
		['Ada "Countess" Lovelace', { name: 'Ada "Countess" Lovelace' }],
		['Ada ada@example.com', { name: 'Ada ada@example.com' }],
		['ada@example.com', { email: 'ada@example.com' }],
	])('should read the author and maintainer %j', (text, expected) => {
		const people = [text, 'Grace Hopper <grace@example.com>']
		const pythonPyprojectToml = {
			data: parsePyprojectToml(
				`[tool.poetry]\nauthors = ${JSON.stringify(people)}\nmaintainers = ${JSON.stringify(people.toReversed())}`,
			),
			source: 'pyproject.toml',
		}

		const { author, maintainer } = codemeta({ ...emptyContext, pythonPyprojectToml }, {})
		const expectedPeople = [
			{ '@type': 'Person', ...expected },
			{ '@type': 'Person', email: 'grace@example.com', name: 'Grace Hopper' },
		]
		expect(author).toEqual(expectedPeople)
		expect(maintainer).toEqual(expectedPeople.toReversed())
	})
})
