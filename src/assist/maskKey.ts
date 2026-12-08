/**
 * How a saved provider key is shown back to its owner: the key's type prefix,
 * the first four characters of the secret, a fixed run of stars, the last
 * four (ai-workspace.md §"Key custody"). `sk-or-v1-657b***********9231`.
 *
 * The star count is fixed so the mask does not give away the key's length,
 * and a key too short to hide most of itself shows no secret characters at
 * all. The settings field renders this and never the key itself, so the key
 * is not in the DOM of a page that is only showing it.
 */

/** Stars between the shown ends, whatever the key's length. */
const STAR_COUNT = 11
export const MASK_STARS = '*'.repeat(STAR_COUNT)

/** Characters of the secret shown at each end. */
const SHOWN = 4

/** Fewer secret characters than this and showing both ends would give away most of the key. */
const MIN_SECRET_FOR_ENDS = 12

/**
 * A recognised `sk-…-` type prefix: `sk-`, then any number of lowercase
 * segments each ending in `-` (`or-`, `v1-`, `ant-`, `api03-`, `proj-`). The
 * secret starts after the last of them.
 */
const PREFIX = /^sk-(?:[a-z][a-z0-9]{0,11}-)*/


/**
 * @param key a provider key, or '' for none
 * @return the mask to show for it, '' for an empty key
 */
export function maskKey(key: string): string {
  if (key === '') {
    return ''
  }
  const prefix = PREFIX.exec(key)?.[0] ?? ''
  const secret = key.slice(prefix.length)
  if (secret.length < MIN_SECRET_FOR_ENDS) {
    return prefix + MASK_STARS
  }
  return prefix + secret.slice(0, SHOWN) + MASK_STARS + secret.slice(-SHOWN)
}
