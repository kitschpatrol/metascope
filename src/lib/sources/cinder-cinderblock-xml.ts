import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { CinderCinderblock } from '../parsers/cinder-cinderblock-xml-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type CinderCinderblockXmlData = OneOrMany<SourceRecord<CinderCinderblock>> | undefined

export const cinderCinderblockXmlSource = defineSource<'cinderCinderblockXml'>({
	async discover(context) {
		return getMatches(context.options, ['cinderblock.xml'])
	},
	key: 'cinderCinderblockXml',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/cinder-cinderblock-xml-parser'),
		])
		const data = parse(content)

		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
