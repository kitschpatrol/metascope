<!-- title -->

# metascope

<!-- /title -->

<!-- badges -->

[![NPM Package metascope](https://img.shields.io/npm/v/metascope.svg)](https://www.npmjs.com/package/metascope)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/license/mit)
[![CI](https://github.com/kitschpatrol/metascope/actions/workflows/ci.yml/badge.svg)](https://github.com/kitschpatrol/metascope/actions/workflows/ci.yml)
[![Homebrew](https://img.shields.io/badge/Homebrew-kitschpatrol%2Ftap%2Fmetascope-FBB040?logo=homebrew&logoColor=white)](https://github.com/kitschpatrol/homebrew-tap/blob/HEAD/Formula/metascope.rb)

<!-- /badges -->

<!-- short-description -->

**CLI tool and TypeScript library to easily extract metadata from all kinds of software repositories.**

<!-- /short-description -->

> [!NOTE]
>
> Metascope is under development. Expect breaking changes until a 1.0 release.

## Overview

Metascope aggregates metadata from a code repository into a single monolithic JSON object. Given a project directory or a remote git URL, it checks multiple sources in parallel — local git history, package manifests, the GitHub API, the NPM registry, lines of code analysis, and more — and returns a JSON object containing everything it could find.

From there, an (optional) template system lets you refine and transform the output to reflect exactly which fields you need, useful for archival purposes, populating dashboards, or feeding data into other tools. The template system also provides a spec-compliant implementation of the [CodeMeta](https://codemeta.github.io/) vocabulary, allowing easy generation of `codemeta.json` files for a semantically normalized view of a variety of project types.

Highlights:

- **A wide net**\
  Metascope pulls project metadata from many available sources: `package.json`, `pyproject.toml`, NPM, PyPI, GitHub, git, filesystem stats, and [more](#sources).

- **Graceful degradation**\
  Each source checks its own availability before extraction. Missing tools, unavailable APIs, or absent credentials are silently skipped — you always get back whatever data _is_ available within the constraints of the calling context.

- **Parallel extraction**\
  After an initial codemeta pass for discovery hints (package name, repository URL, keywords), all remaining sources are checked and extracted concurrently.

- **Typed templates**\
  The `defineTemplate()` helper provides full autocomplete on available fields. TypeScript infers the return type from your template function, so `getMetadata()` returns exactly the shape you need.

- **CLI and library**\
  Use it as a command-line tool for quick inspection or pipe-friendly JSON output, or import it as a library for programmatic access with full type safety.

Metascope is implemented in TypeScript, ships as ESM, and bundles complete type definitions.

If you just want to easily integrate metadata generation as part of your bundler's build process in a web project, take a look at the [unplugin-metascope](https://github.com/kitschpatrol/unplugin-metascope) project.

## Getting started

<!-- dependencies -->

### Dependencies

- [Node.js](https://nodejs.org/) 24.16.0 or newer (specifically `^24.16.0 || >=26.3.0`)

<!-- /dependencies -->

Metascope also requires a recent version of [git](https://git-scm.com/) on your path for quickly identifying ignored files and aggregating repository statistics.

Optional external tools:

- [GitHub CLI](https://cli.github.com)\
  Used as a fallback for GitHub API authentication if no token is provided via `--github-token` or `$GITHUB_TOKEN`. It's trivially installed from [Homebrew](https://brew.sh/): `brew install gh`.

<!-- install -->

### Installation

There are several ways to install metascope depending on how you're planning to use it:

#### CLI

Run it once without installing:

```sh
npx metascope
```

Or install it globally with Homebrew:

```sh
brew install kitschpatrol/tap/metascope
```

Or install it globally with npm:

```sh
npm install --global metascope
```

#### Library

Add it to your project to import the TypeScript API. This also puts the `metascope` CLI on your project's path:

```sh
npm install metascope
```

<!-- /install -->

## Usage

### CLI

<!-- cli-help -->

#### Commands

##### Command: `metascope`

Extract metadata from a code repository.

Usage:

```txt
metascope [path]
```

| Positional Argument | Description                                                                                                                                                                      | Type     | Default |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------- |
| `path`              | Project directory path, or a remote git repository URL (e.g. `https://github.com/owner/repo`) to clone and scan. Append `#<ref>` to a URL to check out a branch, tag, or commit. | `string` | `"."`   |

| Option                 | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Type      | Default |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------- |
| `--template`<br>`-t`   | Built-in template name (`codemeta`, `codemetaJson`, `frontmatter`, `metadata`, `project`, `versionJson`) or path to a custom template file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `string`  |         |
| `--github-token`       | GitHub API token (or set `$GITHUB_TOKEN`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `string`  |         |
| `--author-name`        | Optional author name(s) for ownership checks in templates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `array`   |         |
| `--github-account`     | Optional GitHub account name(s) for ownership checks in templates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `array`   |         |
| `--absolute`           | Output absolute paths. Use `--no-absolute` for relative paths.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `boolean` | `true`  |
| `--offline`            | Skip sources requiring network requests. Remote repository URLs are scanned from the cache if available, without fetching updates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `boolean` | `false` |
| `--cache`              | Keep clones of remote repositories in the platform cache directory (e.g. `~/Library/Caches/metascope` on macOS) so later runs only fetch updates. Use `--no-cache` to clone into a temporary directory that is deleted when metascope exits.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `boolean` | `true`  |
| `--sources`<br>`-s`    | Only run specific metadata sources (`arduino-library-properties`, `cinder-cinderblock-xml`, `codemeta-json`, `git-config`, `go-go-mod`, `go-goreleaser-yaml`, `java-pom-xml`, `license-file`, `metadata-file`, `metascope`, `node-package-json`, `obsidian-plugin-manifest-json`, `openframeworks-addon-config-mk`, `openframeworks-install-xml`, `processing-library-properties`, `processing-sketch-properties`, `publiccode-yaml`, `python-pkg-info`, `python-pyproject-toml`, `python-setup-cfg`, `python-setup-py`, `readme-file`, `ruby-gemspec`, `rust-cargo-toml`, `xcode-info-plist`, `xcode-project-pbxproj`, `github-actions`, `code-stats`, `dependency-updates`, `file-stats`, `git-stats`, `github`, `node-npm-registry`, `obsidian-plugin-registry`, `python-pypi-registry`); defaults to all, unless a built-in template defines a narrower selection. Sources passed here replace the template's selection. | `array`   |         |
| `--ignore`             | Leave files ignored by `.gitignore` out of the file tree. Use `--no-ignore` to include them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `boolean` | `true`  |
| `--recursive`<br>`-r`  | Search for metadata files recursively in subdirectories                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `boolean` | `false` |
| `--workspaces`<br>`-w` | Include workspace-specific metadata in monorepos; pass a `boolean` to enable or disable auto-detection, or pass one or more `string`s to explicitly define workspace paths                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |           | `true`  |
| `--verbose`            | Run with verbose logging                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `boolean` | `false` |
| `--help`<br>`-h`       | Show help                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `boolean` |         |
| `--version`<br>`-v`    | Show version number                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `boolean` |         |

<!-- /cli-help -->

#### Examples

##### Basic metadata extraction

Extract all available metadata from the current directory:

```sh
metascope
```

Output is pretty-printed JSON when writing to a terminal, compact JSON when piped.

##### Scan a specific directory

```sh
metascope /path/to/project
```

##### Scan a remote repository

Pass a git URL instead of a path and metascope clones it into a local cache, then scans the clone. GitHub, GitLab, and any other git host work, over HTTPS or SSH:

```sh
metascope https://github.com/kitschpatrol/metascope
metascope git@github.com:kitschpatrol/metascope.git
```

Append `#<ref>` to scan a specific branch, tag, or commit, or paste a GitHub `/tree/` URL to scan a subdirectory at a given ref:

```sh
metascope https://github.com/kitschpatrol/metascope#v0.12.0
metascope https://github.com/kitschpatrol/metascope/tree/main/src/lib
```

See [remote repositories](#remote-repositories) for details on caching.

##### Use a built-in template

```sh
metascope --template project
```

##### Pass template data for ownership checks

Some preset templates return information based on the (relative) ownership status of a repo. This requires additional context data, which can be passed in via additional CLI flags:

```sh
metascope --template project --author-name "Jane Doe" --github-account janedoe
```

Multiple values are supported:

```sh
metascope --template project --author-name "Jane Doe" "John Doe" --github-account janedoe johndoe
```

##### Use a custom template file

```sh
metascope --template ./my-template.ts
```

Where `my-template.ts` might look like:

```ts
import { defineTemplate, helpers } from 'metascope'

export default defineTemplate(({ codemetaJson, github, gitStats }) => {
  const codemeta = helpers.firstOf(codemetaJson)
  const git = helpers.firstOf(gitStats)
  const gh = helpers.firstOf(github)
  return {
    commits: git?.data.commitCount,
    name: codemeta?.data.name,
    stars: gh?.data.stargazerCount,
    version: codemeta?.data.version,
  }
})
```

##### Run only specific sources

Extract metadata from only the sources you need, skipping everything else for faster results:

```sh
metascope --sources node-package-json git-stats
```

##### Pipe compact JSON to another tool

```sh
metascope | jq '.github.data.stargazerCount'
```

##### Provide a GitHub token

An optional GitHub token can allow access to metadata about private repositories, and raises the request limit if you're operating on a large collection of repositories:

```sh
metascope --github-token ghp_xxxxxxxxxxxx
```

Or set the `GITHUB_TOKEN` environment variable, or authenticate via `gh auth login`. Metascope will attempt to find a credential without bothering you.

##### Verbose logging

```sh
metascope --verbose
```

Logs source availability checks, extraction durations, and other diagnostics to stderr.

### Library

The `metascope` library exports `getMetadata` as its primary function, `defineTemplate` for type-safe template authoring, and a `helpers` namespace with utility functions for working with metadata in templates.

The `helpers` export is an ES module namespace with a null prototype and cannot be extended. Use `Object.hasOwn(helpers, 'firstOf')` to check exports, or `{ ...helpers, customHelper }` to create an extensible helper collection.

#### `getMetadata`

```ts
// Without a template — returns full MetadataContext
function getMetadata(options: GetMetadataOptions): Promise<MetadataContext>

// With a template — returns the template's return type
function getMetadata<T>(options: GetMetadataTemplateOptions<T>): Promise<T>
```

The function accepts a project directory path, optional credentials, and an optional template (a built-in name or a template function). It returns a promise resolving to either the full `MetadataContext` or the shaped output of your template.

All `undefined` values are removed from the output before returning, and sources that found nothing are omitted. Source records in the full `MetadataContext` keep their empty arrays and objects, so a template applied to serialized output gives the same result as one passed to `getMetadata`. Template output also drops empty arrays and objects.

To run only a subset of sources, pass a `sources` array with the desired source key names. When omitted, all sources run, unless a built-in template defines a narrower selection. This is useful for faster extraction when you only need specific data:

```ts
const result = await getMetadata({
  path: '.',
  sources: ['nodePackageJson', 'gitStats'],
})
```

Templates can be combined with the `sources` option. The sources you pass always win: they replace a built-in template's own selection, and the two are never merged. Template fields that rely on a source you leave out will be missing data.

Git metadata comes from the repository that `path` belongs to, even if its root is above `path`, so you can scan one package or site in a monorepo. The `recursive` and `workspaces` options add any repositories below `path` after it. A repository above `path` is skipped if it doesn't track any files there, such as for a dependency in `node_modules`, a new package you haven't run `git add` on, or a project inside a home directory that is itself a repository.

These values describe the whole repository, not only the scanned directory. For example, `gitStats` counts every commit and tracked file in a monorepo, while `fileStats` only counts files in the package. Check the `source` of a `gitStats` record to see which repository it describes.

#### `defineTemplate`

```ts
function defineTemplate<T>(
  transform: (context: MetadataContext, templateData: TemplateData) => T,
): Template<T>
```

An identity wrapper that provides autocomplete and type inference when authoring templates. The optional second `templateData` argument provides user-supplied values (like author names or GitHub accounts) for parameterized ownership checks. Templates that don't need it can simply ignore the argument. Template developers can pass additional values as needed.

#### Examples

##### Get all metadata

```ts
import { getMetadata, helpers } from 'metascope'

const metadata = await getMetadata({ path: '.' })
console.log(helpers.firstOf(metadata.codemetaJson)?.data.name)
console.log(helpers.firstOf(metadata.github)?.data.stargazerCount)
console.log(helpers.firstOf(metadata.gitStats)?.data.commitCount)
```

_See [output sample](./docs/metascope-basic.json) for this repository._

##### Get metadata from specific sources only

```ts
import { getMetadata, helpers } from 'metascope'

const metadata = await getMetadata({
  path: '.',
  sources: ['nodePackageJson', 'licenseFile'],
})

// Only the requested sources are populated
console.log(helpers.firstOf(metadata.nodePackageJson)?.data.name)
console.log(helpers.firstOf(metadata.licenseFile)?.data.match?.spdxId)
// Other sources are undefined
console.log(metadata.github) // Undefined
```

License files report exact matches, explicit references, modified candidates, or uncertain candidates. Check `data.type` and `data.match.status` before treating a candidate as a license declaration. See [license matching](./docs/license-matching.md) for details.

##### Get shaped metadata via a template

```ts
import { defineTemplate, getMetadata, helpers } from 'metascope'

const template = defineTemplate(({ codemetaJson, github }) => ({
  name: helpers.firstOf(codemetaJson)?.data.name,
  stars: helpers.firstOf(github)?.data.stargazerCount,
}))

// Result is typed as { name: ..., stars: ... }
const result = await getMetadata({ path: '.', template })
```

##### Provide credentials

```ts
import { getMetadata } from 'metascope'

const metadata = await getMetadata({
  credentials: { githubToken: 'ghp_xxxxxxxxxxxx' },
  path: '.',
})
```

Credential resolution follows a precedence chain: explicit options > environment variables > CLI tool fallbacks (e.g. `gh auth token`). This makes metascope work in both CI environments and local development without configuration.

##### Pass template data

```ts
import { defineTemplate, getMetadata, helpers } from 'metascope'

const template = defineTemplate(({ codemetaJson }, { authorName }) => {
  const codemeta = helpers.firstOf(codemetaJson)
  return {
    isAuthoredByMe: codemeta?.data.author?.some((a) => a.name === authorName),
    name: codemeta?.data.name,
  }
})

const result = await getMetadata({
  path: '.',
  template,
  templateData: { authorName: 'Jane Doe' },
})
```

##### Use a built-in template

```ts
import { getMetadata } from 'metascope'

const result = await getMetadata({ path: '.', template: 'frontmatter' })
```

##### Scan a remote repository

```ts
import { getMetadata, helpers } from 'metascope'

const metadata = await getMetadata({
  path: 'https://github.com/kitschpatrol/metascope#main',
})

// The scanned commit is recorded alongside the scan options
console.log(metadata.metascope?.data.remote?.commit)
console.log(helpers.firstOf(metadata.gitStats)?.data.commitCount)
```

Pass `cache: false` to clone into a temporary directory that is deleted when `getMetadata` returns. See [remote repositories](#remote-repositories) for details.

### Remote repositories

When `path` is a git URL rather than a local directory, metascope clones the repository and scans the clone. The following forms are recognized:

- `https://github.com/owner/repo` (with or without `.git`), and the same for any other host
- `git@github.com:owner/repo.git` and `ssh://git@github.com/owner/repo.git`
- `git://` and `file://` URLs, and `git+https://` / `git+ssh://` as found in `package.json` repository fields
- `<url>#<ref>` to check out a branch, tag, or commit instead of the default branch
- GitHub `/tree/<ref>/<path>` and `/blob/<ref>/<path>` URLs, which set the ref and scope the scan to the subdirectory (`/commit/<sha>`, `/commits/<ref>`, and `/releases/tag/<tag>` URLs set the ref as well)

Bare `owner/repo` shorthand is _not_ treated as a URL, since it is a valid relative path.

Clones use git's partial clone feature (`--filter=blob:none`), so the full commit history is downloaded for git statistics while file contents are only fetched for the tree that is checked out. Clones are kept in a cache directory and reused: later runs against the same repository do a `git fetch` to pick up new commits instead of cloning again. Pass `--offline` to skip the fetch and scan whatever is cached.

The cache lives in the platform cache directory:

| Platform | Default cache directory                             |
| -------- | --------------------------------------------------- |
| macOS    | `~/Library/Caches/metascope`                        |
| Linux    | `$XDG_CACHE_HOME/metascope` or `~/.cache/metascope` |
| Windows  | `%LOCALAPPDATA%\metascope\Cache`                    |

Each repository gets its own subdirectory under `repos/`, keyed by host and repository path. Delete the cache directory (or a single repository within it) at any time to free space; it will be recreated on the next run. Concurrent runs against the same repository are serialized with a lock file, so running metascope over a list of repositories in parallel is safe.

If you'd rather not keep anything around, pass `--no-cache` (or `cache: false` in the API). The repository is then cloned into a temporary directory that is deleted as soon as the scan finishes, whether it succeeds or fails. Every run is a fresh clone in this mode, and it can't be combined with `--offline`, since there is nothing cached to scan.

Cloning uses your regular git credentials (SSH keys, credential helpers), so private repositories work wherever `git clone` would. Git is run non-interactively and will fail rather than prompt for a password. The `--github-token` option only applies to the GitHub API source, not to cloning.

In the output, the `metascope` source records the clone URL, requested ref, and the commit that was scanned under `remote`. Note that `source` paths point into the cache directory; pass `--no-absolute` for paths relative to the repository root.

## Sources

Metascope extracts data from a wide range of data sources:

### Local Files

| Ecosystem  | Organization                                                                                            | Metascope Key                 | Source Specifications                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agnostic   |                                                                                                         | `readmeFile`                  | `README.md` (and variants)                                                                                                                                                         |
| Agnostic   | [CodeMeta (v1)](https://codemeta.github.io/)                                                            | `codemetaJson`                | [`codemeta.json`](https://raw.githubusercontent.com/codemeta/codemeta/1.0/codemeta.jsonld)                                                                                         |
| Agnostic   | [CodeMeta (v2)](https://codemeta.github.io/)                                                            | `codemetaJson`                | [`codemeta.json`](https://raw.githubusercontent.com/codemeta/codemeta/2.0/codemeta.jsonld)                                                                                         |
| Agnostic   | [CodeMeta (v3.1)](https://codemeta.github.io/)                                                          | `codemetaJson`                | [`codemeta.json`](https://raw.githubusercontent.com/codemeta/codemeta/3.1/codemeta.jsonld)                                                                                         |
| Agnostic   | [CodeMeta (v3)](https://codemeta.github.io/)                                                            | `codemetaJson`                | [`codemeta.json`](https://raw.githubusercontent.com/codemeta/codemeta/3.0/codemeta.jsonld)                                                                                         |
| Agnostic   | [CodeMeta (v4)](https://codemeta.github.io/)                                                            | `codemetaJson`                | [`codemeta.json`](https://raw.githubusercontent.com/codemeta/codemeta/4.0/codemeta.jsonld)                                                                                         |
| Agnostic   | [Documented below](#about-metadatajson)                                                                 | `metadataFile`                | `metadata.json` (and `.yaml` / `.yml` variants)                                                                                                                                    |
| Agnostic   | [Git](https://git-scm.com/)                                                                             | `gitConfig`                   | `.git/config`                                                                                                                                                                      |
| Agnostic   | [GitHub Actions](https://docs.github.com/en/actions)                                                    | `githubActions`               | [`.github/workflows/*.{yml,yaml}`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) (latest run status fetched from the GitHub API when online) |
| Agnostic   | [Public Code](https://www.publiccode.net/)                                                              | `publiccodeYaml`              | [`publiccode.yml`](https://publiccodeyml.github.io/v0/schema.core.html) (Also matches `.yaml`)                                                                                     |
| Agnostic   | [SPDX](https://spdx.dev/)                                                                               | `licenseFile`                 | `LICENSE`, `LICENCE`, `COPYING`, `UNLICENSE` (and `.md`/`.txt` variants)                                                                                                           |
| Apple      | [Apple Info.plist](https://developer.apple.com/documentation/bundleresources/information-property-list) | `xcodeInfoPlist`              | [`Info.plist`](https://developer.apple.com/documentation/bundleresources/information-property-list) (Also matches `*-Info.plist`, at the root or one directory down)               |
| Apple      | [Xcode Project](https://developer.apple.com/xcode/)                                                     | `xcodeProjectPbxproj`         | [`*.xcodeproj/project.pbxproj`](https://developer.apple.com/documentation/xcode)                                                                                                   |
| C++        | [Arduino Library](https://docs.arduino.cc/arduino-cli/library-specification/)                           | `arduinoLibraryProperties`    | [`library.properties`](https://docs.arduino.cc/arduino-cli/library-specification/)                                                                                                 |
| C++        | [Cinder CinderBlock](https://libcinder.org/docs/guides/cinder-blocks/index.html)                        | `cinderCinderblockXml`        | [`cinderblock.xml`](https://libcinder.org/docs/guides/cinder-blocks/index.html)                                                                                                    |
| C++        | [openFrameworks Addon (Legacy)](https://openframeworks.cc/)                                             | `openframeworksInstallXml`    | [`install.xml`](https://openframeworks.cc/) (Legacy format, replaced by `addon_config.mk`)                                                                                         |
| C++        | [openFrameworks Addon](https://openframeworks.cc/)                                                      | `openframeworksAddonConfigMk` | [`addon_config.mk`](https://github.com/openframeworks/ofxAddonTemplate)                                                                                                            |
| Go         | [Go Modules](https://go.dev/ref/mod)                                                                    | `goGoMod`                     | [`go.mod`](https://go.dev/doc/modules/gomod-ref)                                                                                                                                   |
| Go         | [GoReleaser](https://goreleaser.com/)                                                                   | `goGoreleaserYaml`            | [`.goreleaser.yaml`](https://goreleaser.com/customization/) (Also matches `.yml`)                                                                                                  |
| Java       | [Maven](https://search.maven.org/)                                                                      | `javaPomXml`                  | [`pom.xml`](https://maven.apache.org/pom.html)                                                                                                                                     |
| Java       | [Processing Library](https://github.com/benfry/processing4/wiki/Library-Guidelines)                     | `processingLibraryProperties` | [`library.properties`](https://github.com/benfry/processing4/wiki/Library-Guidelines)                                                                                              |
| Java       | [Processing Sketch](https://processing.org/)                                                            | `processingSketchProperties`  | [`sketch.properties`](https://github.com/benfry/processing4) (Not really specified...)                                                                                             |
| JavaScript | [NPM](https://www.npmjs.com/)                                                                           | `nodePackageJson`             | [`package.json`](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/)                                                                                                     |
| Obsidian   | [Obsidian](https://obsidian.md/)                                                                        | `obsidianPluginManifestJson`  | [`manifest.json`](https://docs.obsidian.md/Reference/Manifest)                                                                                                                     |
| Python     | [PyPi (Distutils)](https://pypi.org/)                                                                   | `pythonSetupCfg`              | [`setup.cfg`](https://setuptools.pypa.io/en/latest/userguide/declarative_config.html)                                                                                              |
| Python     | [PyPi (Distutils)](https://pypi.org/)                                                                   | `pythonSetupPy`               | [`setup.py`](https://setuptools.pypa.io/en/latest/references/keywords.html)                                                                                                        |
| Python     | [PyPi (pep-0621)](https://pypi.org/)                                                                    | `pythonPyprojectToml`         | [`pyproject.toml`](https://peps.python.org/pep-0621/)                                                                                                                              |
| Python     | [PyPi (PKG-INFO)](https://pypi.org/)                                                                    | `pythonPkgInfo`               | [`.egg-info/PKG-INFO`](https://packaging.python.org/en/latest/specifications/)                                                                                                     |
| Ruby       | [Ruby Gems](https://rubygems.org/)                                                                      | `rubyGemspec`                 | [`*.gemspec`](https://guides.rubygems.org/specification-reference/)                                                                                                                |
| Rust       | [Crates](https://crates.io/)                                                                            | `rustCargoToml`               | [`Cargo.toml`](https://doc.rust-lang.org/cargo/reference/manifest.html)                                                                                                            |

### Local Tools

| Ecosystem | Organization                | Metascope Key | Source Specifications                                                                                                                              |
| --------- | --------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agnostic  |                             | `fileStats`   | Filesystem metadata (file counts, directory counts, total size)                                                                                    |
| Agnostic  | [Git](https://git-scm.com/) | `gitStats`    | Git CLI statistics (commits, branches, tags, contributors)                                                                                         |
| Agnostic  | None                        | `codeStats`   | Lines of code analysis from [tokei](https://github.com/XAMPPRocky/tokei) via [bundled native bindings](https://github.com/kitschpatrol/napi-tokei) |
| Agnostic  |                             | `metascope`   | Scan details (metascope version, timestamp, duration, resolved options, scanned workspaces, and remote repository info)                            |

### Remote Sources

You can skip network calls by passing `--offline` to the CLI.

| Ecosystem  | Organization                                                                               | Metascope Key            | Source Specifications                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------ | ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Agnostic   |                                                                                            | `dependencyUpdates`      | _Package registry APIs_ via [updates](https://github.com/silverwind/updates) (outdated packages, libyears) |
| Agnostic   | [GitHub Repository Metadata](https://docs.github.com/en/rest/repos/repos#get-a-repository) | `github`                 | _GitHub GraphQL metadata_                                                                                  |
| JavaScript | [NPM Registry](https://www.npmjs.com/)                                                     | `nodeNpmRegistry`        | _NPM registry API_ (download counts, publish dates, latest version)                                        |
| Obsidian   | [Obsidian Community Plugins](https://community.obsidian.md/)                               | `obsidianPluginRegistry` | _Obsidian community plugin stats_ (download counts)                                                        |
| Python     | [PyPI Registry](https://pypi.org/)                                                         | `pythonPypiRegistry`     | _PyPI registry API_ (download counts, publish dates, latest version)                                       |

### About metadata.json

Metascope supports a minimalist `metadata.json` (or `.yaml`) file, which can capture the minimal metadata required to populate a GitHub project's repository page's description, homepage, and topics.

This is a non-standard format that exists primarily for use in combination with [github-action-repo-sync](https://github.com/kitschpatrol/github-action-repo-sync).

| Key           | Key Aliases                  | CodeMeta Property | Notes                                                                         |
| ------------- | ---------------------------- | ----------------- | ----------------------------------------------------------------------------- |
| `description` | _None_                       | `description`     | String description of project                                                 |
| `homepage`    | `url` `repository` `website` | `url`             | For repository values, git+ prefix and .git suffix are automatically stripped |
| `keywords`    | `tags` `topics`              | `keywords`        | Array of strings, or a single comma-delimited string                          |

If multiple key aliases are present in the object, priority for populating the associated `codemeta.json` goes to the key, then falls through to key aliases in the order shown above. (E.g. homepage takes priority over url.)

_If you have more metadata to define but your project lacks a canonical package specification format, then creating a `codemeta.json` file is recommended over the non-standard `metadata.json`._

The `codemeta` and `codemetaJson` templates also aggregate these parsed fields: `description` supplies a description fallback, `homepage` maps to `url`, and an explicit `repository` maps to `codeRepository`. Keywords join the existing keyword aggregation and are deduplicated. Ecosystem manifests and existing `codemeta.json` values retain their precedence. This uses the same small metadata format; project names and richer metadata still come from the other sources.

## Templates

Metascope provides a basic templating / output transformation functionality to compose its output into more compact and focused representations.

### Built-in templates

Six built-in templates are available by name. Pass the name as the `template` option on the CLI or in the API.

Most of them only run the sources that can affect their output, which also avoids unneeded network requests. Pass `sources` to choose them yourself.

#### `codemeta`

The [CodeMeta](https://codemeta.github.io/) template provides a standard way to describe software using [JSON-LD](https://json-ld.org/) and [schema.org](https://schema.org/) terms. Most software projects already have rich metadata in manifests and other files (e.g. `package.json`, `Cargo.toml`, `pyproject.toml`, `LICENSE`, etc.), but the name and structure of semantically equivalent metadata is often inconsistent across ecosystems.

It leverages the [crosswalk](https://codemeta.github.io/crosswalk/) data generously compiled by CodeMeta contributors to assist in automating the mapping of various metadata formats to the CodeMeta standard. Where crosswalk data is unavailable or incomplete, heuristics are used instead.

This tool always outputs [CodeMeta v4.0](https://w3id.org/codemeta/4.0) files. When ingesting `codemeta.json` files defined in the older [CodeMeta 1](https://doi.org/10.5063/SCHEMA/CODEMETA-1.0) and [CodeMeta v2](https://doi.org/10.5063/SCHEMA/CODEMETA-2.0) contexts, all simple key re-mappings as defined in the crosswalk table are applied. However, some more nuanced conditional transformations (like the reassignment of copyright holding agents in v1) are not implemented.

CodeMeta v4.0 removed `softwareSuggestions` and has no other property for development dependencies, so this template leaves them out. The [`codemetaJson`](#codemetajson) template still lists them.

If an older `codemeta.json` has suggestions and no other manifest lists development dependencies, as is typical for R packages, the suggestions become `relatedSoftware` instead. That way, replacing the file with the output doesn't lose them, but the other templates no longer count them as development dependencies afterwards.

More mature Python-based tools like [codemetapy](https://github.com/proycon/codemetapy) and [codemeta-harvester](https://github.com/proycon/codemeta-harvester) perform a similar task, and either of these are recommended if you need `codemeta.json` output and aren't limited to a Node.js runtime.

Note that Metascope and its its author is not affiliated with the CodeMeta project / governing bodies.

```sh
metascope --template codemeta
```

_See an [output sample](./docs/metascope-template-codemeta.json) from the `codemeta` template run against this repository._

#### `codemetaJson`

A JSON-friendly derivation of the `codemeta` template. Produces the same aggregated metadata but parses it through a strict schema, stripping JSON-LD artifacts (like `@context` and `@type`) to yield plain JSON suitable for consumption by tools that don't understand JSON-LD. Development dependencies are included as `softwareSuggestions`, the property that CodeMeta had for them until v4.0.

```sh
metascope --template codemetaJson
```

_See an [output sample](./docs/metascope-template-codemeta-json.json) from the `codemetaJson` template run against this repository._

#### `frontmatter`

A compact, non-nested, polyglot overview of the project. Designed for Obsidian frontmatter — flat keys with natural language names, blending all available sources into a single trackable snapshot. Uses `null` for missing values to ensure stable keys.

```sh
metascope --template frontmatter
```

_See an [output sample](./docs/metascope-template-frontmatter.json) from the `frontmatter` template run against this repository._

#### `metadata`

A minimal template that outputs the three fields used by `metadata.json` / `metadata.yaml`: `description`, `homepage`, and `topics`. Designed for use with [github-action-repo-sync](https://github.com/kitschpatrol/github-action-repo-sync) to populate a GitHub repository's description, homepage, and topics. Values from a `metadata.json` source file override what the `codemeta` template would otherwise produce.

```sh
metascope --template metadata
```

_See an [output sample](./docs/metascope-template-metadata.json) from the `metadata` template run against this repository._

#### `project`

I needed this one for a legacy internal dashboard application. Includes ownership checks via `authorName` and `githubAccount` template data.

```sh
metascope --template project --author-name "Jane Doe" --github-account janedoe
```

_See an [output sample](./docs/metascope-template-project.json) from the `project` template run against this repository._

#### `versionJson`

Build information for a deployed site's `version.json` file: the build date, the checked-out commit, and the package name and version from any supported ecosystem. The `deployment` field is `preview` when the package version is a prerelease, and `main` otherwise. Python versions follow [PEP 440](https://peps.python.org/pep-0440/), so `2.0.0rc1` and `2.0.0.dev1` are prereleases, and all others follow [semver](https://semver.org/).

Missing values are `null`, so a build without a git repository or tags still gets every key. If nothing declares a package name or version, `package` itself is `null`. The readme title and folder name are not used as substitutes.

This template only runs `gitStats` and the local sources that can declare a name or version, so it never makes network requests. Like any other scan, it [finds the git repository](#getmetadata) above `path` if needed, so you can point it at one package or site in a monorepo.

To generate `version.json` as part of your site's build, use [unplugin-metascope](https://github.com/kitschpatrol/unplugin-metascope), a plugin for Vite, webpack, Astro, Nuxt, and other build tools.

```sh
metascope --template versionJson
```

_See an [output sample](./docs/metascope-template-version-json.json) from the `versionJson` template run against this repository._

### Defining a custom template

Templates are pure functions that receive the full `MetadataContext` and an optional `TemplateData` object, and return whatever shape you like. They are applied _after_ all sources have been extracted, so all available data is accessible.

Yes, you can just pipe output to [jq](https://jqlang.org/) and filter / transform as you please, but for complex templates with a lot of logic, TypeScript can be nicer to work with.

Use `defineTemplate()` for type inference and autocomplete.

Many helper functions for working with template data are also under the `helpers` namespace:

```ts
// In e.g. "metascope-template.ts":
import { defineTemplate, helpers } from 'metascope'

export default defineTemplate(({ codemetaJson, codeStats, github, gitStats }) => {
  const codemeta = helpers.firstOf(codemetaJson)
  const git = helpers.firstOf(gitStats)
  const gh = helpers.firstOf(github)
  const loc = helpers.firstOf(codeStats)
  return {
    commits: git?.data.commitCount,
    forks: gh?.data.forkCount,
    linesOfCode: loc?.data.total?.code,
    name: codemeta?.data.name,
    stars: gh?.data.stargazerCount,
    version: codemeta?.data.version,
  }
})
```

### Passing template data

The second argument to a template function is a `TemplateData` object with optional `authorName` and `githubAccount` fields. This lets templates parameterize ownership checks instead of hardcoding author names:

```ts
import { defineTemplate, helpers } from 'metascope'

export default defineTemplate(({ codemetaJson }, { authorName, githubAccount }) => {
  const codemeta = helpers.firstOf(codemetaJson)
  const authors = codemeta?.data.author?.map((a) => a.name) ?? []
  const repository = codemeta?.data.codeRepository?.toLowerCase() ?? ''
  return {
    isMyProject: authors.includes(authorName),
    isOnMyGitHub: typeof githubAccount === 'string' && repository.includes(`/${githubAccount}/`),
    name: codemeta?.data.name,
  }
})
```

Values for the built-in templates are provided via the `--author-name` and `--github-account` CLI flags, or via the `templateData` option in the API. Templates that don't need this data can simply omit the second argument.

### Using a custom template via the CLI

```sh
metascope --template ./metascope-template.ts
```

Template files are loaded via [jiti](https://github.com/unjs/jiti), so TypeScript works out of the box without a build step.

## Background

Metascope was built to support automated generation of project dashboards, badges, and documentation where a single source of truth for project metadata is useful. Rather than querying each API individually, metascope handles the discovery, authentication, and aggregation in one pass for a wide variety of project types.

### Related projects

- [codemeta](https://codemeta.github.io/)\
  Standard shared metadata vocabulary (JSON-LD)
- [codemetapy](https://github.com/proycon/codemetapy)\
  Translate software metadata into the CodeMeta vocabulary (Python)
- [codemeta-harvester](https://github.com/proycon/codemeta-harvester)\
  Aggregate software metadata into the CodeMeta vocabulary from source repositories and service endpoints (Python)
- [bibliothecary](https://github.com/librariesio/bibliothecary)\
  Manifest discovery and parsing for [libraries.io](https://libraries.io/) (Ruby)
- [diggity](https://github.com/carbonetes/diggity)\
  Generates SBOMs for container images, filesystems, archives, and more (Go)
- [SOMEF](https://github.com/KnowledgeCaptureAndDiscovery/somef/)\
  Software Metadata Extraction Framework (Python)
- [Upstream Ontologist](https://github.com/jelmer/upstream-ontologist)\
  A common interface for finding metadata about upstream software projects (Rust)
- [GrimoireLab](https://chaoss.github.io/grimoirelab/)\
  Platform for software development analytics and insights (Python)
- [OSS Review Toolkit](https://oss-review-toolkit.org/ort/)\
  A suite of CLI tools to automate software compliance checks (Kotlin)
- [Git Truck](https://github.com/git-truck/git-truck)\
  Repository visualization. (TypeScript)
- [Onefetch](https://github.com/o2sh/onefetch)\
  Offline command-line Git information tool (Rust)
- [Sokrates](https://www.sokrates.dev/)\
  Polyglot source code examination tool (Java)
- [ecosyste.ms](https://ecosyste.ms/)
  Massive project metadatabase and [public API](https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages/metascope) (Ruby)

## Slop factor

_Medium._

The architecture and non-boilerplate parts of the documentation were human-driven, but sizable chunks of the implementation were mostly Claude Code's doing and have been subject to only moderate post-facto human scrutiny.

## Maintainers

[kitschpatrol](https://github.com/kitschpatrol)

## Acknowledgments

Thank you to the [CodeMeta Project Management Committee and contributors](https://codemeta.github.io/governance/people/) for their development and stewardship of the standard.

Jacob Peddicord's [askalono](https://github.com/jpeddicord/askalono) project inspired the [Dice-Sørensen](https://en.wikipedia.org/wiki/Dice-S%C3%B8rensen_coefficient) scoring strategy used for classifying arbitrary license text.

<!-- contributing -->

## Contributing

[Issues](https://github.com/kitschpatrol/metascope/issues) are welcome and appreciated.

Please open an issue to discuss changes before submitting a pull request. Unsolicited PRs are unlikely to be merged.

This repository uses [ksc](https://github.com/kitschpatrol/shared-config) to handle linting and formatting with the usual tools, plus [mdat](https://github.com/kitschpatrol/mdat) for readme placeholder expansion, [chagent](https://github.com/kitschpatrol/chagent) to maintain the [changelog](changelog.md), and [brewpub](https://github.com/kitschpatrol/brewpub) to publish the Homebrew formula.

<!-- /contributing -->

<!-- license -->

## License

[MIT](license.txt) © [Eric Mika](https://ericmika.com)

<!-- /license -->
