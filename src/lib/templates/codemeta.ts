/* eslint-disable unicorn/no-immediate-mutation */
/* eslint-disable unicorn/prefer-single-call */
/* eslint-disable complexity */
/* eslint-disable ts/naming-convention */

/**
 * CodeMeta 4.0 JSON-LD template.
 *
 * Generates a valid codemeta.json (https://codemeta.github.io/) by cascading
 * data from all available metascope sources.
 *
 * ## Cascade strategy
 *
 * For **ecosystem-derived fields** (name, version, description, author,
 * license, dependencies, keywords, …) the ecosystem manifest is canonical. This
 * keeps the output fresh when e.g. a new dependency is added to package.json,
 * and makes the round-trip stable: generate → save as codemeta.json →
 * regenerate → identical output. For people, ecosystem membership, order, and
 * existing fields take precedence, while matching codemeta.json records fill
 * missing fields within each role. Identifiers and emails take priority over
 * unambiguous normalized names; conflicting identities are kept separate.
 * Runtime dependencies from manifests that aren't package managers
 * (cinderblock.xml, openFrameworks addons, Arduino, publiccode.yml) don't list
 * the host platform, so codemeta.json softwareRequirements are merged in after
 * them.
 *
 * For **codemeta-specific fields** that only exist in codemeta.json
 * (developmentStatus, funding, buildInstructions, …) the existing codemeta.json
 * is the source of truth.
 *
 * CodeMeta 4.0 has no term for development dependencies, so the ones in
 * manifests are left out. If no manifest lists any, the `softwareSuggestions`
 * of an older codemeta.json become `relatedSoftware`. The `codemetaJson`
 * template still lists either of them as `softwareSuggestions`.
 *
 * The GitHub-oriented metadata.json format supplies descriptions, homepages,
 * keywords, and repository URLs as additional sources in the cascade.
 *
 * ## Software type inference
 *
 * Set `INFER_TARGET_PRODUCT` to `true` to enable heuristic inference of
 * `targetProduct` from available signals (bin field, browser field, etc.).
 */

import is from '@sindresorhus/is'
import { basename, relative } from 'node:path'
import type { MetadataContext, SourceName } from '../metadata-types'
import type { CodeMetaJsonDependency, CodeMetaJsonPersonOrOrg } from '../sources/codemeta-json'
import type { CodemetaDependencyLd, CodemetaPersonOrOrgLd } from '../utilities/codemeta-helpers'
import { defineTemplate } from '../metadata-types'
import {
	addCodemetaDependencyAuthors,
	deduplicateDependencies,
	deduplicatePersonsOrOrgs,
	isProprietaryLicenseSentinel,
	mergeCodemetaDependencies,
	resolvePersonsOrOrgs,
	toDependencyLd,
	toNodeLd,
	toNodesOrStringsLd,
	toPersonOrOrgLd,
	toSpdxLicenseUrl,
} from '../utilities/codemeta-helpers'
import { getRepositoryUrlFromConfig } from '../utilities/git-remote'
import { identifyLicense, toCanonicalSpdxId } from '../utilities/license-identification'
import {
	collectArrayField,
	collectField,
	firstOf,
	nonEmpty,
	splitCommaSeparated,
	stripUndefined,
} from '../utilities/template-helpers'

// ─── Feature flags ──────────────────────────────────────────────────

/**
 * Enable heuristic inference of `targetProduct` based on available signals.
 * When false, `targetProduct` is omitted from the output.
 */
const INFER_TARGET_PRODUCT = false as const

const PEP508_NAME_REGEX = /^[\w.\-]+/v
const PEP508_EXTRA_REGEX = /;.*\bextra\s*==/v
const PERSON_LIST_ENTRY_REGEX = /(?:"[^"]*"|[^",])+/gv
const EMAIL_REGEX = /^[^\s@]+@\S+$/v
const NAME_AND_EMAIL_REGEX = /^(?<name>[^<]*)<(?<email>[^>@]+@[^>]+)>/v
const LICENSE_TEXT_REGEX = /\n|^(?:copyright|permission is hereby granted)\b/iv
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/v
const DATETIME_DATE_REGEX = /^(\d{4}-\d{2}-\d{2})T/v
const LEADING_GIT_PLUS_REGEX = /^git\+/v
const PARENT_DIRECTORY_REGEX = /^\.\.(?:\/|$)/v
const TRAILING_DOT_GIT_REGEX = /\.git$/v

// ─── Template ───────────────────────────────────────────────────────

export type TemplateDataCodemeta = ReturnType<typeof codemeta>

/**
 * Sources that can affect this template's output.
 */
export const codemetaSources: SourceName[] = [
	'arduinoLibraryProperties',
	'cinderCinderblockXml',
	'codemetaJson',
	'codeStats',
	'fileStats',
	'gitConfig',
	'github',
	'gitStats',
	'goGoMod',
	'javaPomXml',
	'licenseFile',
	'metadataFile',
	'metascope',
	'nodeNpmRegistry',
	'nodePackageJson',
	'obsidianPluginManifestJson',
	'openframeworksAddonConfigMk',
	'openframeworksInstallXml',
	'processingLibraryProperties',
	'publiccodeYaml',
	'pythonPkgInfo',
	'pythonPypiRegistry',
	'pythonPyprojectToml',
	'pythonSetupCfg',
	'pythonSetupPy',
	'readmeFile',
	'rubyGemspec',
	'rustCargoToml',
	'xcodeInfoPlist',
]

export const codemeta = defineTemplate(
	({
		arduinoLibraryProperties,
		cinderCinderblockXml,
		codemetaJson: codemetaRaw,
		codeStats,
		fileStats,
		gitConfig,
		github: githubRaw,
		gitStats: gitRaw,
		goGoMod,
		javaPomXml,
		licenseFile,
		metadataFile,
		metascope,
		nodeNpmRegistry: npmRaw,
		nodePackageJson,
		obsidianPluginManifestJson,
		openframeworksAddonConfigMk,
		openframeworksInstallXml,
		processingLibraryProperties,
		publiccodeYaml,
		pythonPkgInfo,
		pythonPypiRegistry: pypiRaw,
		pythonPyprojectToml,
		pythonSetupCfg,
		pythonSetupPy,
		readmeFile,
		rubyGemspec,
		rustCargoToml,
		xcodeInfoPlist,
	}) => {
		// ── Extract first record from OneOrMany sources ──────────────

		const cm = firstOf(codemetaRaw)
		const metadata = firstOf(metadataFile)?.data
		const github = firstOf(githubRaw)
		const git = firstOf(gitRaw)
		const npm = firstOf(npmRaw)
		const pypi = firstOf(pypiRaw)
		const package_ = firstOf(nodePackageJson)
		const pyproject = firstOf(pythonPyprojectToml)
		const setupPy = firstOf(pythonSetupPy)
		const setupConfig = firstOf(pythonSetupCfg)
		const pkgInfo = firstOf(pythonPkgInfo)
		const cargo = firstOf(rustCargoToml)
		const gem = firstOf(rubyGemspec)
		const pom = firstOf(javaPomXml)
		const goMod = firstOf(goGoMod)
		const arduino = firstOf(arduinoLibraryProperties)
		const processing = firstOf(processingLibraryProperties)
		const ofAddon = firstOf(openframeworksAddonConfigMk)
		const ofInstall = firstOf(openframeworksInstallXml)
		const cinder = firstOf(cinderCinderblockXml)
		const xcode = firstOf(xcodeInfoPlist)
		const obsidian = firstOf(obsidianPluginManifestJson)
		const publiccode = firstOf(publiccodeYaml)
		const loc = firstOf(codeStats)
		const readmeFileFirst = firstOf(readmeFile)
		const fileStatsFirst = firstOf(fileStats)

		// ── Identity ────────────────────────────────────────────────

		const poetry = pyproject?.data.tool?.poetry

		// Normalized package.json data has empty strings for a missing name or version
		const packageName = package_?.data.name === '' ? undefined : package_?.data.name
		const packageVersion = package_?.data.version === '' ? undefined : package_?.data.version

		const name =
			packageName ??
			pyproject?.data.project?.name ??
			poetry?.name ??
			setupPy?.data.name ??
			setupConfig?.data.name ??
			pkgInfo?.data.name ??
			cargo?.data.name ??
			gem?.data.name ??
			pom?.data.name ??
			goMod?.data.module ??
			arduino?.data.name ??
			processing?.data.name ??
			ofAddon?.data.name ??
			ofInstall?.data.name ??
			cinder?.data.name ??
			xcode?.data.name ??
			obsidian?.data.name ??
			publiccode?.data.name ??
			cm?.data.name ??
			readmeFileFirst?.data.name ??
			fileStatsFirst?.data.folderName

		const description =
			package_?.data.description ??
			pyproject?.data.project?.description ??
			poetry?.description ??
			setupPy?.data.description ??
			setupConfig?.data.description ??
			pkgInfo?.data.summary ??
			cargo?.data.description ??
			gem?.data.summary ??
			pom?.data.description ??
			arduino?.data.sentence ??
			processing?.data.sentence ??
			ofAddon?.data.description ??
			ofInstall?.data.description ??
			cinder?.data.summary ??
			xcode?.data.description ??
			obsidian?.data.description ??
			publiccode?.data.description?.shortDescription ??
			cm?.data.description ??
			metadata?.description ??
			github?.data.description

		const version =
			packageVersion ??
			pyproject?.data.project?.version ??
			poetry?.version ??
			setupPy?.data.version ??
			setupConfig?.data.version ??
			pkgInfo?.data.version ??
			cargo?.data.version ??
			gem?.data.version ??
			pom?.data.version ??
			arduino?.data.version ??
			processing?.data.prettyVersion ??
			ofInstall?.data.version ??
			cinder?.data.version ??
			xcode?.data.version ??
			obsidian?.data.version ??
			publiccode?.data.softwareVersion ??
			cm?.data.version ??
			cm?.data.softwareVersion

		const identifier =
			pom?.data.identifier ??
			cinder?.data.id ??
			obsidian?.data.id ??
			xcode?.data.identifier ??
			packageName ?? // Also has identifier value, but that has the version suffix
			cm?.data.identifier

		// ── Author ──────────────────────────────────────────────────

		const ecosystemAuthors: Array<CodemetaPersonOrOrgLd | undefined> = [
			// Node package.json
			...(package_?.data.author
				? [
						toPersonOrOrgLd({
							email: package_.data.author.email,
							name: package_.data.author.name,
							url: package_.data.author.url,
						}),
					]
				: []),

			// Python pyproject.toml
			...(pyproject?.data.project?.authors ?? []).map((a) =>
				toPersonOrOrgLd(is.plainObject(a) ? { email: a.email, name: a.name } : { name: a }),
			),
			...(poetry?.authors ?? []).map((a) => toPersonOrOrgLd(parsePerson(a))),

			// Python setup.py / setup.cfg
			...(setupPy?.data.author === undefined || setupPy.data.author === ''
				? []
				: [toPersonOrOrgLd({ email: setupPy.data.author_email, name: setupPy.data.author })]),
			...(setupConfig?.data.author === undefined || setupConfig.data.author === ''
				? []
				: [
						toPersonOrOrgLd({
							email: setupConfig.data.author_email,
							name: setupConfig.data.author,
						}),
					]),

			// Python PKG-INFO, if the manifests it is generated from don't name the authors
			...((pyproject?.data.project?.authors ?? []).length > 0 ||
			(poetry?.authors ?? []).length > 0 ||
			setupPy?.data.author !== undefined ||
			setupConfig?.data.author !== undefined
				? []
				: pkgInfoPersons(pkgInfo?.data.author, pkgInfo?.data.author_email)),

			// Rust Cargo.toml
			...(cargo?.data.authors ?? []).map((a) => toPersonOrOrgLd({ email: a.email, name: a.name })),

			// Ruby gemspec (authors + email paired by index)
			...gemspecAuthors(gem),

			// Java POM developers
			...(pom?.data.developers ?? []).map((d) =>
				toPersonOrOrgLd({ affiliation: d.organization, email: d.email, name: d.name, url: d.url }),
			),

			// Arduino
			...(arduino?.data.authors ?? []).map((a) =>
				toPersonOrOrgLd({ email: a.email, name: a.name }),
			),

			// Processing
			...(processing?.data.authors ?? []).map((a) => toPersonOrOrgLd({ name: a.name, url: a.url })),

			// OpenFrameworks
			...(ofAddon?.data.author === undefined || ofAddon.data.author === ''
				? []
				: [toPersonOrOrgLd({ name: ofAddon.data.author })]),
			...(ofInstall?.data.author === undefined || ofInstall.data.author === ''
				? []
				: [toPersonOrOrgLd({ name: ofInstall.data.author })]),

			// Cinder
			...(cinder?.data.author ?? []).map((a) => toPersonOrOrgLd({ name: a })),

			// Xcode
			...(xcode?.data.author === undefined || xcode.data.author === ''
				? []
				: [toPersonOrOrgLd({ email: xcode.data.authorEmail, name: xcode.data.author })]),

			// Obsidian
			...(obsidian?.data.author === undefined || obsidian.data.author === ''
				? []
				: [toPersonOrOrgLd({ name: obsidian.data.author, url: obsidian.data.authorUrl })]),

			// Publiccode.yml contacts
			...(publiccode?.data.contacts ?? []).map((c) =>
				toPersonOrOrgLd({ affiliation: c.affiliation, email: c.email, name: c.name }),
			),
		]

		const cmAuthors = codemetaPersonsOrOrgsToLd(cm?.data.author)

		const author = resolvePersonsOrOrgs(ecosystemAuthors, cmAuthors)

		// ── Contributor ─────────────────────────────────────────────

		const ecosystemContributors: Array<CodemetaPersonOrOrgLd | undefined> = [
			// Node package.json contributors
			...collectArrayField(nodePackageJson, (d) =>
				d.contributors?.map((c) =>
					toPersonOrOrgLd(
						is.plainObject(c) ? { email: c.email, name: c.name, url: c.url } : { name: c },
					),
				),
			),

			// Java POM contributors
			...(pom?.data.contributors ?? []).map((c) =>
				toPersonOrOrgLd({ affiliation: c.organization, email: c.email, name: c.name, url: c.url }),
			),
		]

		const cmContributors = codemetaPersonsOrOrgsToLd(cm?.data.contributor)

		const contributor = resolvePersonsOrOrgs(ecosystemContributors, cmContributors)

		// ── Maintainer ──────────────────────────────────────────────

		const ecosystemMaintainers: Array<CodemetaPersonOrOrgLd | undefined> = [
			// Node package.json maintainers
			...collectArrayField(nodePackageJson, (d) =>
				d.maintainers?.map((c) =>
					toPersonOrOrgLd(
						is.plainObject(c) ? { email: c.email, name: c.name, url: c.url } : { name: c },
					),
				),
			),
			...(pyproject?.data.project?.maintainers ?? []).map((m) =>
				toPersonOrOrgLd(is.plainObject(m) ? { email: m.email, name: m.name } : { name: m }),
			),
			...(poetry?.maintainers ?? []).map((m) => toPersonOrOrgLd(parsePerson(m))),
			...(setupPy?.data.maintainer === undefined || setupPy.data.maintainer === ''
				? []
				: [
						toPersonOrOrgLd({
							email: setupPy.data.maintainer_email,
							name: setupPy.data.maintainer,
						}),
					]),
			...(setupConfig?.data.maintainer === undefined || setupConfig.data.maintainer === ''
				? []
				: [
						toPersonOrOrgLd({
							email: setupConfig.data.maintainer_email,
							name: setupConfig.data.maintainer,
						}),
					]),
			...((pyproject?.data.project?.maintainers ?? []).length > 0 ||
			(poetry?.maintainers ?? []).length > 0 ||
			setupPy?.data.maintainer !== undefined ||
			setupConfig?.data.maintainer !== undefined
				? []
				: pkgInfoPersons(pkgInfo?.data.maintainer, pkgInfo?.data.maintainer_email)),
			...(arduino?.data.maintainer
				? [
						toPersonOrOrgLd({
							email: arduino.data.maintainer.email,
							name: arduino.data.maintainer.name,
						}),
					]
				: []),
		]

		const cmMaintainers = codemetaPersonsOrOrgsToLd(cm?.data.maintainer)

		const maintainer = resolvePersonsOrOrgs(ecosystemMaintainers, cmMaintainers)

		// ── Copyright holder ────────────────────────────────────────

		const ecosystemCopyrightHolders: Array<CodemetaPersonOrOrgLd | undefined> = [
			...(publiccode?.data.mainCopyrightOwner === undefined ||
			publiccode.data.mainCopyrightOwner === ''
				? []
				: [toPersonOrOrgLd({ name: publiccode.data.mainCopyrightOwner })]),
			...(xcode?.data.copyrightHolder === undefined || xcode.data.copyrightHolder === ''
				? []
				: [toPersonOrOrgLd({ name: xcode.data.copyrightHolder })]),
		]

		const cmCopyrightHolders = codemetaPersonsOrOrgsToLd(cm?.data.copyrightHolder)

		const copyrightHolder = resolvePersonsOrOrgs(ecosystemCopyrightHolders, cmCopyrightHolders)

		// ── Funder ──────────────────────────────────────────────────

		const funder = resolvePersonsOrOrgs([], codemetaPersonsOrOrgsToLd(cm?.data.funder))

		// ── Code ────────────────────────────────────────────────────

		// GitHub data is looked up from the git remote, so the remote comes right
		// after it to keep offline output in line with online output
		const codeRepository =
			github?.data.url ??
			getRepositoryUrlFromConfig(firstOf(gitConfig)?.data.remote) ??
			cargo?.data.repository ??
			pom?.data.scmUrl ??
			goMod?.data.repository_url ??
			publiccode?.data.url ??
			arduino?.data.repository ??
			cinder?.data.git ??
			cm?.data.codeRepository ??
			repositoryUrlFromPackageJson(package_?.data.repository) ??
			caseInsensitiveLookup(pyproject?.data.project?.urls, 'repository') ??
			poetry?.repository ??
			metadata?.repository

		const programmingLanguage =
			nonEmpty(
				deduplicateStrings([
					...(github?.data.primaryLanguage === undefined || github.data.primaryLanguage === ''
						? []
						: [github.data.primaryLanguage]),
					...(cm?.data.programmingLanguage ?? []),
				]),
			) ??
			nonEmpty(Object.keys(github?.data.languages ?? {})) ??
			loc?.data.total?.languages.slice(0, 1)

		const runtimePlatform = nonEmpty(
			deduplicateStrings([
				...Object.keys(package_?.data.engines ?? {}),
				...(goMod?.data.go_version === undefined || goMod.data.go_version === ''
					? []
					: [`go ${goMod.data.go_version}`]),
				...(cargo?.data.rustVersion === undefined || cargo.data.rustVersion === ''
					? []
					: [`rust ${cargo.data.rustVersion}`]),
				...(pyproject?.data.project?.requiresPython === undefined ||
				pyproject.data.project.requiresPython === ''
					? []
					: [`python ${pyproject.data.project.requiresPython}`]),
				...(setupPy?.data.python_requires === undefined || setupPy.data.python_requires === ''
					? []
					: [`python ${setupPy.data.python_requires}`]),
				...(setupConfig?.data.python_requires === undefined
					? []
					: [`python ${setupConfig.data.python_requires}`]),
				// PKG-INFO repeats the versions above, sometimes in another spelling
				...(pkgInfo?.data.requires_python === undefined ||
				pyproject?.data.project?.requiresPython !== undefined ||
				setupPy?.data.python_requires !== undefined ||
				setupConfig?.data.python_requires !== undefined
					? []
					: [`python ${pkgInfo.data.requires_python}`]),
				...(gem?.data.required_ruby_version === undefined || gem.data.required_ruby_version === ''
					? []
					: [`ruby ${gem.data.required_ruby_version}`]),
				...(pom?.data.javaVersion === undefined || pom.data.javaVersion === ''
					? []
					: [`java ${pom.data.javaVersion}`]),
				...(cm?.data.runtimePlatform ?? []),
			]),
		)

		// ── Application ─────────────────────────────────────────────

		const operatingSystem = nonEmpty(
			deduplicateStrings([
				...(cm?.data.operatingSystem ?? []),
				...(publiccode?.data.platforms ?? []),
				...(ofInstall?.data.operatingSystems ?? []),
				...(cinder?.data.supports ?? []),
				...(xcode?.data.operatingSystems ?? []),
			]),
		)

		const appCategory =
			cm?.data.applicationCategory ??
			xcode?.data.applicationCategory ??
			arduino?.data.category ??
			publiccode?.data.softwareType

		const appSubCategory = cm?.data.applicationSubCategory

		// ── Dependencies ────────────────────────────────────────────

		const runtimeDependencies = collectRuntimeDependencies({
			arduino,
			cargo,
			cinder,
			goGoMod,
			javaPomXml,
			nodePackageJson,
			ofAddon,
			ofInstall,
			pkgInfo,
			publiccode,
			pyproject,
			rubyGemspec,
			setupCfg: setupConfig,
			setupPy,
		})

		const codemetaRequirements = (cm?.data.softwareRequirements ?? []).map((d) =>
			codemetaDependencyToLd(d),
		)

		// Package manager manifests list every dependency, so they replace
		// codemeta.json entries, keeping only the authors they can't declare.
		// Other manifests leave out the host platform (e.g. Cinder itself for a
		// cinderblock.xml) and often list only ids, so codemeta.json entries
		// enrich matching dependencies and the rest are appended.
		const { fromOtherManifests, fromPackageManager } = runtimeDependencies
		const softwareRequirements = deduplicateDependencies(
			fromPackageManager.length > 0
				? addCodemetaDependencyAuthors(
						[...fromPackageManager, ...fromOtherManifests],
						codemetaRequirements,
					)
				: mergeCodemetaDependencies(fromOtherManifests, codemetaRequirements),
		)

		// CodeMeta 4.0 removed softwareSuggestions. A manifest remains the record of
		// its development dependencies, but without one an older codemeta.json may
		// be the only place that lists them, so they become related software.
		const hasDevelopmentDependencies =
			collectDevelopmentDependencies({ javaPomXml, nodePackageJson, rubyGemspec, rustCargoToml })
				.length > 0
		const formerSuggestions = hasDevelopmentDependencies ? [] : (cm?.data.softwareSuggestions ?? [])

		const relatedSoftware = toNodesOrStringsLd([
			// Plain strings are IRIs here, so a name needs a node of its own
			...(cm?.data.relatedSoftware ?? []).map((node) =>
				node.name === undefined ? node : { ...node, type: node.type ?? 'SoftwareApplication' },
			),
			...formerSuggestions.map((d) => codemetaDependencyToLd(d)),
		])

		// ── Dates ───────────────────────────────────────────────────

		// A declared creation date wins, since projects often predate their
		// repository
		const dateCreated = cm?.data.dateCreated ?? git?.data.commitDateFirst ?? github?.data.createdAt

		const dateModified = git?.data.commitDateLast ?? github?.data.pushedAt ?? cm?.data.dateModified

		const datePublished =
			npm?.data.publishDateLatest ??
			pypi?.data.publishDateLatest ??
			publiccode?.data.releaseDate ??
			github?.data.releaseDateLatest ??
			git?.data.tagVersionDateLatest ??
			cm?.data.datePublished

		const copyrightYear =
			xcode?.data.copyrightYear ??
			pom?.data.inceptionYear ??
			(cm?.data.copyrightYear === undefined ? undefined : String(cm.data.copyrightYear))

		// ── License ─────────────────────────────────────────────────

		const rawLicense =
			package_?.data.license ??
			cargo?.data.license ??
			resolvePythonLicense(pyproject?.data.project?.license) ??
			setupPy?.data.license ??
			setupConfig?.data.license ??
			pkgInfo?.data.license_expression ??
			toCanonicalSpdxId(pkgInfo?.data.license ?? '') ??
			gem?.data.license ??
			firstPomLicense(pom) ??
			arduino?.data.license ??
			cinder?.data.license ??
			publiccode?.data.license ??
			// Declared licenses win over ones detected from license text, which
			// can't tell `-only` from `-or-later`
			resolveCmLicense(cm?.data.license) ??
			github?.data.licenseSpdxId ??
			collectField(licenseFile, (d) => (d.type === 'spdx' ? d.match?.spdxId : undefined))[0] ??
			// Free text in PKG-INFO is often vaguer than what was detected
			resolveLicenseText(pkgInfo?.data.license)

		const license = is.nonEmptyStringAndNotWhitespace(rawLicense)
			? isProprietaryLicenseSentinel(rawLicense)
				? rawLicense
				: toSpdxLicenseUrl(rawLicense)
			: undefined

		const isAccessibleForFree =
			cm?.data.isAccessibleForFree ?? (github?.data.isPrivate === false || undefined)

		// ── Keywords ────────────────────────────────────────────────

		const keywords = nonEmpty(
			deduplicateStrings([
				...(package_?.data.keywords ?? []),
				...(pyproject?.data.project?.keywords ?? []),
				...(poetry?.keywords ?? []),
				...(setupPy?.data.keywords ?? []),
				...(setupConfig?.data.keywords ?? []),
				...(pkgInfo?.data.keywords ?? []),
				...(cargo?.data.keywords ?? []),
				...(ofAddon?.data.tags ?? []),
				...(publiccode?.data.categories ?? []),
				...(github?.data.topics ?? []),
				...(cm?.data.keywords ?? []),
				...(metadata?.keywords ?? []),
			]),
		)

		// ── URLs ────────────────────────────────────────────────────

		const url =
			stripReadmeFragment(package_?.data.homepage) ??
			caseInsensitiveLookup(pyproject?.data.project?.urls, 'homepage') ??
			poetry?.homepage ??
			cargo?.data.homepage ??
			setupPy?.data.url ??
			setupConfig?.data.url ??
			pkgInfo?.data.home_page ??
			gem?.data.homepage ??
			pom?.data.url ??
			arduino?.data.url ??
			processing?.data.url ??
			ofAddon?.data.url ??
			ofInstall?.data.siteUrl ??
			cinder?.data.url ??
			xcode?.data.url ??
			publiccode?.data.landingUrl ??
			github?.data.homepageUrl ??
			cm?.data.url ??
			metadata?.homepage ??
			caseInsensitiveLookup(pyproject?.data.project?.urls, 'repository') ??
			poetry?.repository

		const downloadUrl =
			ofInstall?.data.downloadUrl ??
			processing?.data.download ??
			npm?.data.url ??
			pypi?.data.url ??
			cm?.data.downloadUrl

		const issueTracker =
			bugsUrlFromPackageJson(package_?.data.bugs) ??
			pom?.data.issueManagementUrl ??
			cm?.data.issueTracker ??
			(github?.data.hasIssuesEnabled ? `${github.data.url}/issues` : undefined)

		const continuousIntegration = pom?.data.ciManagementUrl ?? cm?.data.continuousIntegration

		const documentationUrl = [
			caseInsensitiveLookup(pyproject?.data.project?.urls, 'documentation'),
			poetry?.documentation,
			caseInsensitiveLookup(setupPy?.data.project_urls, 'documentation'),
			caseInsensitiveLookup(setupConfig?.data.project_urls, 'documentation'),
			caseInsensitiveLookup(pkgInfo?.data.project_urls, 'documentation'),
			cargo?.data.documentation,
			gem?.data.metadata.documentation_uri,
			publiccode?.data.description?.documentation,
		]
			.map((link) => link?.trim())
			.find((link) => is.nonEmptyString(link))

		// A manifest's link replaces a single link in codemeta.json, which may be the
		// manifest's previous one. Manifests have no room for several links or for a
		// description of the page, so those are kept, even if one of them is outdated.
		const codemetaDocumentation = toNodesOrStringsLd(cm?.data.documentation)
		const isDocumentationUrlListed = cm?.data.documentation?.some((node) =>
			[node.id, node.name, node.url].includes(documentationUrl),
		)
		const documentation =
			documentationUrl === undefined || isDocumentationUrlListed
				? codemetaDocumentation
				: Array.isArray(codemetaDocumentation)
					? [documentationUrl, ...codemetaDocumentation]
					: documentationUrl

		// Before CodeMeta 4.0 the documentation link in Cargo.toml was written here
		const softwareHelp =
			cm?.data.softwareHelp === cargo?.data.documentation ? undefined : cm?.data.softwareHelp

		// ── Codemeta-specific (preserved from existing codemeta.json) ───

		const developmentStatus = publiccode?.data.developmentStatus ?? cm?.data.developmentStatus

		const featureList =
			nonEmpty(publiccode?.data.description?.features ?? []) ?? cm?.data.featureList

		const alternateName = cm?.data.alternateName
		const archivedAt = cm?.data.archivedAt
		const citeAsID = cm?.data.citeAsID
		const citeWith = toNodesOrStringsLd(cm?.data.citeWith)
		const contactPoint = cm?.data.contactPoint?.map((node) => toNodeLd(node))
		const creditText = cm?.data.creditText
		const encodingFormat = cm?.data.encodingFormat
		const funding = toNodesOrStringsLd(cm?.data.funding)
		const buildInstructions = cm?.data.buildInstructions
		const readme =
			readmeUrl(
				firstOf(readmeFile),
				codeRepository,
				github?.data.defaultBranch ?? git?.data.branchCurrent,
				firstOf(metascope)?.data.options.path,
				git?.source,
			) ?? cm?.data.readme
		const releaseNotes = cm?.data.releaseNotes
		const installUrl = cm?.data.installUrl
		const relatedLink = cm?.data.relatedLink

		// ── Software type inference ────────────────────────────────

		// eslint-disable-next-line ts/no-unnecessary-condition
		const targetProduct = INFER_TARGET_PRODUCT ? inferTargetProduct(package_, obsidian) : undefined

		// ── Build the JSON-LD object ────────────────────────────────

		return stripUndefined({
			'@context': 'https://w3id.org/codemeta/4.0',
			'@type': 'SoftwareSourceCode',
			alternateName,
			// Application
			applicationCategory: appCategory,
			applicationSubCategory: appSubCategory,
			archivedAt,
			// People
			author,
			buildInstructions,
			// Citation
			citeAsID,
			citeWith,
			// Source code
			codeRepository,
			contactPoint,
			continuousIntegration,
			contributor,
			copyrightHolder,
			copyrightYear: toCopyrightYear(copyrightYear),
			creditText,
			// Dates
			dateCreated: toDateOnly(dateCreated),
			dateModified: toDateOnly(dateModified),
			datePublished: toDateOnly(datePublished),
			description,
			// Development
			developmentStatus,
			documentation,
			downloadUrl,
			encodingFormat,
			featureList,
			funder,
			funding,
			identifier,
			installUrl,
			isAccessibleForFree,
			issueTracker,
			// Keywords
			keywords,
			// License
			license,
			maintainer,
			// Identity
			name,
			operatingSystem,
			programmingLanguage,
			readme,
			relatedLink,
			relatedSoftware,
			releaseNotes,
			runtimePlatform,
			softwareHelp,
			// Dependencies
			softwareRequirements,
			// Software type
			targetProduct,
			// URLs
			url,
			version,
		})
	},
)

// ─── Person Helpers ─────────────────────────────────────────────────

/**
 * Extract authors from a gemspec record. Gemspec has `authors: string[]` and a
 * separate `email: string | string[]`. We pair them by index where possible.
 */
function gemspecAuthors(
	gem: ReturnType<typeof firstOf<{ data: { authors: string[]; email?: string | string[] } }>>,
): Array<CodemetaPersonOrOrgLd | undefined> {
	if (gem === undefined) {
		return []
	}

	const emails =
		gem.data.email === undefined
			? []
			: Array.isArray(gem.data.email)
				? gem.data.email
				: [gem.data.email]

	return gem.data.authors.map((authorName, index) =>
		toPersonOrOrgLd({ email: emails[index], name: authorName }),
	)
}

/**
 * Extract the people from PKG-INFO's `Author` and `Author-email` headers, or
 * the same two for maintainers. If anyone is listed as `Name <email>`, every
 * entry is a person. Otherwise the emails belong to the names if there are as
 * many of them. If not, the names are kept together, since a comma can be part
 * of a name ("Example, Inc.").
 */
function pkgInfoPersons(
	names: string | undefined,
	emails: string | undefined,
): Array<CodemetaPersonOrOrgLd | undefined> {
	const emailEntries = parsePersonList(emails)
	const people = [...emailEntries, ...parsePersonList(names)]
	const contacts = people.filter(({ email, name }) => email !== '' && name !== '')

	if (contacts.length > 0) {
		const others = people.filter((person) => contacts.every(({ email }) => email !== person.email))
		return [...contacts, ...others].map((person) => toPersonOrOrgLd(person))
	}

	const separateNames = splitCommaSeparated(names)
	return separateNames.length === 0 || separateNames.length === emailEntries.length
		? emailEntries.map(({ email, name }, index) =>
				// An obfuscated email ("ada at example.com") is taken for a name
				toPersonOrOrgLd({ email: email === '' ? name : email, name: separateNames[index] }),
			)
		: [toPersonOrOrgLd({ email: emails, name: names })]
}

/**
 * Parse a comma-separated list of people. Commas in quotes are part of a name.
 */
function parsePersonList(list: string | undefined): Array<{ email: string; name: string }> {
	return (list?.match(PERSON_LIST_ENTRY_REGEX) ?? []).map((entry) =>
		parsePerson(entry.replaceAll('"', '').trim()),
	)
}

/** Parse a person given as `Name <email>`, an email or a name. */
function parsePerson(text: string): { email: string; name: string } {
	const { email = '', name = '' } =
		NAME_AND_EMAIL_REGEX.exec(text)?.groups ??
		(EMAIL_REGEX.test(text) ? { email: text } : { name: text })
	return { email, name: name.trim() }
}

/**
 * Convert persons or organizations parsed from codemeta.json back to JSON-LD
 * nodes, dropping any without identifying information.
 */
function codemetaPersonsOrOrgsToLd(
	persons: CodeMetaJsonPersonOrOrg[] = [],
): CodemetaPersonOrOrgLd[] {
	return persons
		.map((p) =>
			toPersonOrOrgLd({
				affiliation: p.affiliation,
				contactPoint: p.contactPoint,
				email: p.email,
				familyName: p.familyName,
				givenName: p.givenName,
				id: p.id,
				name: p.name,
				type: p.type,
				url: p.url,
			}),
		)
		.filter((p) => p !== undefined)
}

// ─── Dependency Helpers ─────────────────────────────────────────────

/**
 * Convert a dependency parsed from codemeta.json back to a JSON-LD dependency
 * node.
 */
function codemetaDependencyToLd(dependency: CodeMetaJsonDependency): CodemetaDependencyLd {
	return toDependencyLd(dependency.name ?? dependency.identifier ?? '', {
		author: deduplicatePersonsOrOrgs(codemetaPersonsOrOrgsToLd(dependency.author)),
		codeRepository: dependency.codeRepository,
		identifier: dependency.identifier,
		runtimePlatform: dependency.runtimePlatform,
		type: dependency.type,
		url: dependency.url,
		version: dependency.version,
	})
}

/**
 * Collect runtime dependencies from all ecosystem sources, split into
 * dependencies from package manager manifests, which are exhaustive, and
 * dependencies from other manifests, which may omit the host platform.
 */
function collectRuntimeDependencies(sources: {
	arduino: ReturnType<
		typeof firstOf<{ data: { depends: Array<{ name: string; versionConstraint?: string }> } }>
	>
	cargo: ReturnType<
		typeof firstOf<{ data: { dependencies: Array<{ name: string; version?: string }> } }>
	>
	cinder: ReturnType<typeof firstOf<{ data: { requires: string[] } }>>
	goGoMod: MetadataContext['goGoMod']
	javaPomXml: MetadataContext['javaPomXml']
	nodePackageJson: MetadataContext['nodePackageJson']
	ofAddon: ReturnType<typeof firstOf<{ data: { dependencies: string[] } }>>
	ofInstall: ReturnType<typeof firstOf<{ data: { requirements: string[] } }>>
	pkgInfo: ReturnType<typeof firstOf<{ data: { requires_dist: string[] } }>>
	publiccode: ReturnType<
		typeof firstOf<{ data: { dependencies: Array<{ name: string; version?: string }> } }>
	>
	pyproject: ReturnType<typeof firstOf<{ data: { project?: { dependencies?: string[] } } }>>
	rubyGemspec: MetadataContext['rubyGemspec']
	setupCfg: ReturnType<typeof firstOf<{ data: { install_requires: string[] } }>>
	setupPy: ReturnType<typeof firstOf<{ data: { install_requires: string[] } }>>
}): { fromOtherManifests: CodemetaDependencyLd[]; fromPackageManager: CodemetaDependencyLd[] } {
	const fromPackageManager: CodemetaDependencyLd[] = []

	// Node package.json dependencies
	fromPackageManager.push(
		...collectArrayField(sources.nodePackageJson, (d) =>
			objectEntriesToDependencies(d.dependencies),
		),
	)

	// Python pyproject.toml dependencies
	fromPackageManager.push(
		...(sources.pyproject?.data.project?.dependencies ?? []).map((dependency) =>
			parsePep508Dependency(dependency),
		),
	)

	// Python setup.py / setup.cfg install_requires
	fromPackageManager.push(
		...(sources.setupPy?.data.install_requires ?? []).map((dependency) =>
			parsePep508Dependency(dependency),
		),
	)
	fromPackageManager.push(
		...(sources.setupCfg?.data.install_requires ?? []).map((dependency) =>
			parsePep508Dependency(dependency),
		),
	)

	// Python PKG-INFO requires_dist, which also lists the dependencies of optional extras
	fromPackageManager.push(
		...(sources.pkgInfo?.data.requires_dist ?? [])
			.filter((dependency) => !PEP508_EXTRA_REGEX.test(dependency))
			.map((dependency) => parsePep508Dependency(dependency)),
	)

	// Rust Cargo.toml dependencies
	fromPackageManager.push(
		...(sources.cargo?.data.dependencies ?? []).map((d) =>
			toDependencyLd(d.name, { version: d.version }),
		),
	)

	// Ruby gemspec runtime dependencies
	fromPackageManager.push(
		...collectArrayField(sources.rubyGemspec, (d) =>
			d.dependencies
				.filter((dependency: { type: string }) => dependency.type === 'runtime')
				.map((dependency: { name: string; requirements: string[] }) =>
					toDependencyLd(dependency.name, { version: dependency.requirements.join(', ') }),
				),
		),
	)

	// Java POM dependencies
	fromPackageManager.push(
		...collectArrayField(sources.javaPomXml, (d) =>
			d.dependencies.map((dependency: { artifactId: string; groupId: string; version?: string }) =>
				toDependencyLd(dependency.artifactId, {
					identifier: `${dependency.groupId}:${dependency.artifactId}`,
					version: dependency.version,
				}),
			),
		),
	)

	// Go go.mod dependencies
	fromPackageManager.push(
		...collectArrayField(sources.goGoMod, (d) =>
			d.dependencies.map((dependency: { module: string; version: string }) =>
				toDependencyLd(dependency.module, { version: dependency.version }),
			),
		),
	)

	const fromOtherManifests: CodemetaDependencyLd[] = []

	// Arduino depends
	fromOtherManifests.push(
		...(sources.arduino?.data.depends ?? []).map((d) =>
			toDependencyLd(d.name, { version: d.versionConstraint }),
		),
	)

	// OpenFrameworks
	fromOtherManifests.push(
		...(sources.ofAddon?.data.dependencies ?? []).map((d) => toDependencyLd(d)),
	)
	fromOtherManifests.push(
		...(sources.ofInstall?.data.requirements ?? []).map((d) => toDependencyLd(d)),
	)

	// Cinder requires
	fromOtherManifests.push(
		...(sources.cinder?.data.requires ?? []).map((d) => toDependencyLd(d, { identifier: d })),
	)

	// Publiccode.yml dependencies
	fromOtherManifests.push(
		...(sources.publiccode?.data.dependencies ?? []).map((d) =>
			toDependencyLd(d.name, { version: d.version }),
		),
	)

	return { fromOtherManifests, fromPackageManager }
}

/**
 * Collect what CodeMeta called `softwareSuggestions` until version 4.0 removed
 * the term. Manifests list every development dependency, so they replace
 * codemeta.json entries, keeping only the authors they can't declare.
 */
export function collectSoftwareSuggestions(
	context: MetadataContext,
): CodemetaDependencyLd[] | undefined {
	const developmentDependencies = collectDevelopmentDependencies(context)
	const codemetaSuggestions = (firstOf(context.codemetaJson)?.data.softwareSuggestions ?? []).map(
		(d) => codemetaDependencyToLd(d),
	)

	return developmentDependencies.length > 0
		? deduplicateDependencies(
				addCodemetaDependencyAuthors(developmentDependencies, codemetaSuggestions),
			)
		: codemetaSuggestions
}

/**
 * Collect dev dependencies from ecosystem sources.
 */
function collectDevelopmentDependencies(
	sources: Pick<
		MetadataContext,
		'javaPomXml' | 'nodePackageJson' | 'rubyGemspec' | 'rustCargoToml'
	>,
): CodemetaDependencyLd[] {
	const dependencies: CodemetaDependencyLd[] = []

	// Node devDependencies
	dependencies.push(
		...collectArrayField(sources.nodePackageJson, (d) =>
			objectEntriesToDependencies(d.devDependencies),
		),
	)

	// Rust dev-dependencies
	dependencies.push(
		...(firstOf(sources.rustCargoToml)?.data.devDependencies ?? []).map((d) =>
			toDependencyLd(d.name, { version: d.version }),
		),
	)

	// Ruby development dependencies
	dependencies.push(
		...collectArrayField(sources.rubyGemspec, (d) =>
			d.dependencies
				.filter((dependency: { type: string }) => dependency.type === 'development')
				.map((dependency: { name: string; requirements: string[] }) =>
					toDependencyLd(dependency.name, { version: dependency.requirements.join(', ') }),
				),
		),
	)

	// Java POM devDependencies
	dependencies.push(
		...collectArrayField(sources.javaPomXml, (d) =>
			d.devDependencies.map(
				(dependency: { artifactId: string; groupId: string; version?: string }) =>
					toDependencyLd(dependency.artifactId, {
						identifier: `${dependency.groupId}:${dependency.artifactId}`,
						version: dependency.version,
					}),
			),
		),
	)

	return dependencies
}

// ─── Field Helpers ──────────────────────────────────────────────────

/**
 * Convert a Record<name, version> dependency map to CodemetaDependencyLd[].
 */
function objectEntriesToDependencies(
	dependencies: Record<string, string> | undefined,
): CodemetaDependencyLd[] | undefined {
	return dependencies === undefined
		? undefined
		: Object.entries(dependencies).map(([dependencyName, dependencyVersion]) =>
				toDependencyLd(dependencyName, { version: dependencyVersion }),
			)
}

/**
 * Parse a PEP 508 dependency string ("package>=1.0") into a
 * CodemetaDependencyLd.
 */
function parsePep508Dependency(dependency: string): CodemetaDependencyLd {
	const trimmed = dependency.trim()
	const nameMatch = PEP508_NAME_REGEX.exec(trimmed)
	if (nameMatch) {
		const dependencyVersion = trimmed.slice(nameMatch[0].length).trim()
		return toDependencyLd(nameMatch[0], {
			version: dependencyVersion.length > 0 ? dependencyVersion : undefined,
		})
	}

	return toDependencyLd(trimmed)
}

/**
 * Extract URL from package.json repository field (string or {url}).
 */
function repositoryUrlFromPackageJson(
	repository: string | undefined | { type: string; url: string },
): string | undefined {
	if (repository === undefined) {
		return undefined
	}

	return typeof repository === 'string' ? repository : repository.url
}

/**
 * Extract URL from package.json bugs field.
 */
function bugsUrlFromPackageJson(
	bugs: undefined | { email: string; url?: string } | { email?: string; url?: string },
): string | undefined {
	return bugs === undefined ? undefined : bugs.url
}

/**
 * Extract the first license name from a POM record.
 */
function firstPomLicense(
	pom: ReturnType<typeof firstOf<{ data: { licenses: Array<{ name?: string; url?: string }> } }>>,
): string | undefined {
	const pomLicense = pom?.data.licenses[0]
	return pomLicense?.name ?? pomLicense?.url
}

/**
 * Resolve Python pyproject.toml license field to a string. Can be a string
 * (SPDX ID) or `{ spdx?: string; text?: string; file?: string }`.
 */
function resolvePythonLicense(
	pythonLicense: string | undefined | { file?: string; spdx?: string; text?: string },
): string | undefined {
	if (pythonLicense === undefined) {
		return undefined
	}

	return typeof pythonLicense === 'string'
		? pythonLicense
		: (pythonLicense.spdx ?? pythonLicense.text)
}

/**
 * Resolve a license given as free text, which can be a name, a URL or the text
 * of the license. A license text is dropped if it can't be identified. Only its
 * first line may be left, since older tools didn't indent the others.
 */
function resolveLicenseText(text: string | undefined): string | undefined {
	if (text === undefined) {
		return undefined
	}

	const match = identifyLicense(text)
	if (match?.status === 'exact' || match?.status === 'reference') {
		return match.spdxId
	}

	return LICENSE_TEXT_REGEX.test(text) ? undefined : text
}

/**
 * Resolve codemeta license field (string or string[]) to first string.
 */
function resolveCmLicense(cmLicense: string | string[] | undefined): string | undefined {
	if (cmLicense === undefined) {
		return undefined
	}

	return Array.isArray(cmLicense) ? cmLicense[0] : cmLicense
}

/**
 * Parse a copyright year string to a leading integer year, or undefined when it
 * contains no parseable year (0 and NaN both collapse to undefined).
 */
function toCopyrightYear(copyrightYear: string | undefined): number | undefined {
	if (!is.nonEmptyStringAndNotWhitespace(copyrightYear)) {
		return undefined
	}

	// Prefix-parse a leading year (e.g. "2020-2021" → 2020); Number() would reject these.
	// eslint-disable-next-line unicorn/prefer-number-coercion
	const year = Number.parseInt(copyrightYear, 10)
	return year === 0 || Number.isNaN(year) ? undefined : year
}

/**
 * Deduplicate strings case-insensitively, preserving first occurrence casing.
 */
function deduplicateStrings(strings: string[]): string[] {
	const seen = new Map<string, string>()
	for (const s of strings) {
		const key = s.toLowerCase().trim()
		if (key.length > 0 && !seen.has(key)) {
			seen.set(key, s)
		}
	}

	return seen.values().toArray()
}

/**
 * Case-insensitive lookup in a string record (e.g. pyproject.toml
 * `[project.urls]`).
 */
function caseInsensitiveLookup(
	record: Record<string, string> | undefined,
	key: string,
): string | undefined {
	if (record === undefined) {
		return undefined
	}

	const lowerKey = key.toLowerCase()
	for (const [k, v] of Object.entries(record)) {
		if (k.toLowerCase() === lowerKey) {
			return v
		}
	}

	return undefined
}

/**
 * Strip the `#readme` fragment that npm's normalize-package-data appends to
 * homepage URLs derived from repository URLs.
 */
function stripReadmeFragment(url: string | undefined): string | undefined {
	if (url === undefined) {
		return undefined
	}

	return url.endsWith('#readme') ? url.slice(0, -7) : url
}

/**
 * Truncate an ISO 8601 date-time to just the date portion (YYYY-MM-DD).
 * CodeMeta dates are `schema:Date`, not `schema:DateTime`.
 */
function toDateOnly(value: string | undefined): string | undefined {
	if (value === undefined) {
		return undefined
	}

	if (DATE_ONLY_REGEX.test(value)) {
		return value
	}

	const match = DATETIME_DATE_REGEX.exec(value)
	return match ? match[1] : value
}

/**
 * Infer a `targetProduct` from available package signals. Only called when
 * `INFER_TARGET_PRODUCT` is enabled.
 */
function inferTargetProduct(
	package_: ReturnType<
		typeof firstOf<{ data: { bin?: Record<string, string>; browser?: unknown } }>
	>,
	obsidian: ReturnType<typeof firstOf<{ data: { id: string } }>>,
): Record<string, string> | undefined {
	if (obsidian !== undefined) {
		return { '@type': 'DesktopApplication' }
	}

	if (package_?.data.bin !== undefined && Object.keys(package_.data.bin).length > 0) {
		return { '@type': 'CommandLineApplication' }
	}

	return package_?.data.browser === undefined ? undefined : { '@type': 'WebApplication' }
}

/**
 * Path of a file from the root of its repository, or undefined if that can't be
 * determined. The scanned directory may be below the repository root, as for
 * one package in a monorepo, and then relative output doesn't include the names
 * of the directories in between.
 */
function pathFromRepositoryRoot(source: string, repositoryRoot: string): string | undefined {
	if (PARENT_DIRECTORY_REGEX.test(repositoryRoot)) {
		return undefined
	}

	const path = relative(repositoryRoot, source).replaceAll('\\', '/')
	return PARENT_DIRECTORY_REGEX.test(path) ? undefined : path
}

/**
 * Build a URL for the project's README. Prefers a web URL on the remote service
 * (e.g. GitHub blob link) when a code repository URL is available and the
 * README's path in the repository is known, otherwise falls back to its path
 * from the scanned directory.
 */
function readmeUrl(
	readmeRecord: ReturnType<typeof firstOf<{ source: string }>>,
	repositoryUrl: string | undefined,
	defaultBranch: string | undefined,
	basePath: string | undefined,
	repositoryRoot: string | undefined,
): string | undefined {
	if (readmeRecord === undefined) {
		return undefined
	}

	const localPath =
		basePath === undefined
			? basename(readmeRecord.source)
			: relative(basePath, readmeRecord.source).replaceAll('\\', '/')

	const repositoryPath =
		repositoryRoot === undefined
			? localPath
			: pathFromRepositoryRoot(readmeRecord.source, repositoryRoot)

	// Build a web URL if we have a GitHub-style repo URL
	if (
		repositoryPath !== undefined &&
		is.nonEmptyStringAndNotWhitespace(repositoryUrl) &&
		repositoryUrl.includes('github.com')
	) {
		const branch = defaultBranch ?? 'main'
		const base = repositoryUrl
			.replace(LEADING_GIT_PLUS_REGEX, '')
			.replace(TRAILING_DOT_GIT_REGEX, '')
		return `${base}/blob/${branch}/${repositoryPath}`
	}

	return localPath
}
