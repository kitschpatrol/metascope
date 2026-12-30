import licenses from 'spdx-license-list/full.js'
import { describe, expect, it } from 'vitest'
import { generateLicenseFingerprints } from '../scripts/generate-license-fingerprints'
import data from '../src/lib/data/license-fingerprints.json' with { type: 'json' }
import {
	computeLicenseBigrams,
	computeLicenseWordSignature,
	getLicenseSupplements,
	hashLicenseText,
	licenseWordScore,
	normalizeLicenseText,
} from '../src/lib/utilities/license-fingerprint'
import {
	decodeLicenseFingerprints,
	getLicenseFingerprints,
} from '../src/lib/utilities/license-fingerprint-data'

describe('generated license fingerprints', () => {
	it('is reproducible and up to date with the SPDX development dependency', () => {
		expect(generateLicenseFingerprints()).toEqual(data)
	})

	it('preserves every reference, exact hash, and bigram frequency in corpus order', () => {
		const references = Object.entries(licenses).map(([spdxId, entry]) => ({
			normalized: normalizeLicenseText(entry.licenseText),
			spdxId,
		}))
		const expected = [...references, ...getLicenseSupplements(references)]
		const { dictionary, entries: fingerprints } = getLicenseFingerprints()
		const pairs = dictionary.keys().toArray()
		expect(fingerprints.map((entry) => entry.spdxId)).toEqual(expected.map((entry) => entry.spdxId))
		for (const [index, fingerprint] of fingerprints.entries()) {
			const reference = licenses[fingerprint.spdxId]!
			const { normalized } = expected[index]!
			const bigrams = new Map<string, number>()
			for (let offset = 0; offset < fingerprint.bigrams.length; offset += 2) {
				const pair = pairs[fingerprint.bigrams[offset]!]!
				bigrams.set(pair, fingerprint.bigrams[offset + 1]!)
			}

			expect({ ...fingerprint, bigrams }).toEqual({
				bigrams: computeLicenseBigrams(normalized),
				hash: hashLicenseText(normalized),
				name: reference.name,
				osiApproved: reference.osiApproved,
				spdxId: fingerprint.spdxId,
				totalBigrams: normalized.length - 1,
				url: reference.url,
				wordSignature: computeLicenseWordSignature(normalized),
			})
		}
	})

	it('adds standalone supplements for templates that embed another license', () => {
		const supplements = getLicenseFingerprints().entries.slice(Object.keys(licenses).length)
		expect(supplements.map((entry) => entry.spdxId).toSorted()).toEqual([
			'LGPL-3.0',
			'LGPL-3.0+',
			'LGPL-3.0-only',
			'LGPL-3.0-or-later',
			'NPL-1.1',
		])
	})

	it('rejects unsupported data formats', () => {
		expect(() => decodeLicenseFingerprints({ ...data, version: 2 })).toThrow(
			'Unsupported license fingerprint version',
		)
	})
})

describe('license word signatures', () => {
	it('counts shared hashes only within the first 64 distinct hashes of the union', () => {
		const left = Array.from({ length: 64 }, (_, index) => index * 2)
		const right = Array.from({ length: 64 }, (_, index) => index * 3)
		const union = [...new Set([...left, ...right])].toSorted((a, b) => a - b).slice(0, 64)
		const shared = union.filter((value) => left.includes(value) && right.includes(value))
		const fraction = shared.length / union.length
		expect(licenseWordScore(left, right)).toBe((2 * fraction) / (1 + fraction))
		expect(licenseWordScore(right, left)).toBe(licenseWordScore(left, right))
	})

	it('handles short and empty signatures', () => {
		expect(licenseWordScore([], [])).toBe(0)
		expect(licenseWordScore([], [1])).toBe(0)
		expect(licenseWordScore([2], [1, 2, 3])).toBe(0.5)
		expect(licenseWordScore([0, 1], [0, 1])).toBe(1)
	})
})
