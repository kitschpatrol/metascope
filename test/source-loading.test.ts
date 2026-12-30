import { expect, it, vi } from 'vitest'
import { getMetadata } from '../src/lib/metadata'
import { firstOf } from '../src/lib/utilities/template-helpers'

const loadDependency = vi.hoisted(() => vi.fn(() => ({})))
vi.mock('@kitschpatrol/tokei', loadDependency)
vi.mock('@mshibanami-org/xcode', loadDependency)
vi.mock('@octokit/core', loadDependency)
vi.mock('package-json', loadDependency)
vi.mock('pkg-types', loadDependency)
vi.mock('plist', loadDependency)
vi.mock('read-pyproject', loadDependency)
vi.mock('remark-parse', loadDependency)
vi.mock('updates', loadDependency)
vi.mock('web-tree-sitter', loadDependency)

it('loads only dependencies needed for the selected sources and files', async () => {
	const result = await getMetadata({
		offline: true,
		path: 'test/fixtures/workspaces',
		sources: [
			'dependencyUpdates',
			'github',
			'githubActions',
			'nodeNpmRegistry',
			'nodePackageJson',
			'pythonPyprojectToml',
			'pythonSetupPy',
			'readmeFile',
			'rubyGemspec',
			'xcodeInfoPlist',
			'xcodeProjectPbxproj',
		],
	})

	expect(firstOf(result.nodePackageJson)?.data.name).toBeDefined()
	expect(loadDependency).not.toHaveBeenCalled()
})
