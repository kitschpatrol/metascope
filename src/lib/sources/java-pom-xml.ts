import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { PomXml } from '../parsers/java-pom-xml-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type JavaPomXmlData = OneOrMany<SourceRecord<PomXml>> | undefined

export const javaPomXmlSource = defineSource<'javaPomXml'>({
	async discover(context) {
		return getMatches(context.options, ['pom.xml'])
	},
	key: 'javaPomXml',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/java-pom-xml-parser'),
		])
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
