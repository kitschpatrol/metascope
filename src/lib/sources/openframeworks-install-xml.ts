import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { OpenframeworksInstallXml } from '../parsers/openframeworks-install-xml-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type OpenframeworksInstallXmlData =
	OneOrMany<SourceRecord<OpenframeworksInstallXml>> | undefined

export const openframeworksInstallXmlSource = defineSource<'openframeworksInstallXml'>({
	async discover(context) {
		return getMatches(context.options, ['install.xml'])
	},
	key: 'openframeworksInstallXml',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/openframeworks-install-xml-parser'),
		])
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
