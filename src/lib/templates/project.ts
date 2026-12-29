/* eslint-disable complexity */

import type { SourceName } from '../metadata-types'
import { defineTemplate } from '../metadata-types'
import {
	firstOf,
	hasDependencyWithId,
	isAuthoredBy,
	isOnGithubAccountOf,
	toBasicLicenses,
	toLocalUrl,
	toStatusLegacy,
	usesPnpm,
} from '../utilities/template-helpers'
import { codemetaSources } from './codemeta'
import { codemetaJson as codemetaJsonTemplate } from './codemeta-json'

export type TemplateDataProject = ReturnType<typeof project>

/**
 * Codemeta sources that only supply fields this template leaves out: the
 * programming language, publication date, and download URL.
 */
const unusedSources = new Set<SourceName>(['codeStats', 'pythonPypiRegistry'])

/**
 * Sources that can affect this template's output.
 */
export const projectSources: SourceName[] = [
	...codemetaSources.filter((name) => !unusedSources.has(name)),
	'dependencyUpdates',
]

/**
 * Legacy structure used in AllWork desktop app
 */
export const project = defineTemplate((context, templateData) => {
	// Let the codemeta template do the heavy aggregation...
	const codemeta = codemetaJsonTemplate(context, templateData)

	const dependencyUpdates = firstOf(context.dependencyUpdates)
	const github = firstOf(context.github)?.data
	const gitStats = firstOf(context.gitStats)?.data
	const metascope = context.metascope?.data
	const nodeNpmRegistry = firstOf(context.nodeNpmRegistry)?.data
	const nodePackageJson = firstOf(context.nodePackageJson)

	return {
		description: codemeta.description,
		firstCommitDate: gitStats?.commitDateFirst,
		gitHubLink: github?.url,
		gitHubStarCount: github?.stargazerCount,
		gitIsClean: gitStats?.isClean,
		gitIsDirty: gitStats?.isDirty,
		gitRemoteCount: gitStats?.remoteCount,
		homepage: github?.homepageUrl ?? codemeta.url ?? github?.url,
		isAuthoredByMe: isAuthoredBy(codemeta.author, templateData.authorName),
		isOnMyGitHub: isOnGithubAccountOf(codemeta.codeRepository, templateData.githubAccount),
		isOnNpm: nodeNpmRegistry?.url !== undefined,
		isPublic: github !== undefined && !github.isPrivate,
		isRemoteAhead: gitStats?.isRemoteAhead,
		issueCount: github?.issueCountOpen,
		lastCommitDate: gitStats?.commitDateLast,
		license: toBasicLicenses(codemeta.license ?? github?.licenseSpdxId)?.at(0),
		majorUpdateCount: dependencyUpdates?.data.major?.length ?? 0,
		majorUpdateList: dependencyUpdates?.data.major?.map((value) => value.name),
		npmDownloadCount: nodeNpmRegistry?.downloadsTotal,
		readmePath: toLocalUrl(codemeta.readme, metascope?.options.path),
		repositoryPath:
			metascope?.options.path === undefined ? undefined : `file://${metascope.options.path}`,
		semverUpdateCount: undefined, // TODO, Not well supported by `updates` package
		semverUpdateList: undefined, // TODO, Not well supported by `updates` package
		tags: codemeta.keywords,
		title: codemeta.name,
		type: toStatusLegacy(
			codemeta.codeRepository,
			codemeta.author,
			templateData.authorName,
			templateData.githubAccount,
		),
		usesPnpm: usesPnpm(nodePackageJson),
		usesSharedConfig: hasDependencyWithId('@kitschpatrol/shared-config', codemeta),
		version: codemeta.version,
	}
})
