import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Goreleaser } from '../parsers/go-goreleaser-yaml-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type GoGoreleaserYamlData = OneOrMany<SourceRecord<Goreleaser>> | undefined

export const goGoreleaserYamlSource = defineSource<'goGoreleaserYaml'>({
	async discover(context) {
		return getMatches(context.options, ['.goreleaser.yml', '.goreleaser.yaml'])
	},
	key: 'goGoreleaserYaml',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/go-goreleaser-yaml-parser'),
		])
		const data = parse(content)

		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
