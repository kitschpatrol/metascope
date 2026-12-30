/**
 * Source and parser for README files.
 *
 * Extracts the first H1 heading from a markdown README as the project name.
 * Uses `unified` + `remark-parse` to build an mdast (Markdown Abstract Syntax
 * Tree) and walks it to find the first depth-1 heading.
 */

import type { Nodes, PhrasingContent } from 'mdast'
import { matter } from 'gray-matter-es'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { z } from 'zod'
import type { OneOrMany, SourceRecord } from '../source'
import { getMatches } from '../file-matching'
import { defineSource } from '../source'

// ─── Schema ─────────────────────────────────────────────────────────

const readmeSchema = z.object({
	/** YAML frontmatter key-value pairs, if present. */
	frontmatter: z.record(z.string(), z.unknown()).optional(),
	/** Project name extracted from the first H1 heading. */
	name: z.string(),
})

export type Readme = z.infer<typeof readmeSchema>

export type ReadmeFileData = OneOrMany<SourceRecord<Readme>> | undefined

// ─── Helpers ─────────────────────────────────────────────────────────

/**
 * Recursively extract plain text from mdast phrasing content.
 */
function extractText(nodes: Nodes[] | PhrasingContent[]): string {
	return nodes
		.map((node) => {
			if ('value' in node) {
				return node.value
			}

			return 'children' in node ? extractText(node.children) : ''
		})
		.join('')
		.trim()
}

/**
 * Reusable markdown parser — processor config is stateless, only the AST is
 * per-call.
 */
const markdownParser = unified().use(remarkParse)

// ATX headings end at a line break. Require it to be inside the prefix so
// even a very long heading cannot be truncated.
const H1_LINE = /(?:^|[\r\n]) {0,3}#[\t ][^\r\n]*(?=[\r\n])/v

/**
 * Extract the text content of the first H1 heading from markdown.
 */
function extractFirstH1(markdown: string): string | undefined {
	// Most READMEs start with a title. Let remark check the block context
	// and parse inline markup without building an AST for the rest of the
	// document. Links or images may depend on definitions anywhere in it.
	const line = H1_LINE.exec(markdown.slice(0, 4096))
	if (line) {
		const prefix = markdown.slice(0, line.index + line[0].length)
		if (!prefix.includes('[')) {
			const title = parseFirstH1(prefix)
			if (title !== undefined) {
				return title
			}
		}
	}

	return parseFirstH1(markdown)
}

function parseFirstH1(markdown: string): string | undefined {
	const tree = markdownParser.parse(markdown)

	for (const node of tree.children) {
		if (node.type !== 'heading' || node.depth !== 1) {
			continue
		}

		const text = extractText(node.children)
		if (text.length > 0) {
			return text
		}
	}

	return undefined
}

// ─── Parser ──────────────────────────────────────────────────────────

/** Pattern matching README filenames (case-insensitive, optional extension). */
export const readmePattern = /^readme(\.\w+)?$/iv

/**
 * Parse a README file's content.
 *
 * @param content - Raw file content (markdown).
 *
 * @returns Parsed metadata, or `undefined` if no H1 heading is found.
 */
export function parse(content: string): Readme | undefined {
	const { content: markdown, data } = matter(content)
	const name = extractFirstH1(markdown)
	if (name === undefined || name === '') {
		return undefined
	}

	return readmeSchema.parse({
		frontmatter: Object.keys(data).length > 0 ? data : undefined,
		name,
	})
}

// ─── Source ──────────────────────────────────────────────────────────

export const readmeFileSource = defineSource<'readmeFile'>({
	async discover(context) {
		return getMatches(context.options, ['README', 'README.*'])
	},
	key: 'readmeFile',
	async parse(input, context) {
		const content = await readFile(resolve(context.options.path, input), 'utf8')
		const data = parse(content)
		return data === undefined ? undefined : { data, source: input }
	},
	phase: 1,
})
