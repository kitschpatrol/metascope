# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries are drafted with LLM assistance via [Chagent](https://github.com/kitschpatrol/chagent).

## [0.16.0] - 2026-12-31

### Changed

- Speed up the CLI and library ([#5](https://github.com/kitschpatrol/metascope/pull/5)). Median times for offline scans of the Metascope repository on an Apple M3 Max with Node.js 26:

  | Scan                              | 0.15.1 |    Now | Speedup |
  | --------------------------------- | -----: | -----: | ------: |
  | CLI, `versionJson` template       | 229 ms | 115 ms |    2.0× |
  | CLI, `metadata` template          | 205 ms | 108 ms |    1.9× |
  | CLI, all sources                  | 291 ms | 208 ms |    1.4× |
  | Library, `versionJson` template   |  80 ms |  20 ms |    4.0× |
  | Library, `metadata` template      |  62 ms |  15 ms |    4.1× |
  | Library, `readmeFile` source      |  69 ms |  14 ms |    4.9× |
  | Library, all sources              | 118 ms |  94 ms |    1.3× |
  | Library, `import` before scanning | 172 ms |  71 ms |    2.4× |

- Search only as many directory levels as the selected sources need. Scans that need the whole tree, such as `gitStats`, `fileStats`, or `recursive`, take about as long as before in the Metascope repository.

- Scan projects with many workspaces or ignored files faster. In a test repository with 32 workspaces and 512 ignored files, `fileStats` drops from 396 to 16 ms (24×) and a recursive `package.json` search from 52 to 16 ms (3.4×).

- Identify modified license texts about 5× faster, from an average of 4.9 to 1.0 ms, with identical results.

- Read only the Git fields that the built-in `versionJson` template uses. Custom templates and explicit `gitStats` requests still get the full record.

- Start faster by loading parsers, network clients, and native tools only when a scan needs them, and by keeping compiled CLI code in Node.js’s compile cache. `metascope --version` drops from 121 to 69 ms.

- Reduce memory use in `gitStats` by summarizing commits and tags in one pass each and letting go of the full Git output after extraction.

### Removed

- **Breaking:** Remove the `--noIgnore` and `--no-ignore=true` spellings. Use `--no-ignore` instead.

### Fixed

- Accept `--no-ignore`, which was rejected as an unknown argument, to include files ignored by `.gitignore`. The matching `--ignore` option is the default.
- Fix concurrent `getMetadata()` calls on the same project returning results for each other’s `workspaces` selection.
- Print `{}` instead of `undefined` when a CLI scan finds nothing, so the output is always valid JSON.
- Resolve relative `--template` paths from the working directory instead of the CLI’s install location.
- Load custom TypeScript templates that use enums or import local files, which failed in the packaged CLI.
- Let custom templates import `metascope` when only the CLI is installed globally.
- Prevent `EBUSY` errors on Windows when cleaning up a repository after a Git command fails.

### Documentation

- Correct the README’s `jq` example to read the star count from `.github.data.stargazerCount`.
- Explain how license matching skips templates that can’t reach the similarity threshold.
- Update the CLI help and README to show `--ignore` as the default and explain when to use `--no-ignore`.
- Explain how the license matcher reuses character-pair counts and clarify that the 0.75 similarity threshold is inclusive.
- Document how to save a reference build, run `pnpm bench:compare`, and interpret paired speedups and measurement variability.

### Maintenance

- Share file lists, file sizes, and Git repository discovery between the sources in a scan.
- Add `pnpm bench:compare` to time two local builds against each other and check that their results match, including cases for 32 workspaces and 20,000 ignored files.
- Refresh the benchmark baseline. Its fixture timings for `gitStats` and `gitConfig` rise because those sources have searched parent directories since 0.15.0.
- Add regression tests for CLI flags, custom templates, on-demand loading, shared file searches, workspace isolation, and unusual Git states.
- Update the `read-pyproject`, `unified`, and `updates` runtime dependencies.
- Update `tsx` and override `glob`, `domutils`, and `unified-engine` to address advisories in development tooling.
- Parse only the opening Markdown when it contains a clear README title. Test the fallback to the full document for reference links, long headings, and ambiguous Markdown.
- Load `find-workspaces` only when a scan needs automatic workspace discovery.
- Add regression tests for license matches exactly at the similarity threshold, GNU header hints below it, and short or empty word signatures.
- Remove the obsolete `minimatch` override and limit pnpm’s minimum release age exceptions to `read-pyproject@0.5.0`.

## [0.15.1] - 2026-12-29

### Documentation

- Correct the README link to the `unplugin-metascope` GitHub repository.

### Maintenance

- Fix the `gitConfig` and `gitStats` source path test on Windows by normalizing expected paths to use forward slashes.

## [0.15.0] - 2026-12-29

### Changed

- Use the nearest enclosing Git repository by default for `gitConfig`, `gitStats`, and `github` when scanning a subdirectory locally or via a GitHub `/tree/<ref>/<path>` URL. The `recursive` and `workspaces` options add nested repositories after it.
- Skip enclosing Git repositories that track no files in the scanned directory, including for `versionJson`, so untracked packages and ignored dependencies don’t inherit unrelated Git metadata.

### Fixed

- Preserve `package.json` metadata when the version is invalid SemVer, keeping versions like `1.0` as written and normalizing the remaining fields so `versionJson` and other templates retain package data.
- Build CodeMeta README links from the Git repository root so they point to the correct monorepo package, falling back to the local path when the repository-relative path can’t be determined.
- Strip the `git+` prefix from `package.json` repository URLs when generating GitHub README links in CodeMeta.
- Remove `web-tree-sitter` imports from the published TypeScript declarations so projects importing Metascope can type-check with `skipLibCheck` disabled without missing `EmscriptenModule` errors.

### Documentation

- Document Git repository discovery for monorepo scans, including how `recursive`, `workspaces`, and `versionJson` behave and how repository-wide `gitStats` differ from package-level `fileStats`.
- Introduce `unplugin-metascope` in the README for generating metadata and `version.json` during builds with Vite, webpack, Astro, Nuxt, and other build tools.

### Maintenance

- Expand regression tests for invalid package versions, CodeMeta README links, and Git repository discovery across monorepo packages, linked worktrees, nested repositories, and untracked directories.
- Update the `lognow` runtime dependency to `^0.9.1` and refresh pnpm’s minimum release age exceptions for `lognow` and `@typescript-eslint` packages.

## [0.14.0] - 2026-12-29

### Added

- Add `--template versionJson` and `templates.versionJson` with the exported `TemplateDataVersionJson` type for generating deployment metadata with a build timestamp, Git revision, package name and version, and `null` for missing values.
- Set `versionJson` deployment to `preview` for SemVer prereleases and Python prereleases and development releases under PEP 440, and `main` otherwise.
- Use local metadata sources and the nearest enclosing Git repository for `versionJson`, allowing monorepo packages to report their own name and version alongside the repository’s commit.
- Add `commitHashLast`, `committerDateLast`, `isDetached`, and `tagNameNearest` to `gitStats` for the abbreviated HEAD hash, committer date, detached HEAD status, and nearest reachable tag.
- Support GitHub `/commits/<ref>` URLs and percent-encoded slashes in `/tree/` refs when scanning remote repositories.

### Changed

- Run only the sources needed by the `codemeta`, `codemetaJson`, `metadata`, and `project` templates by default, avoiding unnecessary network requests. Explicit `--sources` or `sources` selections replace the template defaults.

### Fixed

- Treat empty `package.json` names and versions as missing so CodeMeta can fall back to other sources for the name, version, and identifier.
- Preserve Xcode `Info.plist` metadata when `plist` 6 rejects unrelated numeric or date fields, including build variables in integer elements.

### Documentation

- Document the `versionJson` template, its deployment rules and monorepo behavior, add an output example, and refresh the existing metadata and template samples.
- Explain built-in template source selection and explicit source overrides in the README, CLI help, and API documentation.
- Document GitHub `/commits/<ref>` URLs for remote repository scans and brewpub’s role in publishing the Homebrew formula.

### Maintenance

- Refresh runtime dependencies, including `git-url-parse` 17, `plist` 6, `string-ts` 3, `tinyexec`, `updates`, and `lognow` 0.9.0 with its performance fixes.
- Update development dependencies, including shared-config 8.16.0, chagent, and tsdown, adapt internal helpers to the new lint rules, and remove the standalone Linkinator configuration.
- Upgrade pnpm to 12.31.0, refresh release-age exceptions, and move the ESLint 10 peer dependency exception for `eslint-plugin-jsx-a11y` to an override.
- Retarget the `glob` overrides for npm CLI tooling and `unified-engine` to replace `glob` 10 with 15, and update the `minimatch` override for `@npmcli/map-workspaces` to 11.0.28.
- Update GitHub Actions for Node.js setup, repository metadata synchronization, dependency updates, and releases. Fetch full history for dependency updates and verify release tag ancestry with `git merge-base`.
- Copy the Python and Ruby Tree-sitter grammars before benchmarking and refresh the benchmark baseline, including `versionJson`. The `metadata` template takes about half as long in the offline project root benchmark.
- Add regression coverage for template source selection, skipped network requests, `versionJson` output across ecosystems, enclosing repositories, Git revisions, and CodeMeta fallbacks.
- Extend remote URL and Xcode property list tests, and align fixture validation with the more tolerant property list parser.

## [0.13.11] - 2026-12-02

### Fixed

- Preserve supplemental person metadata from matching CodeMeta records, including author, contributor, and maintainer URLs, while keeping ecosystem values and membership authoritative.
- Preserve separate CodeMeta records, including dependency authors, when people or organizations share a name but have conflicting identities.
- Update `tinyexec` to 1.4.0 to prevent multibyte characters in Git output from being corrupted when split across chunks.

### Security

- Ship `plist` 5.1.2 in the CLI bundle with safeguards against crafted binary property lists.

### Documentation

- Document chagent’s role in maintaining the changelog and simplify the README guidance on unsolicited pull requests.

### Maintenance

- Update `lognow` and `updates` runtime requirements.
- Refresh development dependencies, including shared-config, chagent, and Vitest, and adapt internal helpers and lint configuration to the new shared rules.
- Upgrade pnpm to 12.25.1, add release-age exceptions for development tools, and configure skill installation in `.claude/skills`.
- Retarget the `glob` override for `unified-engine` and remove the obsolete `minimatch` override for TypeScript ESLint.
- Update the GitHub Actions used to open dependency update pull requests and publish GitHub releases.
- Add regression coverage for CodeMeta identity matching, metadata round trips, and person names in frontmatter output.

## [0.13.10] - 2026-11-16

### Added

- Add `lastRunSha` to GitHub Actions metadata with the commit SHA of each workflow's latest completed run on the default branch.

### Fixed

- Prevent false monorepo detection from empty or settings-only `pnpm-workspace.yaml` files while preserving explicitly declared workspaces.
- Fetch GitHub Actions runs per workflow so busy workflows cannot hide quieter ones and a failed lookup does not suppress other workflows' run metadata.

### Documentation

- Document the null-prototype, non-extensible `helpers` namespace and how to check exports or create an extensible copy.
- Update metadata output examples to include GitHub Actions run commit SHAs.

### Maintenance

- Integrate chagent into release preparation, update the release-changelog action, and adjust lint and dependency-analysis configuration.
- Update the certifi pin in a Python parsing fixture to remove distrusted eMudhra root certificates.
- Update fast-xml-parser, plist, read-pyproject, semver, updates, and web-tree-sitter requirements.
- Refresh development dependencies and GitHub Actions, upgrade pnpm to 12.21.0, and update pnpm build permissions, release-age exceptions, and skill installation settings.
- Override glob and minimatch requirements in lint tooling to address GHSA-3g3m-2fjr-6pw4 and GHSA-g3hv-75wg-m249.
- Add Info.plist regression coverage for Unicode separators in bundle names and prototype keys in OpenStep dictionaries.

## [0.13.9] - 2026-11-01

### Documentation

- Remove the unreliable bundle-size badge from the README.

### Maintenance

- Update lognow, string-ts, updates, and tsdown requirements and refresh dependency-release-age exceptions.

## [0.13.8] - 2026-10-29

### Changed

- Reduce extraction overhead through concurrent Git plumbing commands, lazy shared file-tree construction, and GitHub credential lookup only when selected online sources need it.

### Fixed

- Include tracked files with non-ASCII names in tracked-size calculations.
- Select the highest dotted tag version correctly when major-only tags are also present.
- Count registered submodules even when an unregistered gitlink is staged.
- Detect Git LFS through tracked-file attributes without requiring the git-lfs executable.
- Make partial console-like loggers passed to `setLogger()` receive messages without requiring a trace method or unexpectedly enabling stderr debug output.

### Maintenance

- Remove simple-git and refresh runtime dependencies, build and test tools, and pnpm.
- Expand Git-statistics and extraction regression coverage, allow slower temporary-repository tests, and refresh the performance baseline.

## [0.13.7] - 2026-10-28

### Fixed

- Preserve empty arrays and objects inside raw source records so serialized metadata remains valid input to built-in templates.

### Documentation

- Clarify that raw output removes undefined values and unavailable sources while template output also removes empty collections.

## [0.13.6] - 2026-10-27

### Added

- Report `upstreamBranch`, `upstreamAhead`, and `upstreamBehind` in Git statistics, omitting counts when the tracked ref is unavailable locally.

### Maintenance

- Update shared configuration and pnpm, build before linting or fixing, and remove contributor skill synchronization and its dependency.

## [0.13.5] - 2026-10-19

### Fixed

- Discover target-prefixed and nested Info.plist files, skip Firebase configuration plists, and ignore template bundle identifiers.
- Extract plist copyright holders correctly from notices containing year ranges.
- Retain CodeMeta dependency authors, including authors attached to matching package-manager requirements and development dependencies.
- Fall back to normalized Git remote URLs for `codeRepository`, preferring origin and supporting offline and non-GitHub repositories while removing credentials and Git transport details.

### Documentation

- Document target-prefixed Info.plist discovery at the root and one directory below it.

## [0.13.4] - 2026-10-19

### Fixed

- Recognize standalone GNU license supplements accurately, preserve wrapped copyright prose, normalize typographic quotes, and prefer LGPL records when GPL text is bundled alongside them.
- Respect declared CodeMeta creation dates and licenses ahead of inferred Git dates and detected licenses.
- Emit the CodeMeta 3.1 context URL instead of 3.0.

## [0.13.3] - 2026-10-19

### Fixed

- Merge bare manifest requirements with matching CodeMeta dependencies by name or identifier, retaining richer names, types, and metadata without duplicates.
- Avoid false license ambiguity between SPDX variants and prefer current identifiers over deprecated forms.

## [0.13.2] - 2026-10-19

### Fixed

- Deduplicate programming languages, runtime platforms, and operating systems in CodeMeta output.
- Preserve CodeMeta dependency node types, repository URLs, and homepage URLs when parsing and regenerating metadata.
- Merge CodeMeta software requirements with non-package-manager manifests so omitted host-platform dependencies are retained.
- Canonicalize known SPDX IDs case-insensitively and preserve license expressions or free text instead of constructing invalid SPDX URLs.

### Maintenance

- Update the declared Zod requirement.

## [0.13.1] - 2026-10-19

### Changed

- Include metadata.json descriptions, homepages, repository URLs, and keywords in CodeMeta output while preserving existing manifest and CodeMeta precedence.

### Fixed

- Extract Git statistics from linked worktrees, submodules, and repositories without commits.
- Measure tracked file sizes from each nested or workspace repository's own root.

### Documentation

- Explain metadata-file fallback precedence in CodeMeta templates and remove obsolete tree-sitter installation guidance.

### Maintenance

- Refresh runtime and development dependencies, update release and dependency-automation workflows, and correct Windows test-path expectations.

## [0.13.0] - 2026-10-08

### Added

- Scan remote Git repository URLs through the CLI and API, including requested branches, tags, commits, and supported browse URLs; record the scanned remote commit.
- Cache remote clones by default, support offline cache reuse and temporary clones through `--no-cache` or `cache: false`, and export remote-URL and cache-directory helpers.

### Changed

- Exclude Git internals from the project file tree and filesystem statistics while discovering repositories separately.
- Download the shared Obsidian plugin-statistics file once per extraction instead of once per discovered plugin.

### Fixed

- Honor offline mode in dependency-update checks so they do not query package registries.

### Documentation

- Document remote scanning, cache lifecycle, authentication, and CLI/API examples; clarify dependency-update networking and scan-detail metadata.

### Maintenance

- Refresh dependencies, CI and automation configuration, and extraction benchmarks.

## [0.12.2] - 2026-10-06

### Documentation

- Document GitHub Actions as a supported source and update README examples, package wording, and Homebrew badge links.

### Maintenance

- Refresh runtime requirements for XML parsing, Python project metadata, and dependency updates.
- Add scheduled dependency-update automation and contributor skill synchronization.
- Refresh development dependencies and pnpm, adjust peer-dependency compatibility, and apply internal naming and configuration cleanup.

## [0.12.1] - 2026-09-28

### Added

- Add Homebrew installation through `kitschpatrol/tap/metascope` and integrate formula publication into releases.

### Changed

- **Breaking:** Restrict supported Node.js versions to `^24.16.0 || >=26.3.0`, excluding Node.js 25 and earlier Node.js 26 releases.

### Documentation

- Separate CLI and library installation guidance and document Homebrew installation and the precise Node.js requirement.
- Correct publiccode YAML and CSDMS links and restore the npm package badge.

### Maintenance

- Refresh runtime and contributor dependencies, update publishing commands, and fix link-check error capture.

## [0.12.0] - 2026-09-17

### Changed

- **Breaking:** Distinguish exact, reference, modified, and uncertain license matches through match status and record type; only confirmed SPDX matches supply inferred CodeMeta licenses.
- Reduce distributed package contents by replacing full SPDX license texts with compact fingerprints and the umbrella Octokit package with a focused GitHub client.

### Documentation

- Document license-match interpretation, normalization limits, fingerprint regeneration, and benchmarks, and correct the nested license-match access example.
- Correct the documented Node.js requirement to 24.16+ and add a package-size badge.

### Maintenance

- Add deterministic fingerprint generation, corpus validation, and license-mutation regression benchmarks.
- Refresh runtime dependencies and development tooling, migrate to Vitest 5 and pnpm 12, and update benchmark and release workflows.

## [0.11.1] - 2026-08-25

### Fixed

- Handle rate limits per host with adaptive pacing, cooldown probes, and request timeouts; cancel unread responses to release connections.

### Documentation

- Replace the unreliable ASCL link with an accessible reference.

### Maintenance

- Use npm for publishing with the configured one-time password.

## [0.11.0] - 2026-08-25

### Added

- Include the scanned directory's `Folder Name` in frontmatter output.

### Changed

- Adopt compact dependency-update ages such as `3mo` and calculate libyears using the new units, distinguishing minutes from months.

### Documentation

- Correct the ASCL reference link.

### Maintenance

- Refresh dependencies and CI actions, improve sitemap discovery, and update publishing authentication.

## [0.10.0] - 2026-08-03

### Changed

- **Breaking:** Raise the minimum supported Node.js runtime from 22.17.0 to 24.16.0.

### Documentation

- Correct npm, license, and swMATH links.

### Maintenance

- Refresh runtime and development dependencies, editor tasks, TypeScript configuration, and build externals.
- Migrate link checking to cached lychee scans with sitemap discovery and tighten release-tag validation against the default branch.

## [0.9.0] - 2026-07-24

### Changed

- Emit audited direct HTTPS license URLs with SPDX fallbacks, and recognize both original and redirected license URLs in pointer files.

### Documentation

- Correct source-specification and crosswalk links and add ecosyste.ms to related projects.

### Maintenance

- Add automated repository and website link checking.
- Add license-URL regeneration tooling and regression coverage for canonical URLs.
- Refresh runtime dependencies, GitHub Actions, TypeScript 6, and shared configuration; apply stricter linting and require Node.js 24.16+ for contributor tooling.

## [0.8.5] - 2026-07-05

### Fixed

- Pace registry-request starts globally to prevent parallel sources and workspace scans from causing rate-limit storms.

## [0.8.4] - 2026-07-05

### Fixed

- Prevent unbounded file-tree crawling through symlinked directory cycles.
- Read Git ignore paths as unquoted, NUL-separated names so ignored filenames with non-ASCII or special characters are handled correctly.

### Maintenance

- Refresh runtime dependencies, build and validation tooling, tests, and pnpm.

## [0.8.3] - 2026-06-08

### Security

- Replace the Xcode parser with the @mshibanami-org/xcode fork containing security fixes.

### Documentation

- Refresh example output to reflect the current license-record schema and Xcode parser dependency.

### Maintenance

- Update process-execution, file-globbing, and test tooling dependencies and adjust pnpm workspace configuration.

## [0.8.2] - 2026-06-05

### Maintenance

- Refresh runtime dependencies, including tokei, semver, tinyexec, updates, and web-tree-sitter.
- Update declaration-checking and development tools, remove the fflate compatibility override, and raise the contributor Node.js requirement to 22.22.2.

## [0.8.1] - 2026-05-22

### Fixed

- Resolve input-directory symlinks before extraction so all sources receive a canonical path; reported source paths and scan options now use the resolved target.

## [0.8.0] - 2026-05-17

### Changed

- **Breaking:** Require a `data.type` discriminator on license-file records: `spdx` for matched files and `unknown` for unmatched files, preserving their paths and record shape.

## [0.7.6] - 2026-05-17

### Maintenance

- Upgrade plist to version 5 and adapt plist parsing to its named export and bundled types.
- Return contributor tooling to TypeScript 5.9, update tsx, and pin fflate for type-checking compatibility.

## [0.7.5] - 2026-05-16

### Changed

- **Breaking:** Move license-file match fields beneath `data.match` and retain discovered file paths when their contents do not match an SPDX license.

### Fixed

- Preserve `UNLICENSED` and `SEE LICENSE IN ...` declarations without fabricating SPDX URLs.
- Deduplicate dependency-update entries by package name so update counts and libyears are not inflated.

### Documentation

- Refresh sample output for nested license matches and deduplicated dependency updates.

### Maintenance

- Refresh dependencies and GitHub Actions, migrate contributor setup to pnpm 11 build permissions, and correct publishing-token handling.

## [0.7.4] - 2026-05-12

### Documentation

- Correct the description of the custom metadata.json format.

### Maintenance

- Refresh runtime dependencies, shared configuration, publishing checks, build tools, tests, and pnpm.

## [0.7.3] - 2026-04-30

### Documentation

- Correct the README's MIT license link.

## [0.7.2] - 2026-04-30

### Fixed

- Restore parsing of absent optional metadata fields and default string arrays under Zod 4.4.

### Maintenance

- Update declared tinyexec and updates requirements.

## [0.7.1] - 2026-04-28

### Added

- Include the full license name and OSI approval status in license-file matches.

### Fixed

- Parse Info.plist files containing malformed XML comments or leading content that stricter XML parsing rejects.

### Documentation

- Clarify contribution expectations and document the repository's linting and Markdown-generation tools.

### Maintenance

- Refresh runtime dependencies, build and documentation tooling, TypeScript, Vitest, and pnpm.

## [0.7.0] - 2026-04-09

### Added

- Identify short license-pointer files from recognized SPDX or vendor URLs and include `spdxUrl` in license matches.

### Changed

- Accept kebab-case values for `--sources` while continuing to accept camelCase source names.

### Documentation

- Show kebab-case source names in CLI help and examples, and refresh sample license output.

### Maintenance

- Use the updates library API instead of resolving and spawning its CLI executable.
- Refresh runtime dependencies and development tooling, adopt TypeScript 6, and support release tags without a leading v.

## [0.6.3] - 2026-04-07

### Added

- Export `setGrammarDirectory()` so consumers can override the tree-sitter WASM grammar directory.

## [0.6.2] - 2026-04-07

### Fixed

- Resolve tree-sitter WASM grammar paths correctly on Windows.

### Maintenance

- Refresh logging, Python metadata, Git, and development-tooling dependencies.

## [0.6.1] - 2026-04-05

### Fixed

- Report projects without GitHub metadata as non-public in frontmatter and project templates.

### Maintenance

- Update tokei, XML parsing, dependency checks, and development tooling.

## [0.6.0] - 2026-04-03

### Added

- Include `CI` and `CI URL` fields in frontmatter output for a workflow named CI.
- Expose `helpers.toOptionalMarkdownLink()` and explicit literal types for workflow run statuses and conclusions.

### Fixed

- Match GitHub Actions run results to workflow files correctly with relative output paths and Windows separators.
- Sort matched files by directory depth correctly on Windows.
- Correct title-case typing by replacing scule with string-ts.

### Documentation

- Refresh examples to show workflow run metadata and frontmatter CI fields.

### Maintenance

- Make grammar-copy setup cross-platform, mock the workflow-runs endpoint, and run benchmarks without watch mode.

## [0.5.0] - 2026-04-02

### Added

- Enrich GitHub Actions workflows with their latest completed default-branch run's status, conclusion, timestamp, duration, and URL.

### Changed

- Speed up metadata extraction through concurrent Git operations and reduced file-matching, README-parsing, license-matching, and template-processing overhead.

### Maintenance

- Add metadata and template benchmarks, consolidate parser regular expressions, and refresh shared configuration and contributor tooling.
- Update runtime requirements for lognow and updates.

## [0.4.0] - 2026-04-01

### Added

- Add a `githubActions` source that extracts workflow names and file paths.
- Extract YAML frontmatter from README files alongside their Markdown titles.

### Changed

- Move expected offline skips and source-discovery fallback messages from warnings to debug output.

### Fixed

- Locate the dependency-update executable through its installed entry point.

### Documentation

- Update example metadata to demonstrate GitHub Actions workflow extraction.

### Maintenance

- Run CI on Linux, macOS, and Windows, and refresh runtime and documentation-tooling dependencies.

## [0.3.0] - 2026-04-01

### Added

- Add the `codemetaJson` template and its exported result type for normalized metadata without JSON-LD annotations.

### Changed

- Move expected PyPI discovery fallback messages to debug logging.

### Fixed

- Use ESM module resolution to locate the dependency-update executable.

### Documentation

- Document the `codemetaJson` template and provide sample output.

### Maintenance

- Share normalized CodeMeta template processing across the frontmatter, metadata, and project templates.

## [0.2.3] - 2026-03-31

### Fixed

- Skip PyPI lookups for Python projects declaring a `Private ::` classifier.
- Make GitHub and PyPI sources honor offline mode.

### Documentation

- Expand related-project references and clarify source availability behavior.

### Maintenance

- Add build, lint, and test CI with deterministic network mocks and an optional live-network test command; harden existing workflow configuration.
- Refresh runtime dependencies, development tooling, and pnpm requirements.

## [0.2.2] - 2026-03-11

### Fixed

- Resolve Python and Ruby WASM grammars correctly from both bundled CLI and unbundled library installations, and include grammar assets in CLI builds.

### Documentation

- Shorten `--sources` help output while retaining source validation and detailed invalid-source errors.

### Maintenance

- Update the GitHub repository-metadata synchronization workflow.

## [0.2.1] - 2026-03-11

### Fixed

- Add JSON import attributes so the CLI and library load correctly on Node.js 25.

## [0.2.0] - 2026-03-11

### Added

- Add the `metadata` template for repository descriptions, homepages, and topics, with explicit metadata-file values overriding inferred values.
- Support source selection through `--sources`/`-s` and the API `sources` option, and export the available `sourceNames`.
- Export built-in template result types and helpers for dependency queries, dependency names, comma-separated strings, and URL validation.
- Include `folderName` in filesystem statistics.

### Changed

- **Breaking:** Revise frontmatter output with normalized names, IDs, contributors, maintainers, aliases, and monorepo information; rename keys, return dependency-name lists, and remove several previous fields.
- **Breaking:** Change `helpers.toStatus()` to consider contributors, maintainers, and fork ownership and return `author`, `maintainer`, `observer`, or `unknown`; expose the previous behavior as `toStatusLegacy()`.
- **Breaking:** Return Cinder author metadata as an array, splitting comma-separated author names.
- Expand CodeMeta aggregation with Poetry metadata, Python homepage and repository URLs, package maintainers, README and folder-name fallbacks, and code-statistics language fallback.
- Retry registry requests after network errors and HTTP 429/5xx responses using exponential backoff and numeric `Retry-After` headers.
- Label diagnostics with the package name and move expected private-package skips to debug logging.

### Removed

- **Breaking:** Remove `helpers.usesSharedConfig()` in favor of the general `helpers.hasDependencyWithId()` helper.
- **Breaking:** Remove the unused GitHub `license` type field; retain the specific license key, name, SPDX ID, and URL fields.

### Fixed

- Report zero uncommitted files for clean Git repositories instead of omitting the count.
- Exclude GitHub's `NOASSERTION` value from SPDX license identifiers.
- Correct decimal byte and megabyte conversions in GitHub metadata and template helpers.
- Skip npm registry lookups for packages marked private or configured for restricted publishing.
- Improve published TypeScript declarations by preserving the library's module structure.

### Documentation

- Document the metadata template and source selection, and refresh examples for the revised template output.

### Maintenance

- Refresh runtime and build dependencies, reorganize grammar assets, and stabilize test setup and execution.

## [0.1.0] - 2026-03-10

### Added

- Provide typed `getMetadata()` extraction with source provenance, parallel source processing, and partial results when individual sources fail.
- Parse Node, Python, Rust, Ruby, Go, GoReleaser, and Maven manifests, including complete Node and Python package metadata.
- Extract metadata from Arduino libraries, Processing libraries and sketches, Cinder, openFrameworks addons, Obsidian manifests, and Xcode projects and plists.
- Read README titles, identify licenses, normalize CodeMeta metadata, and parse publiccode YAML and custom metadata JSON/YAML files.
- Collect Git configuration and history statistics, filesystem sizes and counts, language and code statistics, dependency updates, and libyears.
- Enrich local metadata with GitHub repository activity and npm, PyPI, and Obsidian registry statistics; resolve GitHub credentials from options, the environment, or GitHub CLI authentication.
- Provide CLI controls for recursive scanning, workspace discovery or explicit workspace paths, ignored files, absolute or relative paths, offline sources, credentials, and verbose diagnostics.
- Offer CodeMeta JSON-LD, Obsidian frontmatter, and legacy project templates, plus custom TypeScript templates with inferred return types and parameterized ownership checks.
- Export template helpers, default options, source-record and context types, and configurable logging through the library API.
- Distribute an npm-installable CLI and ESM library with TypeScript declarations, native code-statistics bindings, and parser grammars; require Node.js 22.17+ and Git.

### Documentation

- Document installation, CLI and library usage, supported sources, custom templates, sample output, and expected API instability before 1.0.

### Maintenance

- Establish build, lint, fixture-based tests, declaration validation, example generation, and release tooling.

[0.1.0]: https://github.com/kitschpatrol/metascope/releases/tag/v0.1.0
[0.2.0]: https://github.com/kitschpatrol/metascope/compare/v0.1.0...v0.2.0
[0.2.1]: https://github.com/kitschpatrol/metascope/compare/v0.2.0...v0.2.1
[0.2.2]: https://github.com/kitschpatrol/metascope/compare/v0.2.1...v0.2.2
[0.2.3]: https://github.com/kitschpatrol/metascope/compare/v0.2.2...v0.2.3
[0.3.0]: https://github.com/kitschpatrol/metascope/compare/v0.2.3...v0.3.0
[0.4.0]: https://github.com/kitschpatrol/metascope/compare/v0.3.0...v0.4.0
[0.5.0]: https://github.com/kitschpatrol/metascope/compare/v0.4.0...v0.5.0
[0.6.0]: https://github.com/kitschpatrol/metascope/compare/v0.5.0...v0.6.0
[0.6.1]: https://github.com/kitschpatrol/metascope/compare/v0.6.0...v0.6.1
[0.6.2]: https://github.com/kitschpatrol/metascope/compare/v0.6.1...v0.6.2
[0.6.3]: https://github.com/kitschpatrol/metascope/compare/v0.6.2...v0.6.3
[0.7.0]: https://github.com/kitschpatrol/metascope/compare/v0.6.3...v0.7.0
[0.7.1]: https://github.com/kitschpatrol/metascope/compare/v0.7.0...v0.7.1
[0.7.2]: https://github.com/kitschpatrol/metascope/compare/v0.7.1...v0.7.2
[0.7.3]: https://github.com/kitschpatrol/metascope/compare/v0.7.2...v0.7.3
[0.7.4]: https://github.com/kitschpatrol/metascope/compare/v0.7.3...v0.7.4
[0.7.5]: https://github.com/kitschpatrol/metascope/compare/v0.7.4...v0.7.5
[0.7.6]: https://github.com/kitschpatrol/metascope/compare/v0.7.5...v0.7.6
[0.8.0]: https://github.com/kitschpatrol/metascope/compare/v0.7.6...v0.8.0
[0.8.1]: https://github.com/kitschpatrol/metascope/compare/v0.8.0...v0.8.1
[0.8.2]: https://github.com/kitschpatrol/metascope/compare/v0.8.1...v0.8.2
[0.8.3]: https://github.com/kitschpatrol/metascope/compare/v0.8.2...v0.8.3
[0.8.4]: https://github.com/kitschpatrol/metascope/compare/v0.8.3...v0.8.4
[0.8.5]: https://github.com/kitschpatrol/metascope/compare/v0.8.4...v0.8.5
[0.9.0]: https://github.com/kitschpatrol/metascope/compare/v0.8.5...v0.9.0
[0.10.0]: https://github.com/kitschpatrol/metascope/compare/v0.9.0...v0.10.0
[0.11.0]: https://github.com/kitschpatrol/metascope/compare/v0.10.0...v0.11.0
[0.11.1]: https://github.com/kitschpatrol/metascope/compare/v0.11.0...v0.11.1
[0.12.0]: https://github.com/kitschpatrol/metascope/compare/v0.11.1...v0.12.0
[0.12.1]: https://github.com/kitschpatrol/metascope/compare/v0.12.0...v0.12.1
[0.12.2]: https://github.com/kitschpatrol/metascope/compare/v0.12.1...v0.12.2
[0.13.0]: https://github.com/kitschpatrol/metascope/compare/v0.12.2...v0.13.0
[0.13.1]: https://github.com/kitschpatrol/metascope/compare/v0.13.0...v0.13.1
[0.13.2]: https://github.com/kitschpatrol/metascope/compare/v0.13.1...v0.13.2
[0.13.3]: https://github.com/kitschpatrol/metascope/compare/v0.13.2...v0.13.3
[0.13.4]: https://github.com/kitschpatrol/metascope/compare/v0.13.3...v0.13.4
[0.13.5]: https://github.com/kitschpatrol/metascope/compare/v0.13.4...v0.13.5
[0.13.6]: https://github.com/kitschpatrol/metascope/compare/v0.13.5...v0.13.6
[0.13.7]: https://github.com/kitschpatrol/metascope/compare/v0.13.6...v0.13.7
[0.13.8]: https://github.com/kitschpatrol/metascope/compare/v0.13.7...v0.13.8
[0.13.9]: https://github.com/kitschpatrol/metascope/compare/v0.13.8...v0.13.9
[0.13.10]: https://github.com/kitschpatrol/metascope/compare/v0.13.9...v0.13.10
[0.13.11]: https://github.com/kitschpatrol/metascope/compare/v0.13.10...v0.13.11
[0.14.0]: https://github.com/kitschpatrol/metascope/compare/v0.13.11...v0.14.0
[0.15.0]: https://github.com/kitschpatrol/metascope/compare/v0.14.0...v0.15.0
[0.15.1]: https://github.com/kitschpatrol/metascope/compare/v0.15.0...v0.15.1
[0.16.0]: https://github.com/kitschpatrol/metascope/compare/v0.15.1...v0.16.0
