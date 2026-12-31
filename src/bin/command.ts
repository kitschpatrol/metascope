import { createLogger } from 'lognow'
import { resolve } from 'node:path'
import { kebabCase } from 'string-ts'
import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import type { SourceName, Template, TemplateData } from '../lib'
import { bin, name, version } from '../../package.json' with { type: 'json' }
import {
	DEFAULT_GET_METADATA_OPTIONS,
	getMetadata,
	setLogger,
	sourceNames,
	templates,
} from '../lib'
import * as library from '../lib'
import { isKeyOfTemplate } from '../lib/templates'

const cliCommandName = Object.keys(bin).at(0)!
const builtInTemplateNames = Object.keys(templates)

// Source names are camelCase internally (the programmatic API), but the CLI
// accepts the more idiomatic kebab-case form. Both are accepted silently; the
// help text only shows the kebab-case form.
const kebabToCamelSource = new Map<string, SourceName>(
	sourceNames.map((sourceName) => [kebabCase(sourceName), sourceName]),
)
const kebabSourceNames = kebabToCamelSource.keys().toArray()

function resolveSourceArgument(argument: string): SourceName | undefined {
	return sourceNames.includes(argument as SourceName)
		? (argument as SourceName)
		: kebabToCamelSource.get(argument)
}

/** Parse the command line, run the scan, and print the result as JSON. */
export async function run(): Promise<void> {
	const yargsInstance = yargs(hideBin(process.argv))

	await yargsInstance
		.scriptName(cliCommandName)
		.command(
			'$0 [path]',
			'Extract metadata from a code repository.',
			(builder) =>
				builder
					.positional('path', {
						default: DEFAULT_GET_METADATA_OPTIONS.path,
						description:
							'Project directory path, or a remote git repository URL (e.g. `https://github.com/owner/repo`) to clone and scan. Append `#<ref>` to a URL to check out a branch, tag, or commit.',
						type: 'string',
					})
					.option('template', {
						alias: 't',
						description: `Built-in template name (${builtInTemplateNames.map((n) => `\`${n}\``).join(', ')}) or path to a custom template file`,
						type: 'string',
					})
					.option('github-token', {
						description: 'GitHub API token (or set `$GITHUB_TOKEN`)',
						type: 'string',
					})
					.option('author-name', {
						array: true,
						description: 'Optional author name(s) for ownership checks in templates',
						type: 'string',
					})
					.option('github-account', {
						array: true,
						description: 'Optional GitHub account name(s) for ownership checks in templates',
						type: 'string',
					})
					.option('absolute', {
						default: DEFAULT_GET_METADATA_OPTIONS.absolute,
						description: 'Output absolute paths. Use `--no-absolute` for relative paths.',
						type: 'boolean',
					})
					.option('offline', {
						default: DEFAULT_GET_METADATA_OPTIONS.offline,
						description:
							'Skip sources requiring network requests. Remote repository URLs are scanned from the cache if available, without fetching updates.',
						type: 'boolean',
					})
					.option('cache', {
						default: DEFAULT_GET_METADATA_OPTIONS.cache,
						description:
							'Keep clones of remote repositories in the platform cache directory (e.g. `~/Library/Caches/metascope` on macOS) so later runs only fetch updates. Use `--no-cache` to clone into a temporary directory that is deleted when metascope exits.',
						type: 'boolean',
					})
					.option('sources', {
						alias: 's',
						array: true,
						coerce: (values: string[]) => values.map((v) => resolveSourceArgument(v) ?? v),
						description: `Only run specific metadata sources (${kebabSourceNames.map((n) => `\`${n}\``).join(', ')}); defaults to all, unless a built-in template defines a narrower selection. Sources passed here replace the template's selection.`,
						type: 'string',
					})
					.check((argv) => {
						const invalid = argv.sources?.filter((s) => !sourceNames.includes(s as SourceName))
						if (invalid && invalid.length > 0) {
							throw new Error(
								`Invalid source(s): ${invalid.join(', ')}. Valid sources: ${kebabSourceNames.join(', ')}`,
							)
						}

						return true
					})
					.option('ignore', {
						default: DEFAULT_GET_METADATA_OPTIONS.respectIgnored,
						description:
							'Leave files ignored by `.gitignore` out of the file tree. Use `--no-ignore` to include them.',
						type: 'boolean',
					})
					.option('recursive', {
						alias: 'r',
						default: DEFAULT_GET_METADATA_OPTIONS.recursive,
						description: 'Search for metadata files recursively in subdirectories',
						type: 'boolean',
					})
					.option('workspaces', {
						alias: 'w',
						coerce(value: Array<boolean | string> | boolean | string) {
							if (value === true || value === false) {
								return value
							}

							const values = Array.isArray(value) ? value : [value]
							const strings = values.filter((v): v is string => typeof v === 'string')
							return strings.length === 0 || strings
						},
						default: DEFAULT_GET_METADATA_OPTIONS.workspaces,
						description:
							'Include workspace-specific metadata in monorepos; pass a `boolean` to enable or disable auto-detection, or pass one or more `string`s to explicitly define workspace paths',
					})
					.option('verbose', {
						default: false,
						description: 'Run with verbose logging',
						type: 'boolean',
					}),
			async (argv) => {
				const log = createLogger({
					logToConsole: { showTime: false },
					name,
					verbose: argv.verbose,
				})
				setLogger(log)
				log.debug('Starting metadata extraction...')

				// Resolve template: try built-in template first, then load as file
				let template: Template<unknown> | undefined
				if (argv.template !== undefined && argv.template !== '') {
					if (isKeyOfTemplate(argv.template)) {
						// Built in
						template = templates[argv.template]
					} else {
						// Load file
						try {
							const { createJiti } = await import('jiti')
							// Templates can import metascope without a copy installed near them.
							const jiti = createJiti(import.meta.url, { virtualModules: { [name]: library } })
							const templateModule: unknown = await jiti.import(resolve(argv.template))
							if (
								typeof templateModule === 'object' &&
								templateModule !== null &&
								'default' in templateModule &&
								typeof templateModule.default === 'function'
							) {
								// Runtime-validated function from dynamic import; shape guaranteed by defineTemplate()
								const templateFunction = templateModule.default as Template<unknown>
								template = (context, data) => templateFunction(context, data)
							}

							if (typeof template !== 'function') {
								log.error(
									'Template file must export a function as default export. Use defineTemplate().',
								)
								process.exitCode = 1
								return
							}
						} catch (error) {
							log.error(
								`Failed to load template: ${error instanceof Error ? error.message : String(error)}`,
							)
							process.exitCode = 1
							return
						}
					}
				}

				try {
					const credentials =
						argv.githubToken === undefined || argv.githubToken === ''
							? undefined
							: { githubToken: argv.githubToken }
					const templateData: TemplateData = {
						...(argv.authorName && { authorName: argv.authorName }),
						...(argv.githubAccount && { githubAccount: argv.githubAccount }),
					}
					const sharedOptions = {
						absolute: argv.absolute,
						cache: argv.cache,
						credentials,
						offline: argv.offline,
						path: argv.path,
						recursive: argv.recursive,
						respectIgnored: argv.ignore,
						sources: argv.sources as SourceName[] | undefined,
						templateData,
						workspaces: argv.workspaces as boolean | string[] | undefined,
					}
					const result = template
						? await getMetadata({ ...sharedOptions, template })
						: await getMetadata(sharedOptions)

					// A scan that finds nothing has no result, which isn't valid JSON
					const output = result ?? {}

					// JSON output: pretty when TTY, compact when piped
					const json = process.stdout.isTTY
						? JSON.stringify(output, undefined, 2)
						: JSON.stringify(output)

					process.stdout.write(json + '\n')
				} catch (error) {
					log.error(
						`Metadata extraction failed: ${error instanceof Error ? error.message : String(error)}`,
					)
					process.exitCode = 1
				}
			},
		)
		.alias('h', 'help')
		.version(version)
		.alias('v', 'version')
		.help()
		.strict()
		.wrap(process.stdout.isTTY ? Math.min(120, yargsInstance.terminalWidth()) : 0)
		.parse()
}
