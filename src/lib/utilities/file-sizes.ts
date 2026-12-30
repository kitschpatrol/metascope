import { stat } from 'node:fs/promises'

export type FileSizeCache = Map<string, number | Promise<number>>

async function readSize(file: string, cache?: FileSizeCache): Promise<number> {
	let size = 0
	try {
		const stats = await stat(file)
		size = stats.size
	} catch {
		// Missing or unreadable files still count toward the file count.
	}

	// Retain only the size once the read finishes.
	cache?.set(file, size)
	return size
}

/**
 * Sum working tree sizes in bounded batches. Concurrent sources can share
 * pending reads by absolute path. Repeated index entries still count once per
 * occurrence, including the stages of a merge conflict.
 */
export async function sumFileSizes(files: string[], cache?: FileSizeCache): Promise<number> {
	const batchSize = 100
	let total = 0
	for (let index = 0; index < files.length; index += batchSize) {
		const sizes: Array<Promise<number>> = []
		const batch = files.slice(index, index + batchSize)
		for (const file of batch) {
			let size = cache?.get(file)
			if (typeof size === 'number') {
				total += size
				continue
			}

			if (size === undefined) {
				size = readSize(file, cache)
				cache?.set(file, size)
			}

			sizes.push(size)
		}

		const values = await Promise.all(sizes)
		for (const size of values) {
			total += size
		}
	}

	return total
}
