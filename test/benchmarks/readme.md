# Benchmarks

Run `pnpm bench` to compare current measurements with the saved baseline.
Run `pnpm bench:baseline` to replace the baseline with a full set of measurements.

`baseline.json` is a Vitest 5 JSON report. The benchmark helper finds saved
measurements by the test's full name, including its relative filename, and passes
them to `bench.from()` for comparison. Normal benchmark runs never update the
baseline. A missing measurement or unsuccessful baseline report fails the run
with instructions to regenerate it.

Generate and compare baselines on the same machine and Node.js version, with
other CPU-intensive tasks stopped. Results from the previous Vitest 4 format
must be regenerated.

## Comparing builds under variable load

For a local before-and-after comparison, save a build of the original revision in
an ignored directory. Rebuild after making changes, using the same Node.js version
and dependencies for both builds.

```sh
pnpm build
mkdir -p .vitest/reference
cp -R dist .vitest/reference/
# Make changes, then rebuild.
pnpm build
pnpm bench:compare .vitest/reference/dist
```

The command warms up both builds and times offline scans of the same directories,
alternating which build runs first. It checks each pair's results for equality
after clearing scan and version timestamps and the scan duration. Keep the
checkout unchanged during the run. The table shows median times and the median
of the paired speedups.

The three “Many” cases use a temporary Git repository with 32 workspaces,
512 source files and 512 ignored logs. The manifest case disables ignore
processing to isolate pattern matching. The other two exercise Git exclusions
and file statistics.

The two “Ignored build” cases scan another temporary Git repository with 20,000
files directly inside an ignored `build/` directory. Both templates look for
Xcode files one level below the root, which can make these scans sensitive to
the size of ignored directories. Both builds scan the same fixtures, with setup
and cleanup outside the measurements.

A speedup above 1× favors the current build. Relative MAD is the median absolute
deviation of those speedups divided by their median.

The tests already run serially. Throttling a process can limit CPU use, but other
processes can still compete for CPU and disk. Pairing reduces the effect of load
that changes slowly. If the variation is large relative to the change, repeat on
a quieter host or increase the number of pairs, for example with
`pnpm bench:compare .vitest/reference/dist 30`.

## License matching

Run `pnpm bench:licenses` for the deterministic license mutation benchmark. It compares the compact matcher with the frozen results from the previous full-text matcher in `license-matching-baseline.json`. Input hashes prevent silently comparing different cases; this baseline is intentionally not overwritten by the benchmark.

The cases and assertions are shared with `test/license-matching.test.ts`. See [license matching](../../docs/license-matching.md) for the corpus, interpretation, and data generation workflow.
