import path, { dirname, resolve } from 'node:path'
import picomatch from 'picomatch'
import type { OneOrMany, SourceRecord } from '../source'
import { cacheWorkspaceTrees, getTree, getWorkspaces } from '../file-matching'
import { log } from '../log'
import { defineSource } from '../source'
import { sumFileSizes } from '../utilities/file-sizes'

// Preserve the ** pattern's exclusion of dotfiles and hidden directories.
const isVisible = picomatch('**', { nocase: true })

export type FileStats = {
	/** Name of repo folder, possibly useful as a name fallback */
	folderName?: string
	/** Total number of directories (recursive). */
	totalDirectoryCount?: number
	/** Total number of files (recursive). */
	totalFileCount?: number
	/** Total size of all files in bytes. */
	totalSizeBytes?: number
}

export type FileStatsData = OneOrMany<SourceRecord<FileStats>> | undefined

export const fileStatsSource = defineSource<'fileStats'>({
	// eslint-disable-next-line ts/require-await
	async discover(context) {
		const { matchCache, path: root, workspaces } = context.options
		const directories = getWorkspaces(root, workspaces, matchCache)
		if (matchCache && directories.length > 0) {
			context.fileSizes ??= new Map()
		}

		return [root, ...directories]
	},
	key: 'fileStats',
	async parse(input, context) {
		log.debug('Extracting file statistics metadata...')

		// Counts and byte totals don't need getMatches' depth and name sort.
		const { matchCache, respectIgnored = true } = context.options
		const tree = await getTree(input, respectIgnored, matchCache)
		if (matchCache && input === context.options.path) {
			cacheWorkspaceTrees(input, tree, respectIgnored, matchCache)
		}

		const files: string[] = []
		const uniqueDirectories = new Set<string>()
		for (const entry of tree) {
			if (!isVisible(entry)) {
				continue
			}

			const file = resolve(input, entry)
			files.push(file)
			const directory = dirname(file)
			if (directory !== input) {
				uniqueDirectories.add(directory)
			}
		}

		return {
			data: {
				folderName: input.split(path.sep).at(-1),
				totalDirectoryCount: uniqueDirectories.size,
				totalFileCount: files.length,
				totalSizeBytes: await sumFileSizes(files, context.fileSizes),
			},
			source: input,
		}
	},
	phase: 1,
})
