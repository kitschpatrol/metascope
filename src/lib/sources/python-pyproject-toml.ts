import type { PyprojectData } from 'read-pyproject'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type PythonPyprojectTomlData = OneOrMany<SourceRecord<PyprojectData>> | undefined

export const pythonPyprojectTomlSource = defineSource<'pythonPyprojectToml'>({
	async discover(context) {
		return getMatches(context.options, ['pyproject.toml'])
	},
	key: 'pythonPyprojectToml',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/python-pyproject-toml-parser'),
		])
		return { data: parse(content), source: input }
	},
	phase: 1,
})
