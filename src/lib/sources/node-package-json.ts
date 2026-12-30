// eslint-disable-next-line depend/ban-dependencies
import type { NormalizedPackageJson } from 'read-pkg'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type NodePackageJsonData = OneOrMany<SourceRecord<NormalizedPackageJson>> | undefined

export const nodePackageJsonSource = defineSource<'nodePackageJson'>({
	async discover(context) {
		return getMatches(context.options, ['package.json'])
	},
	key: 'nodePackageJson',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/node-package-json-parser'),
		])
		return {
			data: parse(content),
			source: input,
		}
	},
	phase: 1,
})
