import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Publiccode } from '../parsers/publiccode-yaml-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type PubliccodeYamlData = OneOrMany<SourceRecord<Publiccode>> | undefined

export const publiccodeYamlSource = defineSource<'publiccodeYaml'>({
	async discover(context) {
		return getMatches(context.options, ['publiccode.yml', 'publiccode.yaml'])
	},
	key: 'publiccodeYaml',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/publiccode-yaml-parser'),
		])
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
