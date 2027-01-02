import { describe, expect, it } from 'vitest'
import type { MetadataContext } from '../src/lib/metadata-types'
import { getMetadata, sourceNames } from '../src/lib/metadata'
import { parse as parsePyprojectToml } from '../src/lib/parsers/python-pyproject-toml-parser'
import { parse as parsePkgInfo } from '../src/lib/sources/python-pkg-info'
import { parse as parseSetupCfg } from '../src/lib/sources/python-setup-cfg'
import { parse as parseSetupPy } from '../src/lib/sources/python-setup-py'
import { codemeta } from '../src/lib/templates/codemeta'
import { identifyLicense } from '../src/lib/utilities/license-identification'

const emptyContext = Object.fromEntries(
	sourceNames.map((name) => [name, undefined]),
) as MetadataContext

function pkgInfoRecord(content: string): MetadataContext['pythonPkgInfo'] {
	return { data: parsePkgInfo(content), source: 'PKG-INFO' }
}

async function getFixtureCodemeta(name: string) {
	return getMetadata({
		offline: true,
		path: `test/fixtures/python-pkg-info/${name}`,
		sources: ['pythonPkgInfo'],
		template: 'codemeta',
	})
}

describe('PKG-INFO in the codemeta template', () => {
	it('should use the people, license and Python version', async () => {
		expect(await getFixtureCodemeta('basic')).toMatchObject({
			author: [{ email: 'jane@example.com', name: 'Jane Smith' }],
			license: 'https://spdx.org/licenses/MIT',
			maintainer: [{ email: 'bob@example.com', name: 'Bob Jones' }],
			runtimePlatform: ['python >=3.8'],
		})
	})

	it.each([
		['Ada', 'ada@example.com', [{ email: 'ada@example.com', name: 'Ada' }]],
		['Ada', '<ada@example.com>', [{ email: 'ada@example.com', name: 'Ada' }]],
		['Ada', 'ada <at> example.com', [{ email: 'ada <at> example.com', name: 'Ada' }]],
		['Ada', '', [{ name: 'Ada' }]],
		[
			'',
			'<ada@example.com>, team@example.com',
			[{ email: 'ada@example.com' }, { email: 'team@example.com' }],
		],
		[
			'Ada, Grace',
			'ada@example.com, grace@example.com',
			[
				{ email: 'ada@example.com', name: 'Ada' },
				{ email: 'grace@example.com', name: 'Grace' },
			],
		],
		['Tides, Inc.', 'info@example.com', [{ email: 'info@example.com', name: 'Tides, Inc.' }]],
		[
			'Grace',
			'Ada <ada@example.com>, "Tides, Inc." <info@example.com>, team@example.com',
			[
				{ email: 'ada@example.com', name: 'Ada' },
				{ email: 'info@example.com', name: 'Tides, Inc.' },
				{ email: 'team@example.com' },
				{ name: 'Grace' },
			],
		],
		['Ada', 'Ada <ada@example.com>', [{ email: 'ada@example.com', name: 'Ada' }]],
		['Ada <ada@example.com>', 'ada@example.com', [{ email: 'ada@example.com', name: 'Ada' }]],
		['Ada<ada@example.com>', '', [{ email: 'ada@example.com', name: 'Ada' }]],
		[
			'Ada <ada@example.com>, Grace',
			'Ada <ada@example.com>, Grace',
			[{ email: 'ada@example.com', name: 'Ada' }, { name: 'Grace' }],
		],
	])('should read the people in %j and %j', (names, emails, expected) => {
		const people = expected.map((person) => ({ '@type': 'Person', ...person }))
		const pythonPkgInfo = pkgInfoRecord(
			`Author: ${names}\nAuthor-email: ${emails}\nMaintainer: ${names}\nMaintainer-email: ${emails}`,
		)

		const { author, maintainer } = codemeta({ ...emptyContext, pythonPkgInfo }, {})
		expect(author).toEqual(people)
		expect(maintainer).toEqual(people)
	})

	it('should prefer the manifests that PKG-INFO is generated from', async () => {
		const pythonPkgInfo = pkgInfoRecord(
			'Author-email: Ada Lovelace <ada@example.com>\nMaintainer-email: Ada Lovelace <ada@example.com>\nLicense: MIT\nRequires-Python: <4,>=3.9',
		)
		const pythonPyprojectToml = {
			data: parsePyprojectToml(
				'[project]\nname = "tides"\nauthors = [{ name = "Ada" }]\nmaintainers = [{ name = "Ada" }]\nlicense = "Apache-2.0"\nrequires-python = ">=3.9, <4"',
			),
			source: 'pyproject.toml',
		}
		const pythonPoetryToml = {
			data: parsePyprojectToml('[tool.poetry]\nauthors = ["Ada"]\nmaintainers = ["Ada"]'),
			source: 'pyproject.toml',
		}
		const pythonSetupPy = {
			data: await parseSetupPy(
				'setup(author="Ada", maintainer="Ada", license="Apache-2.0", python_requires=">=3.9, <4")',
			),
			source: 'setup.py',
		}
		const pythonSetupCfg = {
			data: parseSetupCfg('[metadata]\nauthor = Ada\nmaintainer = Ada\nlicense = Apache-2.0'),
			source: 'setup.cfg',
		}
		const people = [{ '@type': 'Person', name: 'Ada' }]

		for (const manifest of [
			{ pythonPyprojectToml },
			{ pythonPyprojectToml: pythonPoetryToml },
			{ pythonSetupPy },
			{ pythonSetupCfg },
		]) {
			const result = codemeta({ ...emptyContext, pythonPkgInfo, ...manifest }, {})
			expect(result.author).toEqual(people)
			expect(result.maintainer).toEqual(people)
		}

		for (const manifest of [{ pythonPyprojectToml }, { pythonSetupPy }, { pythonSetupCfg }]) {
			const result = codemeta({ ...emptyContext, pythonPkgInfo, ...manifest }, {})
			expect(result.license).toBe('https://spdx.org/licenses/Apache-2.0')
		}

		for (const manifest of [{ pythonPyprojectToml }, { pythonSetupPy }]) {
			const result = codemeta({ ...emptyContext, pythonPkgInfo, ...manifest }, {})
			expect(result.runtimePlatform).toEqual(['python >=3.9, <4'])
		}
	})

	it('should fill in what the manifests leave out', async () => {
		const pythonPkgInfo = pkgInfoRecord(
			'Author: Ada\nMaintainer: Grace\nLicense: MIT\nRequires-Python: >=3.9',
		)
		const pythonPyprojectToml = {
			data: parsePyprojectToml(
				'[project]\nname = "tides"\n[tool.poetry]\nauthors = []\nmaintainers = []',
			),
			source: 'pyproject.toml',
		}
		const pythonSetupPy = { data: await parseSetupPy('setup(name="tides")'), source: 'setup.py' }
		const pythonSetupCfg = { data: parseSetupCfg('[metadata]\nname = tides'), source: 'setup.cfg' }

		for (const manifest of [{ pythonPyprojectToml }, { pythonSetupPy }, { pythonSetupCfg }]) {
			expect(codemeta({ ...emptyContext, pythonPkgInfo, ...manifest }, {})).toMatchObject({
				author: [{ name: 'Ada' }],
				license: 'https://spdx.org/licenses/MIT',
				maintainer: [{ name: 'Grace' }],
				runtimePlatform: ['python >=3.9'],
			})
		}
	})

	it.each([
		['License-Expression: MIT OR Apache-2.0', 'MIT OR Apache-2.0', 'MIT OR Apache-2.0'],
		[
			'License: GPL-3.0-or-later',
			'https://spdx.org/licenses/GPL-3.0-or-later',
			'https://spdx.org/licenses/GPL-3.0-or-later',
		],
		['License: GPL', 'GPL', 'https://spdx.org/licenses/GPL-3.0-only'],
		['License: Copyright (c) 2026 Ada', undefined, 'https://spdx.org/licenses/GPL-3.0-only'],
		['License: Permission is hereby granted', undefined, 'https://spdx.org/licenses/GPL-3.0-only'],
		[
			'License: https://www.apache.org/licenses/LICENSE-2.0',
			'https://spdx.org/licenses/Apache-2.0',
			'https://spdx.org/licenses/GPL-3.0-only',
		],
	])('should resolve %j alone and beside a license file', (header, alone, besideFile) => {
		const context = { ...emptyContext, pythonPkgInfo: pkgInfoRecord(header) }
		const match = identifyLicense('https://spdx.org/licenses/GPL-3.0-only')
		const licenseFile = { data: { match, type: 'spdx' as const }, source: 'COPYING' }

		expect(codemeta(context, {}).license).toBe(alone)
		expect(codemeta({ ...context, licenseFile }, {}).license).toBe(besideFile)
	})

	// Fixture repository names: cspell:ignore deepin gmlr
	it.each([
		['gmlr-penn-multiplex-thinking', 'https://spdx.org/licenses/Apache-2.0'],
		['deepin-community-python-markdown', undefined],
	])('should only use the whole license text in %s if it is unchanged', async (name, expected) => {
		const { license } = await getFixtureCodemeta(name)
		expect(license).toBe(expected)
	})
})
