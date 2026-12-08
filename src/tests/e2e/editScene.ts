import {Page} from '@playwright/test'


/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * @param page
 * @return each element's live instances in the scene, by element id: the
 *   world-space translation of each, rounded
 */
export async function sceneElements(page: Page): Promise<Record<string, number[][]>> {
  return await page.evaluate(() => {
    const out: Record<string, number[][]> = {}
    ;(window as any).store.getState().model.traverse((o: any) => {
      if (!o.isBatchedMesh) {
        return
      }
      o.updateWorldMatrix(true, false)
      // three's own record of which instance ids are in use.
      o._instanceInfo.forEach((info: any, batchId: number) => {
        if (!info.active) {
          return
        }
        const local = o.matrixWorld.clone()
        o.getMatrixAt(batchId, local)
        const world = o.matrixWorld.clone().multiply(local)
        const parent = o.instanceParents[batchId]
        const PLACES = 1000
        const at = [world.elements[12], world.elements[13], world.elements[14]]
          .map((n: number) => Math.round(n * PLACES) / PLACES)
        out[parent] = [...(out[parent] ?? []), at]
      })
    })
    return out
  })
}
/* eslint-enable @typescript-eslint/no-explicit-any */
