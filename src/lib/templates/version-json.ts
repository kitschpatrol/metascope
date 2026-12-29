/* eslint-disable unicorn/no-null */
/* eslint-disable ts/no-restricted-types */

import { prerelease } from 'semver'
import type { MetadataContext, SourceName } from '../metadata-types'
import { defineTemplate } from '../metadata-types'
import { firstOf } from '../utilities/template-helpers'
import { codemetaJson as codemetaJsonTemplate } from './codemeta-json'

/**
 * Matches a PEP 440 version, including the spellings that Python tools
 * normalize, such as "1.0-beta.2" for "1.0b2".
 */
const PEP440_REGEX =
	/^v?(?:\d+!)?\d+(?:\.\d+)*(?<pre>[\-_.]?(?:alpha|a|beta|[bc]|preview|pre|rc)[\-_.]?\d*)?(?:-\d+|[\-_.]?(?:post|rev|r)[\-_.]?\d*)?(?<dev>[\-_.]?dev[\-_.]?\d*)?(?:\+[a-z\d]+(?:[\-_.][a-z\d]+)*)?$/iv

export type TemplateDataVersionJson = {
	/** ISO 8601 timestamp of when the template ran. */
	date: string
	/** "preview" when the package version is a prerelease. */
	deployment: 'main' | 'preview'
	git: {
		/** "HEAD" when detached. */
		branch: null | string
		commit: null | string
		commitDate: null | string
		tag: null | string
	}
	/** Null when no package manifest declares a name or version. */
	package: null | {
		name: null | string
		version: null | string
	}
}

/**
 * Sources that can supply a value for this template: git, and every source the
 * codemeta template reads a declared name or version from.
 */
export const versionJsonSources: SourceName[] = [
	'arduinoLibraryProperties',
	'cinderCinderblockXml',
	'codemetaJson',
	'gitStats',
	'goGoMod',
	'javaPomXml',
	'nodePackageJson',
	'obsidianPluginManifestJson',
	'openframeworksAddonConfigMk',
	'openframeworksInstallXml',
	'processingLibraryProperties',
	'publiccodeYaml',
	'pythonPkgInfo',
	'pythonPyprojectToml',
	'pythonSetupCfg',
	'pythonSetupPy',
	'rubyGemspec',
	'rustCargoToml',
	'xcodeInfoPlist',
]

/**
 * Convert missing values to null, including the empty strings that stand in for
 * a missing name or version in normalized package.json data.
 */
function toNullable(value: string | undefined): null | string {
	return value === undefined || value === '' ? null : value
}

/**
 * Whether a version was declared by a Python package, whose prerelease syntax
 * conflicts with semver. For example, "1.0.0-1" is a post-release in Python but
 * a prerelease in semver.
 */
function isPythonVersion(version: string, context: MetadataContext): boolean {
	const pyproject = firstOf(context.pythonPyprojectToml)?.data
	return [
		firstOf(context.pythonPkgInfo)?.data.version,
		firstOf(context.pythonSetupCfg)?.data.version,
		firstOf(context.pythonSetupPy)?.data.version,
		pyproject?.project?.version,
		pyproject?.tool?.poetry?.version,
	].includes(version)
}

/**
 * Whether a version is a prerelease by its ecosystem's rules. Python counts
 * development releases as prereleases. Invalid versions are not prereleases.
 */
function isPrerelease(version: string, context: MetadataContext): boolean {
	if (isPythonVersion(version, context)) {
		const groups = PEP440_REGEX.exec(version.trim())?.groups
		return groups?.pre !== undefined || groups?.dev !== undefined
	}

	return prerelease(version) !== null
}

/**
 * Build information for a deployed site's `version.json` file. Uses `null` for
 * missing values to ensure stable keys.
 */
export const versionJson = defineTemplate((context, templateData): TemplateDataVersionJson => {
	const codemeta = codemetaJsonTemplate(
		// Keep the name from falling back to the readme title or folder name
		{ ...context, fileStats: undefined, readmeFile: undefined },
		templateData,
	)
	const name = toNullable(codemeta.name)
	const version = toNullable(codemeta.version)

	const gitStats = firstOf(context.gitStats)?.data
	const commitDate = gitStats?.committerDateLast

	return {
		date: new Date().toISOString(),
		deployment: version !== null && isPrerelease(version, context) ? 'preview' : 'main',
		git: {
			branch: gitStats?.isDetached === true ? 'HEAD' : toNullable(gitStats?.branchCurrent),
			commit: toNullable(gitStats?.commitHashLast),
			commitDate: commitDate === undefined ? null : new Date(commitDate).toISOString(),
			tag: toNullable(gitStats?.tagNameNearest),
		},
		package: name === null && version === null ? null : { name, version },
	}
})
