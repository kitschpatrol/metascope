export { setLogger } from './log'
export { getMetadata, sourceNames } from './metadata'
export { DEFAULT_GET_METADATA_OPTIONS, defineTemplate } from './metadata-types'
export type {
	Credentials,
	GetMetadataOptions,
	GetMetadataTemplateOptions,
	MetadataContext,
	SourceName,
	Template,
	TemplateData,
} from './metadata-types'

export { getDefaultCacheDirectory, isRemoteRepositoryUrl } from './remote-repository'
export type { RemoteRepositoryInfo } from './remote-repository'
export type { OneOrMany, SourceRecord } from './source'
export type { TemplateDataCodemeta } from './templates/codemeta'
export type { TemplateDataCodemetaJson } from './templates/codemeta-json'
export type { TemplateDataFrontmatter } from './templates/frontmatter'
export { templates } from './templates/index'
export type { TemplateDataMetadata } from './templates/metadata'
export type { TemplateDataProject } from './templates/project'
export type { TemplateDataVersionJson } from './templates/version-json'
export { setGrammarDirectory } from './utilities/grammar-directory'

export * as helpers from './utilities/template-helpers'
