import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MetadataContext, SourceName, Template } from '../src/lib/metadata-types'
import type { TemplateName } from '../src/lib/templates'
import { getMetadata, sourceNames } from '../src/lib/metadata'
import { getTemplateRequirements, templates } from '../src/lib/templates'
import { server } from './mocks/server'

const templateNames = Object.keys(templates) as TemplateName[]
const templateData = { authorName: 'Jane Doe', githubAccount: 'jane-doe' }

/**
 * Records from sources that need a git repository or network access, or whose
 * fixture data is too sparse to affect every template that reads them. Values
 * differ from every other record, so a template that reads one shows it.
 */
const extraRecords: Partial<MetadataContext> = {
	dependencyUpdates: {
		data: { major: [{ name: 'left-pad', new: '2.0.0', old: '1.0.0' }], minor: [], patch: [] },
		extra: { libyears: 3, total: 1 },
		source: 'test',
	},
	gitConfig: {
		data: {
			config: {},
			remote: { origin: { url: 'https://github.com/jane-doe/from-git-config.git' } },
		},
		source: 'test',
	},
	github: {
		data: {
			createdAt: '2001-01-01T00:00:00Z',
			defaultBranch: 'from-github',
			description: 'From GitHub',
			hasIssuesEnabled: true,
			homepageUrl: 'https://example.com/from-github',
			isPrivate: false,
			licenseSpdxId: 'Zlib',
			primaryLanguage: 'Zig',
			pushedAt: '2002-01-01T00:00:00Z',
			releaseDateLatest: '2003-01-01T00:00:00Z',
			stargazerCount: 100,
			topics: ['from-github'],
			url: 'https://github.com/jane-doe/from-github',
		},
		source: 'test',
	},
	githubActions: {
		data: { file: 'ci.yml', lastRunConclusion: 'success', name: 'CI' },
		source: 'test',
	},
	gitStats: {
		data: {
			branchCurrent: 'from-git-stats',
			commitCount: 42,
			commitDateFirst: '2004-01-01T00:00:00Z',
			commitDateLast: '2005-01-01T00:00:00Z',
			commitHashLast: 'abc1234',
			isClean: true,
			tagNameNearest: 'v9.9.9',
			tagVersionDateLatest: '2006-01-01T00:00:00Z',
		},
		source: 'test',
	},
	nodeNpmRegistry: {
		data: {
			downloadsTotal: 1000,
			publishDateLatest: '2007-01-01T00:00:00Z',
			url: 'https://www.npmjs.com/package/from-npm',
		},
		source: 'test',
	},
	obsidianPluginRegistry: {
		data: { downloadCount: 2000, url: 'https://obsidian.md/plugins?id=from-obsidian' },
		source: 'test',
	},
	pythonPypiRegistry: {
		data: {
			downloadsMonthly: 3000,
			publishDateLatest: '2008-01-01T00:00:00Z',
			url: 'https://pypi.org/project/from-pypi',
		},
		source: 'test',
	},
	// Templates only need the scanned path to locate a readme in a subdirectory
	readmeFile: {
		data: { name: 'From Readme' },
		source: resolve('test/fixtures/all-sources/docs/readme.md'),
	},
	xcodeInfoPlist: {
		data: { description: 'From Xcode', operatingSystems: [], processorRequirements: [] },
		source: 'test',
	},
}

/**
 * Keep only the named sources, as if the rest had not run.
 */
function pickSources(context: MetadataContext, names: readonly SourceName[]): MetadataContext {
	return Object.fromEntries(names.map((name) => [name, context[name]])) as MetadataContext
}

describe('built-in template sources', { timeout: 30_000 }, () => {
	let context: MetadataContext

	beforeAll(async () => {
		const options = { offline: true, workspaces: false }
		const [fixture, library, sketch] = await Promise.all([
			getMetadata({ ...options, path: 'test/fixtures/all-sources' }),
			getMetadata({
				...options,
				path: 'test/fixtures/processing-library-properties',
				recursive: true,
				sources: ['processingLibraryProperties'],
			}),
			getMetadata({
				...options,
				path: 'test/fixtures/processing-sketch-properties',
				recursive: true,
				sources: ['processingSketchProperties'],
			}),
		])
		context = { ...fixture, ...library, ...sketch, ...extraRecords }
	})

	beforeEach(() => {
		// The versionJson template records the current time
		vi.useFakeTimers({ toFake: ['Date'] })
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it('should have a record to test for every source', () => {
		expect(sourceNames.filter((name) => context[name] === undefined)).toEqual([])
	})

	// A higher-priority source can hide a missing one, so each source is also
	// tried on its own
	it.each(templateNames)('should list every source that affects %s', (templateName) => {
		const template = templates[templateName]
		const required = getTemplateRequirements(template).sources ?? sourceNames
		const skipped = sourceNames.filter((name) => !required.includes(name))

		for (const names of [required, [], ...required.map((name) => [name])]) {
			expect(
				template(pickSources(context, [...names, ...skipped]), templateData),
				`with ${names.length === 1 ? names[0] : `${names.length} sources`}`,
			).toEqual(template(pickSources(context, names), templateData))
		}
	})
})

describe('built-in template scans', { timeout: 30_000 }, () => {
	const narrowedNames = ['codemeta', 'codemetaJson', 'metadata', 'project'] as const

	/**
	 * Scan this repository, and note whether that requested dependency versions
	 * and workflow runs, the two slowest things a template can skip.
	 */
	async function scan<T>(template: Template<T>) {
		const urls: string[] = []
		function recordUrl({ request }: { request: Request }) {
			urls.push(request.url)
		}

		server.events.on('request:start', recordUrl)
		try {
			const output = await getMetadata({ path: '.', template, templateData })
			return {
				output,
				requested: {
					dependencies: urls.some((url) => url.startsWith('https://registry.npmjs.org/zod')),
					workflows: urls.some((url) => url.includes('/actions/workflows/')),
				},
			}
		} finally {
			server.events.removeListener('request:start', recordUrl)
		}
	}

	let full: Awaited<ReturnType<typeof scan<Record<string, unknown>>>>

	beforeAll(async () => {
		// Every source runs for a custom template
		full = await scan((context, data) =>
			Object.fromEntries(narrowedNames.map((name) => [name, templates[name](context, data)])),
		)
	})

	it('should run every source for a custom template', () => {
		expect(full.requested).toEqual({ dependencies: true, workflows: true })
	})

	it.each([
		['codemeta', { dependencies: false, workflows: false }],
		['codemetaJson', { dependencies: false, workflows: false }],
		['metadata', { dependencies: false, workflows: false }],
		['project', { dependencies: true, workflows: false }],
	] as const)(
		'should skip requests for %s without changing its output',
		async (name, requested) => {
			const narrowed = await scan<unknown>(templates[name])
			expect(narrowed.output).toEqual(full.output[name])
			expect(narrowed.requested).toEqual(requested)
		},
	)
})
