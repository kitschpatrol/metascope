import { expect, it, vi } from 'vitest'
import { firstOf } from '../src/lib/utilities/template-helpers'

const loadDependency = vi.hoisted(() => vi.fn(() => ({})))
const loadForScan = vi.hoisted(() =>
	vi.fn(async (loadOriginal: () => Promise<Record<string, unknown>>) => loadOriginal()),
)
vi.mock('@kitschpatrol/tokei', loadDependency)
vi.mock('@mshibanami-org/xcode', loadDependency)
vi.mock('@octokit/core', loadDependency)
vi.mock('fast-xml-parser', loadDependency)
vi.mock('find-workspaces', loadForScan)
vi.mock('package-json', loadDependency)
vi.mock('pkg-types', loadDependency)
vi.mock('plist', loadDependency)
vi.mock('read-pkg', loadForScan)
vi.mock('read-pyproject', loadDependency)
vi.mock('remark-parse', loadDependency)
vi.mock('smol-toml', loadDependency)
vi.mock('updates', loadDependency)
vi.mock('web-tree-sitter', loadDependency)
vi.mock('yaml', loadDependency)

it('loads only dependencies needed for the selected sources and files', async () => {
	// Vitest clears mock calls before each test, so import the library here to
	// notice dependencies that load with it.
	const { getMetadata } = await import('../src/lib/metadata')
	expect(loadForScan).not.toHaveBeenCalled()

	const result = await getMetadata({
		offline: true,
		path: 'test/fixtures/workspaces',
		sources: [
			'cinderCinderblockXml',
			'dependencyUpdates',
			'github',
			'githubActions',
			'goGoreleaserYaml',
			'javaPomXml',
			'metadataFile',
			'nodeNpmRegistry',
			'nodePackageJson',
			'openframeworksInstallXml',
			'publiccodeYaml',
			'pythonPyprojectToml',
			'pythonSetupPy',
			'readmeFile',
			'rubyGemspec',
			'rustCargoToml',
			'xcodeInfoPlist',
			'xcodeProjectPbxproj',
		],
	})

	expect(firstOf(result.nodePackageJson)?.data.name).toBeDefined()
	expect(loadDependency).not.toHaveBeenCalled()
	expect(loadForScan).toHaveBeenCalledTimes(2)
})
