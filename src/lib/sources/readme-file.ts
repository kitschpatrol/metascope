import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Readme } from '../parsers/readme-file-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type ReadmeFileData = OneOrMany<SourceRecord<Readme>> | undefined

/** Pattern matching README filenames (case-insensitive, optional extension). */
export const readmePattern = /^readme(\.\w+)?$/iv

export const readmeFileSource = defineSource<'readmeFile'>({
	async discover(context) {
		return getMatches(context.options, ['README', 'README.*'])
	},
	key: 'readmeFile',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/readme-file-parser'),
		])
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
