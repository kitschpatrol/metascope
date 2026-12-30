import type { GitConfig } from 'pkg-types'
import type { OneOrMany, SourceRecord } from '../source'
import { getGitConfigs } from '../file-matching'
import { log } from '../log'
import { defineSource } from '../source'

type GitConfigInfo = GitConfig

export type GitConfigData = OneOrMany<SourceRecord<GitConfigInfo>> | undefined

export const gitConfigSource = defineSource<'gitConfig'>({
	async discover(context) {
		return getGitConfigs(context.options)
	},
	key: 'gitConfig',
	async parse(input) {
		log.debug('Extracting git config metadata...')
		const { readGitConfig } = await import('pkg-types')
		const config = await readGitConfig(input)
		return {
			data: { ...config },
			source: input,
		}
	},
	phase: 1,
})
