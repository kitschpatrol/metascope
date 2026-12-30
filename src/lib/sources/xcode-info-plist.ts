// CSpell:words googleservice plists

import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { InfoPlist } from '../parsers/xcode-info-plist-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type XcodeInfoPlistData = OneOrMany<SourceRecord<InfoPlist>> | undefined

/**
 * Plists whose names match `*-Info.plist` but don't describe a bundle, e.g.
 * Firebase's `GoogleService-Info.plist`.
 */
const NON_BUNDLE_PLIST_RE = /^googleservice-info\.plist$/iv

export const xcodeInfoPlistSource = defineSource<'xcodeInfoPlist'>({
	async discover(context) {
		// Xcode keeps each target's plist in the target's folder, and older
		// templates prefix it with the target name (e.g. `MyApp/MyApp-Info.plist`)
		const matches = await getMatches(
			context.options,
			['Info.plist', '*-Info.plist', '*/Info.plist', '*/*-Info.plist'],
			['**/Info.plist', '**/*-Info.plist'],
		)
		return matches.filter((file) => !NON_BUNDLE_PLIST_RE.test(basename(file)))
	},
	key: 'xcodeInfoPlist',
	async parse(input, context) {
		const [content, { parse }] = await Promise.all([
			readFile(resolve(context.options.path, input), 'utf8'),
			import('../parsers/xcode-info-plist-parser'),
		])
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
