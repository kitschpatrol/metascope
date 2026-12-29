// CSpell:words appletvos appletvsimulator Blacktree bundleid createdby googleservice iphoneos iphonesimulator plists TVOS watchos watchsimulator webaddress xros yourcompany

/**
 * Source and parser for Apple `Info.plist` files.
 *
 * Handles three flavors of Info.plist:
 *
 * - Standard Apple app/framework bundles (CFBundle* keys)
 * - Alfred workflow plists (name, createdby, bundleid, etc.)
 * - TextMate bundle plists (name, contactName, contactEmailRot13, etc.)
 *
 * Uses the `plist` npm package to parse XML plist format.
 */

import is from '@sindresorhus/is'
import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { parse as parsePlist } from 'plist'
import { z } from 'zod'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'
import { nonEmptyString, optionalUrl, stringArray } from '../utilities/schema-primitives'

const COPYRIGHT_YEAR_REGEX = /(?:©|\(c\)|copyright)\s*(\d{4})/iv
const COPYRIGHT_HOLDER_REGEX = /(?:©|\(c\)|copyright)\s*\d{4}(?:\s*[\-–]\s*\d{4})?[\s,]*(.+)/iv
const ALL_RIGHTS_RESERVED_REGEX = /\.\s*all\s+rights\s+reserved\.?/iv
const TRAILING_PUNCTUATION_REGEX = /[.,;]+$/v
const PROCESSOR_ARCH_REGEX = /^(?:arm|x86|i386)/iv

// ─── Schema ─────────────────────────────────────────────────────────

const infoPlistSchema = z.object({
	/** Application category (humanized from UTI). */
	applicationCategory: nonEmptyString,
	/** Author / creator name. */
	author: nonEmptyString,
	/** Author email (decoded from ROT13 for TextMate bundles). */
	authorEmail: nonEmptyString,
	/** Copyright holder name. */
	copyrightHolder: nonEmptyString,
	/** Copyright year. */
	copyrightYear: nonEmptyString,
	/** Description / readme text. */
	description: nonEmptyString,
	/** Bundle identifier (e.g. "com.example.app"). */
	identifier: nonEmptyString,
	/** Display name of the app or bundle. */
	name: nonEmptyString,
	/** Inferred operating systems. */
	operatingSystems: stringArray,
	/** Processor architecture requirements (e.g. "armv7"). */
	processorRequirements: stringArray,
	/** Homepage URL. */
	url: optionalUrl,
	/** Version string. */
	version: nonEmptyString,
})

export type InfoPlist = z.infer<typeof infoPlistSchema>

export type XcodeInfoPlistData = OneOrMany<SourceRecord<InfoPlist>> | undefined

type PlistDict = Record<string, unknown>

// ─── Constants ──────────────────────────────────────────────────────

/** Xcode build variable pattern: $(VAR) or ${VAR}. */
const XCODE_VARIABLE_RE = /\$[\(\{][^\)\}]+[\)\}]/v

/** XML comment, including malformed ones with `--` inside. */
const XML_COMMENT_RE = /<!--[\s\S]*?-->/gv

/** Number or date element, whose value is never used here. */
const XML_NUMBER_OR_DATE_RE = /<(date|integer|real)>[^<]*<\/\1>/gv

/**
 * Bundle identifier left at a project template's default, e.g. the
 * `com.yourcompany.openFrameworks` in openFrameworks'
 * `openFrameworks-Info.plist`.
 */
const PLACEHOLDER_IDENTIFIER_RE = /^com\.yourcompany\./iv

/**
 * Plists whose names match `*-Info.plist` but don't describe a bundle, e.g.
 * Firebase's `GoogleService-Info.plist`.
 */
const NON_BUNDLE_PLIST_RE = /^googleservice-info\.plist$/iv

/**
 * Map DTPlatformName / CFBundleSupportedPlatforms values to human-readable OS
 * names.
 */
const PLATFORM_NAME_MAP: Record<string, string> = {
	appletvos: 'tvOS',
	appletvsimulator: 'tvOS',
	iphoneos: 'iOS',
	iphonesimulator: 'iOS',
	macosx: 'macOS',
	watchos: 'watchOS',
	watchsimulator: 'watchOS',
	xros: 'visionOS',
}

// ─── Core parser ────────────────────────────────────────────────────

/**
 * Parse an `Info.plist` content string into a structured object. Returns
 * undefined if the plist is malformed or not a dictionary.
 */
export function parse(content: string): InfoPlist | undefined {
	// Some real-world Info.plists trip xmldom (>=0.9): comments with `--`
	// inside, or leading whitespace/comments before the `<?xml ?>` declaration.
	// Others trip plist (>=6), which rejects the whole file over one malformed
	// number or date, like a build variable in an `<integer>`. Retry with
	// comments stripped, numbers and dates replaced, and leading whitespace
	// trimmed. None of those values are used, so nothing is lost.
	const data =
		tryParsePlist(content) ??
		tryParsePlist(
			content
				.replaceAll(XML_COMMENT_RE, '')
				.replaceAll(XML_NUMBER_OR_DATE_RE, '<integer>0</integer>')
				.trimStart(),
		)
	if (!data) {
		return undefined
	}

	const name =
		getString(data, 'CFBundleDisplayName') ??
		getString(data, 'CFBundleName') ??
		getString(data, 'name')

	const description = getString(data, 'description')

	const version =
		getString(data, 'CFBundleShortVersionString') ??
		getString(data, 'version') ??
		getString(data, 'CFBundleVersion')

	const bundleIdentifier = getString(data, 'CFBundleIdentifier') ?? getString(data, 'bundleid')
	const identifier =
		bundleIdentifier === undefined || PLACEHOLDER_IDENTIFIER_RE.test(bundleIdentifier)
			? undefined
			: bundleIdentifier

	const { copyrightHolder, copyrightYear } = parseCopyright(data)

	const authorName = getString(data, 'createdby') ?? getString(data, 'contactName')
	const authorEmailRot13 = getString(data, 'contactEmailRot13')
	const authorEmail = authorEmailRot13 === undefined ? undefined : rot13(authorEmailRot13)

	const url = getString(data, 'webaddress')

	const appCategory = parseAppCategory(data)

	return infoPlistSchema.parse({
		applicationCategory: appCategory,
		author: authorName,
		authorEmail,
		copyrightHolder,
		copyrightYear,
		description,
		identifier,
		name,
		operatingSystems: parseOperatingSystems(data),
		processorRequirements: parseProcessorRequirements(data),
		url,
		version,
	})
}

// ─── Helpers ────────────────────────────────────────────────────────

/**
 * Run `plist.parse` and return the result only if it is a plain-object dict.
 * Returns undefined on any throw or non-dict root.
 */
function tryParsePlist(content: string): PlistDict | undefined {
	try {
		const parsed = parsePlist(content)
		return is.plainObject(parsed) ? parsed : undefined
	} catch {
		return undefined
	}
}

/**
 * Get a string value from a plist dict, returning undefined for empty strings,
 * whitespace-only strings, and Xcode variable placeholders.
 */
function getString(data: PlistDict, key: string): string | undefined {
	const value = data[key]
	if (typeof value !== 'string') {
		return undefined
	}

	const trimmed = value.trim()
	if (trimmed.length === 0) {
		return undefined
	}

	return XCODE_VARIABLE_RE.test(trimmed) ? undefined : trimmed
}

/**
 * ROT13-decode a string (used by TextMate bundles for obfuscated emails).
 */
function rot13(value: string): string {
	return value.replaceAll(/[a-z]/giv, (c) => {
		const base = c <= 'Z' ? 65 : 97
		return String.fromCodePoint(((c.codePointAt(0)! - base + 13) % 26) + base)
	})
}

/**
 * Convert an Apple UTI application category to a human-readable string. e.g.
 * "public.app-category.developer-tools" → "Developer Tools"
 */
function humanizeCategory(uti: string): string {
	const PREFIX = 'public.app-category.'
	if (!uti.startsWith(PREFIX)) {
		return uti
	}

	const slug = uti.slice(PREFIX.length)
	return slug
		.split('-')
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(' ')
}

/**
 * Parse application category from LSApplicationCategoryType.
 */
function parseAppCategory(data: PlistDict): string | undefined {
	const category = getString(data, 'LSApplicationCategoryType')
	return category === undefined ? undefined : humanizeCategory(category)
}

/**
 * Parse copyright information from NSHumanReadableCopyright or
 * CFBundleGetInfoString.
 */
function parseCopyright(data: PlistDict): {
	copyrightHolder?: string
	copyrightYear?: string
} {
	const copyrightSource =
		getString(data, 'NSHumanReadableCopyright') ?? getString(data, 'CFBundleGetInfoString')
	if (copyrightSource === undefined) {
		return {}
	}

	// Extract year: look for 4-digit number (typically after ©)
	const yearMatch = COPYRIGHT_YEAR_REGEX.exec(copyrightSource)
	const copyrightYear = yearMatch?.[1]

	// Extract holder: text after the year and optional punctuation/whitespace
	// Common patterns: "Copyright © 2013 MICE Software. All rights reserved."
	const holderText = COPYRIGHT_HOLDER_REGEX.exec(copyrightSource)?.[1]
	let copyrightHolder: string | undefined
	if (holderText !== undefined) {
		// Clean up trailing "All rights reserved." and similar
		copyrightHolder = holderText
			.replace(ALL_RIGHTS_RESERVED_REGEX, '')
			.replace(TRAILING_PUNCTUATION_REGEX, '')
			.trim()
		if (copyrightHolder.length === 0) {
			copyrightHolder = undefined
		}
	}

	return { copyrightHolder, copyrightYear }
}

/**
 * Infer operating systems from various plist keys.
 */
function parseOperatingSystems(data: PlistDict): string[] {
	const results: string[] = []
	const seen = new Set<string>()

	function add(value: string) {
		if (seen.has(value)) {
			return
		}

		seen.add(value)
		results.push(value)
	}

	// Minimum OS versions (most specific — includes version number)
	const minMacOS = getString(data, 'LSMinimumSystemVersion')
	if (minMacOS !== undefined) {
		add(`macOS >= ${minMacOS}`)
	}

	const minIOS = getString(data, 'MinimumOSVersion')
	if (minIOS !== undefined) {
		add(`iOS >= ${minIOS}`)
	}

	// If we already emitted versioned strings, no need for bare platform names
	if (results.length > 0) {
		return results
	}

	// DTPlatformName
	const platformName = getString(data, 'DTPlatformName')
	if (platformName !== undefined) {
		const os = PLATFORM_NAME_MAP[platformName.toLowerCase()]
		if (os !== undefined) {
			add(os)
		}
	}

	// CFBundleSupportedPlatforms
	const supportedPlatforms = data.CFBundleSupportedPlatforms
	if (Array.isArray(supportedPlatforms)) {
		for (const p of supportedPlatforms) {
			if (typeof p !== 'string') {
				continue
			}

			const os = PLATFORM_NAME_MAP[p.toLowerCase()]
			if (os !== undefined) {
				add(os)
			}
		}
	}

	// LSRequiresIPhoneOS
	if (data.LSRequiresIPhoneOS === true && !seen.has('iOS')) {
		add('iOS')
	}

	return results
}

/**
 * Extract processor architecture requirements from
 * UIRequiredDeviceCapabilities.
 */
function parseProcessorRequirements(data: PlistDict): string[] {
	const capabilities = data.UIRequiredDeviceCapabilities
	if (!Array.isArray(capabilities)) {
		return []
	}

	const results: string[] = []
	for (const c of capabilities) {
		if (typeof c === 'string' && PROCESSOR_ARCH_REGEX.test(c)) {
			results.push(c)
		}
	}

	return results
}

// ─── Source ──────────────────────────────────────────────────────────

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
		const content = await readFile(resolve(context.options.path, input), 'utf8')
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
