import is from '@sindresorhus/is'
import { defu } from 'defu'
import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import prettyMs from 'pretty-ms'
import type {
	Credentials,
	GetMetadataOptions,
	GetMetadataTemplateOptions,
	MetadataContext,
	SourceName,
	Template,
} from './metadata-types.js'
import type { MetadataSource, SourceContext } from './source.js'
import type { TemplateMap, TemplateName } from './templates/index.js'
import { MatchCache } from './file-matching.js'
import { log } from './log'
import { DEFAULT_GET_METADATA_OPTIONS } from './metadata-types.js'
import { checkoutRemoteRepository, parseRemoteRepository } from './remote-repository'
import { arduinoLibraryPropertiesSource } from './sources/arduino-library-properties'
import { cinderCinderblockXmlSource } from './sources/cinder-cinderblock-xml'
import { codeStatsSource } from './sources/code-stats.js'
import { codemetaJsonSource } from './sources/codemeta-json'
import { dependencyUpdatesSource } from './sources/dependency-updates'
import { fileStatsSource } from './sources/file-stats.js'
import { gitConfigSource } from './sources/git-config'
import { gitStatsSource, gitVersionSource } from './sources/git-stats.js'
import { githubSource } from './sources/github'
import { githubActionsSource } from './sources/github-actions'
import { goGoModSource } from './sources/go-go-mod'
import { goGoreleaserYamlSource } from './sources/go-goreleaser-yaml'
import { javaPomXmlSource } from './sources/java-pom-xml'
import { licenseFileSource } from './sources/license-file'
import { metadataFileSource } from './sources/metadata-file'
import { metascopeSource } from './sources/metascope'
import { nodeNpmRegistrySource } from './sources/node-npm-registry'
import { nodePackageJsonSource } from './sources/node-package-json'
import { obsidianPluginManifestJsonSource } from './sources/obsidian-plugin-manifest-json'
import { obsidianPluginRegistrySource } from './sources/obsidian-plugin-registry'
import { openframeworksAddonConfigMkSource } from './sources/openframeworks-addon-config-mk'
import { openframeworksInstallXmlSource } from './sources/openframeworks-install-xml'
import { processingLibraryPropertiesSource } from './sources/processing-library-properties'
import { processingSketchPropertiesSource } from './sources/processing-sketch-properties'
import { publiccodeYamlSource } from './sources/publiccode-yaml'
import { pythonPkgInfoSource } from './sources/python-pkg-info'
import { pythonPypiRegistrySource } from './sources/python-pypi-registry'
import { pythonPyprojectTomlSource } from './sources/python-pyproject-toml'
import { pythonSetupCfgSource } from './sources/python-setup-cfg'
import { pythonSetupPySource } from './sources/python-setup-py'
import { readmeFileSource } from './sources/readme-file'
import { rubyGemspecSource } from './sources/ruby-gemspec'
import { rustCargoTomlSource } from './sources/rust-cargo-toml'
import { xcodeInfoPlistSource } from './sources/xcode-info-plist'
import { xcodeProjectPbxprojSource } from './sources/xcode-project-pbxproj'
import { getTemplateSources, isKeyOfTemplate, templates } from './templates/index.js'
import { stripUndefined } from './utilities/template-helpers'

// `promisify` types `execFile` (which returns a ChildProcess) against a void-returning
// callback, and Node's built-in promisify.custom impl discards that return value.
// eslint-disable-next-line ts/strict-void-return
const execFileAsync = promisify(execFile)

/**
 * All registered metadata sources. Each source declares its `phase` number.
 * Sources with the same phase run in parallel. Lower phases run first, and
 * their accumulated results are available to later phases via `context` in
 * `SourceContext`.
 */
const sources: readonly MetadataSource[] = [
	// Phase 1: File sources — discover and extract config from the local file system
	arduinoLibraryPropertiesSource,
	cinderCinderblockXmlSource,
	codemetaJsonSource,
	gitConfigSource,
	goGoModSource,
	goGoreleaserYamlSource,
	javaPomXmlSource,
	licenseFileSource,
	metadataFileSource,
	metascopeSource,
	nodePackageJsonSource,
	obsidianPluginManifestJsonSource,
	openframeworksAddonConfigMkSource,
	openframeworksInstallXmlSource,
	processingLibraryPropertiesSource,
	processingSketchPropertiesSource,
	publiccodeYamlSource,
	pythonPkgInfoSource,
	pythonPyprojectTomlSource,
	pythonSetupCfgSource,
	pythonSetupPySource,
	readmeFileSource,
	rubyGemspecSource,
	rustCargoTomlSource,
	xcodeInfoPlistSource,
	xcodeProjectPbxprojSource,
	// Phase 2: Tool sources — run local tools or fetch from remote APIs
	githubActionsSource,
	codeStatsSource,
	dependencyUpdatesSource,
	fileStatsSource,
	gitStatsSource,
	githubSource,
	nodeNpmRegistrySource,
	obsidianPluginRegistrySource,
	pythonPypiRegistrySource,
] as const

/** All available source key names, for runtime use (e.g. CLI choices). */
export const sourceNames: SourceName[] = sources.map((s) => s.key)

/**
 * Sources that send `credentials` with API requests. Both skip their requests
 * in offline mode.
 */
const CREDENTIAL_SOURCES = new Set<SourceName>(['github', 'githubActions'])

/**
 * Resolve GitHub token from multiple sources, in precedence order.
 */
async function resolveCredentials(credentials?: Credentials): Promise<Credentials> {
	// Explicit credentials take priority
	if (credentials?.githubToken !== undefined && credentials.githubToken !== '') {
		return credentials
	}

	// Environment variable
	const environmentToken = process.env.GITHUB_TOKEN
	if (environmentToken !== undefined && environmentToken !== '') {
		return { ...credentials, githubToken: environmentToken }
	}

	// Fall back to `gh auth token`
	try {
		const { stdout } = await execFileAsync('gh', ['auth', 'token'])
		const token = stdout.trim()
		if (token !== '') {
			return { ...credentials, githubToken: token }
		}
	} catch {
		// Gh CLI not available or not authenticated
	}

	return credentials ?? {}
}

/**
 * Resolve a template option to a template function. Accepts a built-in template
 * name (string) or a template function.
 */
function resolveTemplate(
	template: string | Template<unknown> | undefined,
): Template<unknown> | undefined {
	if (template === undefined) {
		return undefined
	}

	if (typeof template === 'function') {
		return template
	}

	if (isKeyOfTemplate(template)) {
		return templates[template]
	}

	log.warn(`Unknown template: "${template}". Using default (all fields).`)
	return undefined
}

/**
 * Choose which sources to run. An explicit list takes priority over the sources
 * a built-in template needs.
 */
function selectSources(
	requested: SourceName[] | undefined,
	template: Template<unknown> | undefined,
): readonly MetadataSource[] {
	const selected = requested ?? getTemplateSources(template)
	if (!selected) {
		return sources
	}

	const active = sources.filter((source) => selected.includes(source.key))
	// Only the built-in version template can use a partial Git record.
	return requested === undefined && template === templates.versionJson
		? active.map((source) => (source === gitStatsSource ? gitVersionSource : source))
		: active
}

/**
 * Check availability and extract data from a set of sources in parallel,
 * writing results into the provided MetadataContext.
 */
async function runSources(
	phaseSources: MetadataSource[],
	sourceContext: SourceContext,
	result: MetadataContext,
): Promise<void> {
	const extractResults = await Promise.all(
		phaseSources.map(async (source) => {
			try {
				const startTime = performance.now()
				const data = await source.extract(sourceContext)
				const duration = Math.round(performance.now() - startTime)
				log.debug(`Source "${source.key}" extracted in ${duration}ms`)
				return { data, key: source.key }
			} catch (error) {
				log.warn(
					`Source "${source.key}" extraction failed: ${error instanceof Error ? error.message : String(error)}`,
				)
				return { data: undefined, key: source.key }
			}
		}),
	)

	for (const entry of extractResults) {
		if (entry.data !== undefined) {
			// Key and data are correlated but TypeScript can't narrow the union
			Object.assign(result, { [entry.key]: entry.data })
		}
	}
}

/**
 * Recursively remove undefined values, which JSON can't represent. Unlike
 * `stripUndefined`, this keeps empty objects and arrays, since source data
 * types can require them and templates read them without checking.
 */
function removeUndefined(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.filter((item) => item !== undefined).map((item) => removeUndefined(item))
	}

	if (is.plainObject(value)) {
		return Object.fromEntries(
			Object.entries(value)
				.filter(([, item]) => item !== undefined)
				.map(([key, item]) => [key, removeUndefined(item)]),
		)
	}

	return value
}

/**
 * Drop unavailable sources and undefined values from the raw context. Source
 * records otherwise keep their full shape, so the output stays valid template
 * input after serialization. Returns undefined when no source produced a
 * record.
 */
function stripContext(context: MetadataContext): MetadataContext {
	const available = Object.entries(context).filter(
		([, value]) => value !== undefined && (!Array.isArray(value) || value.length > 0),
	)
	return (
		available.length > 0 ? removeUndefined(Object.fromEntries(available)) : undefined
	) as MetadataContext
}

type PartialPath<T> = Omit<T, 'path'> & { path?: string }

// Overload: built-in template name → mapped return type
export async function getMetadata<K extends TemplateName>(
	options: PartialPath<Omit<GetMetadataOptions, 'template'> & { template: K }>,
): Promise<TemplateMap[K]>
// Overload: template function → inferred return type
export async function getMetadata<T>(
	options: PartialPath<GetMetadataTemplateOptions<T>>,
): Promise<T>
// Overload: no template → full context
export async function getMetadata(
	options?: PartialPath<GetMetadataOptions>,
): Promise<MetadataContext>
/**
 * Extract metadata from a project directory.
 */
export async function getMetadata<T>(
	// eslint-disable-next-line unicorn/prefer-default-parameters -- A default parameter would not replace null passed by JavaScript callers.
	options?: PartialPath<GetMetadataOptions> | PartialPath<GetMetadataTemplateOptions<T>>,
): Promise<MetadataContext | T> {
	const startTime = performance.now()

	const resolvedOptions = defu(options ?? {}, DEFAULT_GET_METADATA_OPTIONS)

	// Remote git URLs are cloned into the cache directory and scanned from there.
	// The lease locks the cache entry until extraction completes.
	const remote = parseRemoteRepository(resolvedOptions.path)
	const lease =
		remote === undefined
			? undefined
			: await checkoutRemoteRepository(remote, {
					cache: resolvedOptions.cache,
					offline: resolvedOptions.offline,
				})

	try {
		const inputPath = lease?.path ?? resolve(resolvedOptions.path)

		// Resolve symlinks so every downstream source sees the canonical path.
		// Some sources (e.g. `updates` via dependencyUpdates) reject symlinks with
		// their own non-following stat check.
		let absolutePath: string
		try {
			absolutePath = await realpath(inputPath)
		} catch {
			throw new Error(`Path does not exist: ${inputPath}`)
		}

		const stats = await stat(absolutePath)
		if (!stats.isDirectory()) {
			throw new Error(`Path is not a directory: ${absolutePath}`)
		}

		resolvedOptions.path = absolutePath

		// Resolve template from options (built-in name or function)
		const template = resolveTemplate(resolvedOptions.template)

		// Share filesystem work across phases without retaining the tree
		// between calls or resetting another scan's work in flight.
		const matchCache = new MatchCache()

		const activeSources = selectSources(resolvedOptions.sources, template)

		// Resolving credentials can run `gh auth token`, so skip it unless a
		// source will send them. It runs alongside earlier phases, and only phases
		// with credential sources wait for it.
		const usesCredentials = (source: MetadataSource) => CREDENTIAL_SOURCES.has(source.key)
		const credentialsPromise =
			!resolvedOptions.offline && activeSources.some((s) => usesCredentials(s))
				? resolveCredentials(resolvedOptions.credentials)
				: Promise.resolve(resolvedOptions.credentials)

		// Assemble context with defaults
		const context: MetadataContext = {
			arduinoLibraryProperties: undefined,
			cinderCinderblockXml: undefined,
			codemetaJson: undefined,
			codeStats: undefined,
			dependencyUpdates: undefined,
			fileStats: undefined,
			gitConfig: undefined,
			github: undefined,
			githubActions: undefined,
			gitStats: undefined,
			goGoMod: undefined,
			goGoreleaserYaml: undefined,
			javaPomXml: undefined,
			licenseFile: undefined,
			metadataFile: undefined,
			metascope: undefined,
			nodeNpmRegistry: undefined,
			nodePackageJson: undefined,
			obsidianPluginManifestJson: undefined,
			obsidianPluginRegistry: undefined,
			openframeworksAddonConfigMk: undefined,
			openframeworksInstallXml: undefined,
			processingLibraryProperties: undefined,
			processingSketchProperties: undefined,
			publiccodeYaml: undefined,
			pythonPkgInfo: undefined,
			pythonPypiRegistry: undefined,
			pythonPyprojectToml: undefined,
			pythonSetupCfg: undefined,
			pythonSetupPy: undefined,
			readmeFile: undefined,
			rubyGemspec: undefined,
			rustCargoToml: undefined,
			xcodeInfoPlist: undefined,
			xcodeProjectPbxproj: undefined,
		}

		// Group sources by phase and run each phase sequentially.
		// Within a phase, all sources run in parallel.
		// Each phase receives the accumulated context from all previous phases.
		const completedSources = new Set<SourceName>()
		const phases = new Set(activeSources.map((s) => s.phase))
		const sortedPhases = [...phases].toSorted((a, b) => a - b)
		for (const phase of sortedPhases) {
			const phaseSources = activeSources.filter((s) => s.phase === phase)
			log.debug(`Phase ${phase}: Running ${phaseSources.length} sources...`)
			const sourceContext: SourceContext = {
				completedSources,
				fileSizes:
					phaseSources.includes(fileStatsSource) && phaseSources.includes(gitStatsSource)
						? new Map()
						: undefined,
				metadata: { ...context },
				options: {
					...resolvedOptions,
					credentials: phaseSources.some((s) => usesCredentials(s))
						? await credentialsPromise
						: resolvedOptions.credentials,
					matchCache,
					path: absolutePath,
				},
				remote: lease?.info,
			}
			await runSources(phaseSources, sourceContext, context)
			for (const source of phaseSources) {
				completedSources.add(source.key)
			}
		}

		const metadataDuration = performance.now() - startTime
		if (context.metascope) {
			context.metascope.data.durationMs = Math.round(metadataDuration)
		}

		log.debug(`Metadata duration: ${prettyMs(metadataDuration)}`)

		// Apply template if provided (pass raw context so all source keys exist)
		if (template) {
			const templateStartTime = performance.now()

			const finalTemplateResult = (stripUndefined(
				template(context, resolvedOptions.templateData ?? {}),
			) ?? {}) as unknown as T
			const templateDuration = performance.now() - templateStartTime
			log.debug(`Template duration: ${prettyMs(templateDuration)}`)
			log.debug(`Total duration: ${prettyMs(performance.now() - startTime)}`)
			return finalTemplateResult
		}

		const finalResult = stripContext(context)
		log.debug(`Total duration: ${prettyMs(performance.now() - startTime)}`)
		return finalResult
	} finally {
		await lease?.release()
	}
}
