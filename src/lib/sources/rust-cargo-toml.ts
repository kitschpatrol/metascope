import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { CargoToml } from '../parsers/rust-cargo-toml-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type RustCargoTomlData = OneOrMany<SourceRecord<CargoToml>> | undefined

export const rustCargoTomlSource = defineSource<'rustCargoToml'>({
	async discover(context) {
		return getMatches(context.options, ['Cargo.toml'])
	},
	key: 'rustCargoToml',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/rust-cargo-toml-parser'),
		])
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
