import { describe, expect, it } from 'vitest'
import { mergeCodemetaDependencies, toDependencyLd } from '../src/lib/utilities/codemeta-helpers'

describe('mergeCodemetaDependencies', () => {
	it('should keep a version the manifest sets over the codemeta.json version', () => {
		const result = mergeCodemetaDependencies(
			[toDependencyLd('Servo', { version: '1.0.0' })],
			[
				toDependencyLd('servo', {
					url: 'https://example.com/servo',
					version: '2.0.0',
				}),
			],
		)
		expect(result).toEqual([
			{
				'@type': 'SoftwareApplication',
				name: 'Servo',
				url: 'https://example.com/servo',
				version: '1.0.0',
			},
		])
	})

	it('should append codemeta.json entries that match no manifest entry', () => {
		const result = mergeCodemetaDependencies(
			[toDependencyLd('com.example.osc', { identifier: 'com.example.osc' })],
			[toDependencyLd('Cinder', { version: '0.9.1dev' })],
		)
		expect(result.map((dependency) => dependency.name)).toEqual(['com.example.osc', 'Cinder'])
	})

	it('should match each codemeta.json entry at most once', () => {
		const result = mergeCodemetaDependencies(
			[
				toDependencyLd('a', { identifier: 'shared' }),
				toDependencyLd('b', { identifier: 'shared' }),
			],
			[toDependencyLd('Shared', { identifier: 'shared', version: '1.0.0' })],
		)
		expect(result).toEqual([
			{ '@type': 'SoftwareApplication', identifier: 'shared', name: 'a', version: '1.0.0' },
			{ '@type': 'SoftwareApplication', identifier: 'shared', name: 'b' },
		])
	})
})
