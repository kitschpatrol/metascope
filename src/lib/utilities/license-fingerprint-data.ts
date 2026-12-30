import { gunzipSync } from 'node:zlib'
import fingerprintData from '../data/license-fingerprints.json' with { type: 'json' }

export type LicenseFingerprint = {
	/** Alternating dictionary indices and counts, in dictionary order. */
	bigrams: Uint32Array
	hash: string
	name: string
	osiApproved: boolean
	spdxId: string
	totalBigrams: number
	url: string | undefined
	wordSignature: number[]
}

export type FingerprintHeader = {
	dictionary: string[]
	// Some upstream entries omit URLs; JSON encodes missing tuple values as null.
	licenses: Array<[spdxId: string, name: string, url: unknown, osiApproved: boolean]>
}

type LicenseCorpus = {
	dictionary: Map<string, number>
	entries: LicenseFingerprint[]
}

let fingerprints: LicenseCorpus | undefined

/** Decode the bundled reference fingerprints once, when first needed. */
export function getLicenseFingerprints(): LicenseCorpus {
	fingerprints ??= decodeLicenseFingerprints(fingerprintData)
	return fingerprints
}

/** Decode the versioned build artifact; exported for generator verification. */
export function decodeLicenseFingerprints(data: { data: string; version: number }): LicenseCorpus {
	if (data.version !== 1) {
		throw new Error(`Unsupported license fingerprint version: ${data.version}`)
	}

	const buffer = gunzipSync(Buffer.from(data.data, 'base64'))
	const headerLength = buffer.readUInt32LE(0)
	const header = JSON.parse(buffer.toString('utf8', 4, 4 + headerLength)) as FingerprintHeader
	let offset = 4 + headerLength
	const readInteger = (): number => {
		let value = 0
		let multiplier = 1
		for (let index = 0; index < 5; index++) {
			const byte = buffer[offset++]
			if (byte === undefined) {
				throw new Error('Truncated license fingerprint data')
			}

			value += (byte % 128) * multiplier
			if (byte < 128) {
				return value
			}

			multiplier *= 128
		}

		throw new Error('Invalid license fingerprint integer')
	}

	const entries = header.licenses.map(([spdxId, name, url, osiApproved]) => {
		const hash = buffer.toString('hex', offset, offset + 32)
		offset += 32
		const totalBigrams = readInteger()
		const count = readInteger()
		const bigrams = new Uint32Array(count * 2)
		let dictionaryIndex = 0
		for (let index = 0; index < count; index++) {
			dictionaryIndex += readInteger()
			if (dictionaryIndex >= header.dictionary.length) {
				throw new Error('Invalid license fingerprint dictionary index')
			}

			bigrams[index * 2] = dictionaryIndex
			bigrams[index * 2 + 1] = readInteger()
		}

		const wordCount = readInteger()
		const wordSignature: number[] = []
		for (let index = 0; index < wordCount; index++) {
			wordSignature.push(buffer.readUInt32LE(offset))
			offset += 4
		}

		return {
			bigrams,
			hash,
			name,
			osiApproved,
			spdxId,
			totalBigrams,
			url: typeof url === 'string' ? url : undefined,
			wordSignature,
		}
	})
	if (offset !== buffer.length) {
		throw new Error('Invalid license fingerprint data length')
	}

	return {
		dictionary: new Map(header.dictionary.map((pair, index) => [pair, index])),
		entries,
	}
}
