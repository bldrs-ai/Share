/**
 * An output and everything it imports statically, directly or through other
 * outputs: what the browser must fetch before the output runs. Chunks reached
 * only by `import()` are left out.
 *
 * @param {object} metafile esbuild's metafile
 * @param {string} output a key of `metafile.outputs`
 * @return {Array<string>} output paths, `output` first
 */
export function staticOutputsOf(metafile, output) {
  const found = new Set([output])
  // A Set's iteration also visits what is added while it runs.
  for (const each of found) {
    for (const {path, kind} of metafile.outputs[each]?.imports ?? []) {
      if (kind === 'import-statement' && metafile.outputs[path]) {
        found.add(path)
      }
    }
  }
  return [...found]
}
