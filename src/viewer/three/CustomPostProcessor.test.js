import {RenderPass} from 'postprocessing'
import {Camera, Scene, UnsignedShortType} from 'three'
import CustomPostProcessor from './CustomPostProcessor'
import {MultisampleRenderPass} from './multisampleRenderPass'


// OutlineEffect builds a RenderPass over a cloned material that jsdom's three
// can't make; the order and canvas tests below need only an outline-shaped
// EffectPass, so a pass-through effect stands in.
jest.mock('postprocessing', () => {
  const actual = jest.requireActual('postprocessing')
  return {
    ...actual,
    OutlineEffect: class extends actual.Effect {
      /** A pass-through effect. */
      constructor() {
        super('OutlineStandIn', 'void mainImage(const in vec4 c, const in vec2 uv, out vec4 o) { o = c; }')
      }
    },
  }
})
jest.mock('./outlineBatching', () => ({patchOutlineForBatchedMeshes: () => {}}))


/**
 * Minimal WebGLRenderer stand-in satisfying EffectComposer.addPass
 * (drawing-buffer size + context attributes queries).
 *
 * @return {object}
 */
function fakeRenderer() {
  return {
    getSize: (v) => v.set(4, 4),
    getDrawingBufferSize: (v) => v.set(4, 4),
    getContext: () => ({getContextAttributes: () => ({alpha: true})}),
    capabilities: {},
    autoClear: true,
  }
}


describe('CustomPostProcessor', () => {
  it('pins the composer depth attachment to 16-bit (UnsignedShortType)', () => {
    // The z-fight fix: the scene depth-tests in the composer's input
    // buffer; an explicit 16-bit depth texture restores the pre-r184
    // format where coincident BIM interfaces tie uniformly and draw
    // order resolves them stably. See the constructor comment.
    const postProcessor = new CustomPostProcessor(fakeRenderer(), new Scene(), new Camera())
    const composer = postProcessor.getComposer
    // postprocessing >= 6.39.6: each ping-pong buffer owns a depth
    // texture; the scene can land in either, so both are pinned.
    for (const buffer of [composer.inputBuffer, composer.outputBuffer]) {
      expect(buffer.depthTexture?.isDepthTexture).toBe(true)
      expect(buffer.depthTexture.type).toBe(UnsignedShortType)
    }
    // The stable-depth copy passes sample from must match: it is filled by
    // a depth blit, which needs identical formats on both ends, and a
    // depth-consuming pass would otherwise read a different precision.
    expect(composer.stableDepthTexture.type).toBe(UnsignedShortType)
  })
})


describe('CustomPostProcessor ambient occlusion (look on, the default)', () => {
  const build = () => new CustomPostProcessor(fakeRenderer(), new Scene(), new Camera())

  it('builds N8AO before tone mapping and runs it, as the Neutral look asks', () => {
    const pp = build()
    const names = pp.getComposer.passes.map((p) => p.constructor.name)
    expect(pp.getAOMethod()).toBe('n8ao')
    expect(pp.getAOEnabled()).toBe(true)
    expect(pp.isAORunning()).toBe(true)
    // After the RenderPass, before the tone-mapping EffectPass: occlusion
    // darkens linear colour, then everything is tone-mapped together.
    const n8ao = pp.getComposer.passes.indexOf(pp._n8aoStage)
    expect(n8ao).toBeGreaterThan(names.indexOf('RenderPass'))
    expect(n8ao).toBeLessThan(pp.getComposer.passes.indexOf(pp._toneMappingPass))
  })

  it('suspends AO for motion without forgetting that it is enabled', () => {
    const pp = build()
    pp.setAOSuspended(true)
    expect(pp.isAORunning()).toBe(false)
    expect(pp.getAOEnabled()).toBe(true)
    pp.setAOSuspended(false)
    expect(pp.isAORunning()).toBe(true)
  })

  it('stays off after a resume when the look turned AO off', () => {
    const pp = build()
    pp.setAOEnabled(false)
    pp.setAOSuspended(true)
    pp.setAOSuspended(false)
    expect(pp.isAORunning()).toBe(false)
  })

  it('builds SSAO only when picked, inserted before N8AO, and runs one method at a time', () => {
    const pp = build()
    expect(pp._ssaoPass).toBeNull()
    pp.setAOMethod('ssao')
    const passes = pp.getComposer.passes
    expect(passes.indexOf(pp._ssaoStage)).toBeLessThan(passes.indexOf(pp._n8aoStage))
    expect(pp._ssaoStage.enabled).toBe(true)
    expect(pp._normalPass.enabled).toBe(true)
    expect(pp._n8aoStage.enabled).toBe(false)
    pp.setAOMethod('n8ao')
    expect(pp._ssaoStage.enabled).toBe(false)
    expect(pp._normalPass.enabled).toBe(false)
    expect(pp._n8aoStage.enabled).toBe(true)
  })
})


describe('CustomPostProcessor AO baked into the hover cache', () => {
  it('runs each AO pass in place: no swap, marked for the hover cache', () => {
    const pp = new CustomPostProcessor(fakeRenderer(), new Scene(), new Camera())
    pp.setAOMethod('ssao')
    for (const stage of [pp._n8aoStage, pp._ssaoStage]) {
      expect(stage.needsSwap).toBe(false)
      expect(stage.bakesIntoHoverCache).toBe(true)
    }
  })
})


describe('CustomPostProcessor AO level (motionAO.js fades)', () => {
  it('scales N8AO\'s exponent by the level, and skips the pass at 0', () => {
    const pp = new CustomPostProcessor(fakeRenderer(), new Scene(), new Camera())
    const full = pp._n8aoPass.configuration.intensity
    const half = 0.5
    pp.setAOLevel(half)
    expect(pp._n8aoPass.configuration.intensity).toBeCloseTo(full * half, 5)
    expect(pp.isAORunning()).toBe(true)
    pp.setAOLevel(0)
    expect(pp.isAORunning()).toBe(false)
    pp.setAOLevel(1)
    expect(pp._n8aoPass.configuration.intensity).toBeCloseTo(full, 5)
    expect(pp.isAORunning()).toBe(true)
  })
})


describe('CustomPostProcessor antialiasing (#2525)', () => {
  const build = () => new CustomPostProcessor(fakeRenderer(), new Scene(), new Camera())

  it('draws the scene with a MultisampleRenderPass, still a RenderPass to the hover overlay', () => {
    const pp = build()
    const scenePass = pp.getComposer.passes.find((pass) => pass instanceof RenderPass)
    expect(scenePass).toBe(pp.getRenderPass())
    expect(scenePass).toBeInstanceOf(MultisampleRenderPass)
    expect(pp.isMultisampling()).toBe(false)
    pp.setMultisample(4, true)
    expect(pp.isMultisampling()).toBe(true)
    pp.setMultisample(4, false)
    expect(pp.isMultisampling()).toBe(false)
    expect(pp.getRenderPass().samples).toBe(4)
    pp.setMultisample(0, true)
    expect(pp.isMultisampling()).toBe(false)
  })

  it('builds no edge smoothing until asked, then keeps it last, after outlines added later', () => {
    const pp = build()
    const before = pp.getComposer.passes.length
    pp.setEdgeSmoothingActive(false)
    expect(pp.getEdgePass()).toBeNull()
    expect(pp.getComposer.passes.length).toBe(before)

    expect(pp.setEdgeSmoothingActive(true)).toBe(true)
    const edge = pp.getEdgePass()
    pp.createOutlineEffect({})
    const passes = pp.getComposer.passes
    expect(passes[passes.length - 1]).toBe(edge)
    expect(edge.enabled).toBe(true)
  })

  it('draws the canvas from edge smoothing while it runs, else from the pass before it', () => {
    const pp = build()
    pp.createOutlineEffect({})
    pp.setEdgeSmoothingActive(true)
    const passes = pp.getComposer.passes
    const edge = pp.getEdgePass()
    const before = () => passes[passes.indexOf(edge) - 1]
    expect(edge.renderToScreen).toBe(true)
    expect(before().renderToScreen).toBe(false)
    // At rest, moving: the pass before draws the canvas, as before #2525.
    pp.setEdgeSmoothingActive(false)
    expect(edge.enabled).toBe(false)
    expect(before().renderToScreen).toBe(true)
    // An outline added while it is off takes over the canvas; the old one
    // draws into the buffer again.
    const oldBefore = before()
    pp.createOutlineEffect({})
    expect(oldBefore.renderToScreen).toBe(false)
    expect(before().renderToScreen).toBe(true)
    expect(passes.filter((pass) => pass.renderToScreen && pass.enabled)).toHaveLength(1)
  })

  it('takes edge smoothing out at Off, keeping the composer\'s 16-bit depth', () => {
    const pp = build()
    const lastBefore = pp.getComposer.passes[pp.getComposer.passes.length - 1]
    pp.setEdgeSmoothingActive(true)
    pp.disposeEdgeSmoothing()
    const composer = pp.getComposer
    expect(pp.getEdgePass()).toBeNull()
    expect(composer.passes[composer.passes.length - 1]).toBe(lastBefore)
    expect(lastBefore.renderToScreen).toBe(true)
    expect(composer.inputBuffer.depthTexture?.type).toBe(UnsignedShortType)
    expect(composer.stableDepthTexture?.type).toBe(UnsignedShortType)
  })
})
