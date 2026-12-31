import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { exec } from 'tinyexec'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { run } from '../src/bin/command'

const builtCli = resolve('dist/bin/cli.js')
const originalDirectory = process.cwd()

// The project has no copy of metascope, as with a global install.
const template = `
import { defineTemplate, helpers } from 'metascope'

type Result = { custom?: string }
export default defineTemplate(({ nodePackageJson }): Result => ({
	custom: helpers.firstOf(nodePackageJson)?.data.name,
}))
`

let project: string

/** Run the command in this process and parse what it prints. */
async function runCommand(...commandArguments: string[]): Promise<unknown> {
	vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'metascope', ...commandArguments])
	const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
	await run()
	return JSON.parse(write.mock.calls.map(([chunk]) => String(chunk)).join(''))
}

beforeEach(async () => {
	project = await realpath(await mkdtemp(join(tmpdir(), 'metascope-cli-')))
	await exec('git', ['init', '-q'], { nodeOptions: { cwd: project }, throwOnError: true })
	await mkdir(join(project, 'generated'))
	await Promise.all([
		writeFile(join(project, '.gitignore'), 'generated/\n'),
		writeFile(join(project, 'package.json'), '{ "name": "demo", "version": "1.0.0" }'),
		writeFile(join(project, 'generated', 'output.txt'), ''),
		writeFile(join(project, 'my-template.ts'), template),
	])
})

afterEach(async () => {
	vi.restoreAllMocks()
	process.chdir(originalDirectory)
	await rm(project, { force: true, recursive: true })
})

describe('command', () => {
	it.each([
		{ expected: 2, flags: [] },
		{ expected: 2, flags: ['--ignore'] },
		{ expected: 3, flags: ['--no-ignore'] },
	])('should count $expected files with flags $flags', async ({ expected, flags }) => {
		const result = await runCommand(project, '--offline', ...flags, '--sources', 'file-stats')
		expect(result).toMatchObject({ fileStats: { data: { totalFileCount: expected } } })
	})

	it('should print an empty object when a scan finds nothing', async () => {
		expect(await runCommand(project, '--offline', '--sources', 'readme-file')).toEqual({})
	})

	it.each(['./my-template.ts', 'my-template.ts'])(
		'should load %s from the working directory',
		async (path) => {
			process.chdir(project)
			expect(await runCommand('--offline', '--template', path)).toEqual({ custom: 'demo' })
		},
	)
})

// Bundling can drop the command or files that jiti loads at runtime, which
// only shows up in a build. CI builds before it runs the tests.
describe.skipIf(!existsSync(builtCli))('built CLI', () => {
	it('should load a TypeScript template', async () => {
		const { stdout } = await exec(
			process.execPath,
			[builtCli, '--offline', '--template', './my-template.ts'],
			{ nodeOptions: { cwd: project }, throwOnError: true },
		)
		expect(JSON.parse(stdout)).toEqual({ custom: 'demo' })
	})
})
