import { resolve } from 'node:path'
import type { Pbxproj } from '../parsers/xcode-project-pbxproj-parser'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

export type XcodeProjectPbxprojData = OneOrMany<SourceRecord<Pbxproj>> | undefined

export const xcodeProjectPbxprojSource = defineSource<'xcodeProjectPbxproj'>({
	async discover(context) {
		return getMatches(
			context.options,
			['*.xcodeproj/project.pbxproj'],
			['**/*.xcodeproj/project.pbxproj'],
		)
	},
	key: 'xcodeProjectPbxproj',
	async parse(input, context) {
		const { parse } = await import('../parsers/xcode-project-pbxproj-parser')
		const data = parse(resolve(context.options.path, input))
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
