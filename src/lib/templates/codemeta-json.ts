import { defineTemplate } from '../metadata-types'
import { normalizeCodeMeta } from '../sources/codemeta-json'
import { firstOf } from '../utilities/template-helpers'
import { codemeta as codemetaTemplate, collectSoftwareSuggestions } from './codemeta'

export type TemplateDataCodemetaJson = ReturnType<typeof codemetaJson>

/**
 * A JSON-friendly derivation of the `codemeta` template. Produces the same
 * aggregated metadata but parses it through a strict schema, stripping JSON-LD
 * artifacts (like `@context` and `@type`) to yield plain JSON suitable for
 * consumption by tools that don't care to understand JSON-LD.
 *
 * The one difference is that development dependencies are included, as
 * `softwareSuggestions`. CodeMeta 4.0 removed the term, but plain JSON isn't
 * bound to its vocabulary.
 *
 * This template also provides a handy baseline normalization abstraction for
 * the other templates.
 */
export const codemetaJson = defineTemplate((context, templateData) => {
	// Let the codemeta template do the heavy aggregation...
	const codemetaTemplateOutput = codemetaTemplate(context, templateData)
	return normalizeCodeMeta({
		...codemetaTemplateOutput,
		// Without the suggestions that the codemeta template moves here
		relatedSoftware: firstOf(context.codemetaJson)?.data.relatedSoftware,
		softwareSuggestions: collectSoftwareSuggestions(context),
	})
})
