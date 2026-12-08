import {expect, test} from '@playwright/test'
import {SCRIPT} from '../../assist/openrouterSse.fixture'
import {openEditChat} from '../../tests/e2e/assistChat'
import {sceneElements} from '../../tests/e2e/editScene'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'


/**
 * create-320 (#2574): the assistant adds an extruded solid. The real chat,
 * with MSW's scripted model (assist/openrouterSse.fixture.ts
 * `columnPrompt`) calling `edit.createExtrusion`; what the REAL tool did is
 * read off the scene and the model's tree.
 */
const QUESTION = 'Add a cylinder of radius 0.25 "Column", 3 high at (4, 5, 6)?'


describeMobileAndDesktop('Assistant creates an extrusion', () => {
  test('asked for a column, the user approves and it is in the model as an IfcColumn', async ({page}) => {
    await openEditChat(page)
    const source = await sceneElements(page)

    await page.getByRole('textbox', {name: 'Message the assistant'}).fill(SCRIPT.columnPrompt)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('group', {name: QUESTION})).toBeVisible()
    expect(await sceneElements(page)).toEqual(source)

    await page.getByRole('button', {name: 'Approve'}).click()
    await expect(page.getByText(SCRIPT.columnAddedText)).toBeVisible()
    await expect(page.getByTestId('BotChat-Action').last()).toContainText('Added Column')
    await expect(page.getByTestId('BotChat-RefChip')).toHaveText(SCRIPT.columnLabel)
    await expect(page.getByTestId('BotChat-RefChip-Disabled')).toHaveCount(0)

    // In the scene where it was asked: the profile's origin is the base.
    const withColumn = await sceneElements(page)
    const added = Object.keys(withColumn).filter((id) => !(id in source))
    expect(added).toHaveLength(1)
    expect(withColumn[added[0]]).toEqual([SCRIPT.columnArgs.base])

    // And in the model's tree, under the name and class the call gave it
    // (the tree spells a class as the source's own rows do, upper-case).
    const row = await page.evaluate((id) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const {rootElement} = (window as any).store.getState()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const found = (rootElement.children ?? []).find((child: any) => `${child.expressID}` === id)
      return found ? {name: found.Name?.value ?? found.Name, type: found.type} : null
    }, added[0])
    expect(row).toEqual({name: 'Column', type: 'IFCCOLUMN'})

    await page.getByRole('button', {name: 'Undo: Added Column'}).click()
    await expect(page.getByTestId('BotChat-Undone')).toBeVisible()
    expect(await sceneElements(page)).toEqual(source)
  })
})
