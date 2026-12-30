/**
 * License identification using Dice coefficient on bigrams.
 *
 * Compares license files against compact, precomputed SPDX fingerprints.
 * Similarity is separate from whether the normalized text matches exactly. The
 * original license texts are only needed when generating the corpus.
 *
 * Handles:
 *
 * - Canonical SPDX / vendor URLs embedded in pointer-style license files
 * - Standard license texts (MIT, BSD, Apache, etc.)
 * - GNU family licenses via header pattern matching (LGPL, AGPL)
 * - Markdown-formatted license files (strips headings, tables, links)
 * - YAML front matter stripping
 */

import type { LicenseFingerprint } from './license-fingerprint-data'
import licenseUrls from '../data/license-urls.json' with { type: 'json' }
import {
	computeLicenseWordSignature,
	countKnownBigrams,
	hashLicenseText,
	licenseDiceScore,
	licenseWordScore,
	normalizeLicenseText,
} from './license-fingerprint'
import { getLicenseFingerprints } from './license-fingerprint-data'

// ─── Types ──────────────────────────────────────────────────────────

export type LicenseMatch = {
	/**
	 * Character-bigram Dice similarity (0–1), not a probability. References use
	 * 1.
	 */
	confidence: number
	/** Full license name (e.g. "MIT License", "Apache License 2.0"). */
	name: string
	/** Whether the license is OSI approved. */
	osiApproved: boolean
	/** SPDX license identifier (e.g. "MIT", "Apache-2.0"). */
	spdxId: string
	/** SPDX license URL. */
	spdxUrl: string
	/**
	 * Exact normalized text, explicit reference, likely modified text, or an
	 * uncertain candidate.
	 */
	status: 'exact' | 'modified' | 'reference' | 'uncertain'
}

// ─── Constants ──────────────────────────────────────────────────────

const SPDX_BASE_URL = 'https://spdx.org/licenses/'

/** Leading `www.` subdomain. */
const WWW_PREFIX_REGEX = /^www\./v

/** Direct URLs resolved by the explicit `update-license-urls` content step. */
const directLicenseUrls = new Map(
	Object.entries(licenseUrls).map(([spdxId, entry]) => [spdxId, entry.url]),
)

/** Minimum similarity score to consider a match. */
const CONFIDENCE_THRESHOLD = 0.75

const REFERENCE_PREFIX_REGEX =
	/^(?:(?:this (?:work|software|project) is )?licensed under(?: the)?|see)\s*/v
const REFERENCE_SUFFIX_REGEX = /\s*for (?:the )?full text$/v

// Preserve the order of distinct templates for ties and keep supplements
// alongside the full template for URL and title hints.
function buildLicenseIndex() {
	const { dictionary, entries } = getLicenseFingerprints()
	const byId = Map.groupBy(entries, (entry) => entry.spdxId)
	const byHash = new Map<string, LicenseFingerprint>()
	for (const entry of entries) {
		const other = byHash.get(entry.hash)
		if (!other || preferSpdxId(other.spdxId, entry.spdxId) === entry.spdxId) {
			byHash.set(entry.hash, entry)
		}
	}

	const preferred = new Map<string, string>()
	for (const id of byId.keys()) {
		const stem = id.replace(SPDX_VARIANT_SUFFIX_REGEX, '')
		preferred.set(stem, preferSpdxId(preferred.get(stem) ?? id, id))
	}

	return { byHash, byId, dictionary, preferred }
}

let licenseIndex: ReturnType<typeof buildLicenseIndex> | undefined

function getLicenseIndex() {
	licenseIndex ??= buildLicenseIndex()
	return licenseIndex
}

// ─── Public API ─────────────────────────────────────────────────────

/**
 * Identify a reference license and report whether its normalized text matches
 * exactly. Fuzzy matches require at least 0.75 character similarity; URL and
 * GNU title fallbacks may score lower and are always uncertain. Returns
 * undefined when no candidate or explicit URL reference can be identified.
 */
export function identifyLicense(text: string): LicenseMatch | undefined {
	const normalized = normalizeInput(text)
	const hash = hashLicenseText(normalized)
	const { byHash, dictionary, preferred } = getLicenseIndex()
	const exact = byHash.get(hash)
	if (exact) {
		// A previous revision may only match a deprecated variant.
		const stem = exact.spdxId.replace(SPDX_VARIANT_SUFFIX_REGEX, '')
		return buildMatch(preferred.get(stem) ?? exact.spdxId, 1, 'exact')
	}

	// A URL is sufficient for a short, explicit pointer. It must not override
	// evidence of changed terms in a full license body.
	const reference = identifyByUrl(text)
	if (reference && isLicenseReference(text, reference)) {
		return reference
	}

	if (normalized.length < 2) {
		return undefined
	}

	const inputBigrams = countKnownBigrams(normalized, dictionary)
	const inputTotal = normalized.length - 1
	const candidates: Array<{ confidence: number; spdxId: string; wordSignature: number[] }> = []
	for (const entry of byHash.values()) {
		// Even a perfect overlap cannot contain more pairs than the shorter
		// text. Skip only templates that cannot reach the Dice threshold.
		const maximum =
			(2 * Math.min(inputTotal, entry.totalBigrams)) / (inputTotal + entry.totalBigrams)
		if (maximum < CONFIDENCE_THRESHOLD) {
			continue
		}

		const confidence = licenseDiceScore(inputBigrams, inputTotal, entry.bigrams, entry.totalBigrams)
		if (confidence >= CONFIDENCE_THRESHOLD) {
			candidates.push({ confidence, spdxId: entry.spdxId, wordSignature: entry.wordSignature })
		}
	}

	const inputWords = candidates.length === 0 ? [] : computeLicenseWordSignature(normalized)
	const ranked = collapseSpdxIdVariants(
		candidates
			.toSorted((a, b) => b.confidence - a.confidence)
			.slice(0, 8)
			.map((candidate) => {
				const wordScore = licenseWordScore(inputWords, candidate.wordSignature)
				return { ...candidate, rank: (candidate.confidence + wordScore) / 2, wordScore }
			})
			.toSorted((a, b) => b.rank - a.rank),
	)
	const best = ranked[0]
	if (best) {
		const margin = best.rank - (ranked[1]?.rank ?? 0)
		if (best.confidence >= 0.9 && best.wordScore >= 0.85 && margin >= 0.01) {
			return buildMatch(best.spdxId, best.confidence, 'modified')
		}
	}

	// Extended notices, translated text, and GNU supplements may score poorly
	// against a full template. Prefer their explicit hints over a weak lexical
	// guess, without treating a referenced license as confirmed.
	const hint = matchHint(reference?.spdxId ?? identifyByHeader(text), inputBigrams, inputTotal)
	if (hint) {
		return hint
	}

	return best === undefined ? undefined : buildMatch(best.spdxId, best.confidence, 'uncertain')
}

/**
 * Build an uncertain match for a hinted license, scored against its closest
 * fingerprint (the full template or a standalone supplement).
 */
function matchHint(
	spdxId: string | undefined,
	inputBigrams: Uint32Array,
	inputTotal: number,
): LicenseMatch | undefined {
	if (spdxId === undefined) {
		return undefined
	}

	const scores = getLicenseIndex()
		.byId.get(spdxId)
		?.map((entry) => licenseDiceScore(inputBigrams, inputTotal, entry.bigrams, entry.totalBigrams))
	return scores ? buildMatch(spdxId, Math.max(...scores), 'uncertain') : undefined
}

/** Accept explicit license pointers, excluding extra conditions and negations. */
function isLicenseReference(text: string, match: LicenseMatch): boolean {
	if (text.length > 500) {
		return false
	}

	const target = normalizeReferenceWords(text)
		.replace(REFERENCE_PREFIX_REGEX, '')
		.replace(REFERENCE_SUFFIX_REGEX, '')
		.trim()
	const compact = target.replaceAll(' ', '')
	return (
		compact === '' ||
		compact === normalizeReferenceWords(match.name).replaceAll(' ', '') ||
		compact === normalizeReferenceWords(match.spdxId).replaceAll(' ', '')
	)
}

function normalizeReferenceWords(value: string): string {
	return normalizeInput(value)
		.replaceAll(/[^\p{L}\p{N}\s]/gv, ' ')
		.replaceAll(/\blicense\b/gv, '')
		.replaceAll(/\s+/gv, ' ')
		.trim()
}

/**
 * Build a LicenseMatch for the given SPDX ID with the supplied confidence.
 */
function buildMatch(
	spdxId: string,
	confidence: number,
	status: LicenseMatch['status'],
): LicenseMatch {
	const entry = getLicenseIndex().byId.get(spdxId)?.[0]
	if (entry === undefined) {
		throw new Error(`Unknown SPDX license ID "${spdxId}"`)
	}

	return {
		confidence,
		name: entry.name,
		osiApproved: entry.osiApproved,
		spdxId,
		spdxUrl: getLicenseUrl(spdxId),
		status,
	}
}

/** Known SPDX IDs keyed by their lowercase form, for case-insensitive lookup. */
const canonicalSpdxIds = new Map(
	Object.keys(licenseUrls).map((spdxId) => [spdxId.toLowerCase(), spdxId]),
)

/**
 * Resolve a value to its canonical SPDX license identifier, matching
 * case-insensitively (e.g. "mit" → "MIT"). Returns undefined for anything that
 * isn't a single known SPDX ID, including license expressions and free text.
 */
export function toCanonicalSpdxId(value: string): string | undefined {
	return canonicalSpdxIds.get(value.trim().toLowerCase())
}

/**
 * Convert an SPDX license identifier to its canonical SPDX URL.
 */
export function spdxIdToUrl(spdxId: string): string {
	return `${SPDX_BASE_URL}${spdxId}`
}

/**
 * Resolve an audited HTTPS URL for an SPDX license ID from the checked-in URL
 * audit. Falls back to the stable SPDX registry URL for IDs missing from the
 * generated data.
 */
function getLicenseUrl(spdxId: string): string {
	const fallback = spdxIdToUrl(spdxId)
	return directLicenseUrls.get(spdxId) ?? fallback
}

// ─── Text normalization ─────────────────────────────────────────────

/**
 * Strip YAML front matter (--- delimited blocks at the start of a file).
 */
function stripFrontMatter(text: string): string {
	if (text.startsWith('---')) {
		const end = text.indexOf('---', 3)
		if (end !== -1) {
			return text.slice(end + 3)
		}
	}

	return text
}

/** Normalize file input using the same rules as the build-time corpus. */
function normalizeInput(text: string): string {
	return normalizeLicenseText(stripFrontMatter(text))
}

// ─── Header-based matching ──────────────────────────────────────────

/**
 * Title-based identification for GNU licenses whose SPDX templates embed
 * combined texts (e.g. LGPL-3.0-only = LGPL supplement + full GPL), making Dice
 * coefficient unreliable against real-world standalone files. Only checks the
 * first 500 characters to avoid matching references in unrelated license texts
 * (e.g. CeCILL-2.1 mentions AGPL in its body).
 */
const HEADER_PATTERNS: Array<{ pattern: RegExp; spdxId: string }> = [
	{ pattern: /gnu lesser general public license\s+version 3/iv, spdxId: 'LGPL-3.0-only' },
	{ pattern: /gnu lesser general public license\s+version 2\.1/iv, spdxId: 'LGPL-2.1-only' },
	{
		pattern: /gnu lesser general public license\s+version 2(?:\.0)?(?!\.\d)/iv,
		spdxId: 'LGPL-2.0-only',
	},
	{ pattern: /gnu affero general public license\s+version 3/iv, spdxId: 'AGPL-3.0-only' },
]

function identifyByHeader(text: string): string | undefined {
	const header = text.slice(0, 500)
	for (const { pattern, spdxId } of HEADER_PATTERNS) {
		if (pattern.test(header)) {
			return spdxId
		}
	}

	return undefined
}

// ─── URL-based matching ─────────────────────────────────────────────

/**
 * Extracts `http(s)://...` URLs from the raw text, stripping trailing
 * punctuation that commonly follows a URL in prose (`.`, `,`, `)`, `]`, etc.)
 * but is not part of the URL itself.
 */
const URL_REGEX = /https?:\/\/[^\s<>"'\)\]\}]+/giv

/** Trailing `/legalcode` or `/legalcode.<ext>` on Creative Commons URLs. */
const LEGALCODE_SUFFIX_REGEX = /\/legalcode(?:\.[a-z]+)?$/v

/** Trailing slashes. */
const TRAILING_SLASH_REGEX = /\/+$/v

/** Trailing prose punctuation after a URL extracted from text. */
const TRAILING_PUNCTUATION_REGEX = /[.,;:!?]+$/v

/**
 * Normalize a URL for comparison: lowercase host+path, drop scheme, strip
 * `www.`, strip trailing slashes, and strip trailing `/legalcode(.ext)?`
 * suffixes used by Creative Commons canonical URLs.
 */
function normalizeUrl(url: string | undefined): string | undefined {
	if (url === undefined || url === '') {
		return undefined
	}

	let parsed: URL
	try {
		parsed = new URL(url.trim())
	} catch {
		return undefined
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return undefined
	}

	const host = parsed.hostname.toLowerCase().replace(WWW_PREFIX_REGEX, '')
	let path = parsed.pathname.toLowerCase().replace(LEGALCODE_SUFFIX_REGEX, '')
	path = path.replace(TRAILING_SLASH_REGEX, '')
	return `${host}${path}`
}

/**
 * Rank an SPDX ID by how "current" its form is, higher is preferred. Used to
 * break ties when multiple IDs share a canonical URL.
 */
function scoreSpdxId(id: string): number {
	if (id.endsWith('+')) {
		return 0
	} // Deprecated `+` syntax

	if (id.endsWith('-only')) {
		return 3
	}

	if (id.endsWith('-or-later')) {
		return 2
	}

	return 1 // Bare version, e.g. `GPL-3.0` (also deprecated but still valid)
}

/**
 * When multiple SPDX IDs share a canonical URL (typically deprecated legacy
 * forms alongside current `-only` / `-or-later` variants), pick the current
 * non-deprecated form.
 */
function preferSpdxId(a: string, b: string): string {
	const sa = scoreSpdxId(a)
	const sb = scoreSpdxId(b)
	if (sa !== sb) {
		return sa > sb ? a : b
	}

	return a < b ? a : b
}

const SPDX_VARIANT_SUFFIX_REGEX = /(?:\+|-only|-or-later)$/v

/**
 * Merge ranked candidates that are variants of one license (`GPL-3.0`,
 * `GPL-3.0+`, `GPL-3.0-only`, `GPL-3.0-or-later`). Their templates can differ
 * by text revision alone, so a near-tie between them is not real ambiguity.
 * Each group keeps its best-ranked scores and the current form of the ID, the
 * same choice made for variants whose templates are identical.
 */
function collapseSpdxIdVariants<T extends { spdxId: string }>(ranked: T[]): T[] {
	const groups = new Map<string, T>()
	for (const candidate of ranked) {
		const stem = candidate.spdxId.replace(SPDX_VARIANT_SUFFIX_REGEX, '')
		const existing = groups.get(stem)
		if (existing) {
			existing.spdxId = preferSpdxId(existing.spdxId, candidate.spdxId)
		} else {
			groups.set(stem, { ...candidate })
		}
	}

	return groups.values().toArray()
}

/** Lazy index of normalized URL → preferred SPDX ID. */
let urlIndex: Map<string, string> | undefined

function getUrlIndex(): Map<string, string> {
	if (urlIndex) {
		return urlIndex
	}

	const index = new Map<string, string>()

	for (const { spdxId, url } of getLicenseFingerprints().entries) {
		// Always include the canonical spdx.org URL for every listed ID
		index.set(`spdx.org/licenses/${spdxId.toLowerCase()}`, spdxId)
		indexLicenseUrls(index, spdxId, url)
	}

	urlIndex = index
	return index
}

/**
 * Add every normalized form of a license's URLs to the index, keeping the
 * preferred SPDX ID when several IDs share a URL.
 */
function indexLicenseUrls(
	index: Map<string, string>,
	spdxId: string,
	upstreamUrl: string | undefined,
): void {
	// Match both the dependency's original upstream URL and the direct URL
	// metascope emits after canonicalizing it.
	const candidates = new Set([getLicenseUrl(spdxId), upstreamUrl])
	for (const candidate of candidates) {
		const normalized = normalizeUrl(candidate)
		if (normalized === undefined || normalized === '') {
			continue
		}

		const existing = index.get(normalized)
		index.set(normalized, existing === undefined ? spdxId : preferSpdxId(existing, spdxId))
	}
}

function identifyByUrl(text: string): LicenseMatch | undefined {
	const matches = text.match(URL_REGEX)
	if (!matches) {
		return undefined
	}

	const index = getUrlIndex()
	let found: string | undefined
	for (const raw of matches) {
		const cleaned = raw.replace(TRAILING_PUNCTUATION_REGEX, '')
		const normalized = normalizeUrl(cleaned)
		if (normalized === undefined || normalized === '') {
			continue
		}

		const spdxId = index.get(normalized)
		if (spdxId === undefined || spdxId === '') {
			continue
		}

		if (found !== undefined && found !== spdxId) {
			return undefined
		}

		found = spdxId
	}

	return found === undefined ? undefined : buildMatch(found, 1, 'reference')
}
