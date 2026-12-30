import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Metadata } from '../parsers/metadata-file-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type MetadataFileData = OneOrMany<SourceRecord<Metadata>> | undefined

/** Determine the format of a metadata file by its extension. */
function getFormat(file: string): 'json' | 'yaml' | undefined {
	if (file.endsWith('.json')) {
		return 'json'
	}

	return file.endsWith('.yaml') || file.endsWith('.yml') ? 'yaml' : undefined
}

export const metadataFileSource = defineSource<'metadataFile'>({
	async discover(context) {
		return getMatches(context.options, ['metadata.json', 'metadata.yaml', 'metadata.yml'])
	},
	key: 'metadataFile',
	async parse(input, context) {
		const format = getFormat(input)
		if (format === undefined) {
			return
		}

		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/metadata-file-parser'),
		])
		const data = parse(content, format)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
