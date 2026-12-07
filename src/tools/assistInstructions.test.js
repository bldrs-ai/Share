import fs from 'fs'
import path from 'path'
import {wireToolName} from '../assist'
import {INSTRUCTION_TOOL_NAMES, shareAssistInstructions, wire} from './assistInstructions'
import {createShareAssistRegistry} from './assistHost'


describe('tools/assistInstructions', () => {
  // The module restates Assist's wire naming so the hosted relay can import
  // it under plain Node; the two must not drift.
  it.each(INSTRUCTION_TOOL_NAMES)('names %s as Assist puts it on the wire', (name) => {
    expect(wire(name)).toBe(wireToolName(name))
    expect(shareAssistInstructions()).toContain(wireToolName(name))
  })

  it('names only tools Share\'s registry has', () => {
    const registry = createShareAssistRegistry()
    try {
      const names = registry.list().map((tool) => tool.name)
      expect(names).toEqual(expect.arrayContaining([...INSTRUCTION_TOOL_NAMES]))
    } finally {
      registry.dispose()
    }
  })

  // Share#2240: on a STEP circuit board the assistant said the file was
  // "rather than a building or architectural model", because the prompt opened
  // with "building and CAD models". A mocked relay can't show a model obeying a
  // prompt, so these pin the wording that does the work. The hosted relay sends
  // this same text after its preamble (ai-chat.test.js pins that join).
  describe('does not assume an architectural model', () => {
    const text = shareAssistInstructions()

    it('names non-architectural kinds alongside buildings', () => {
      expect(text).toMatch(/3D models of every kind/)
      expect(text).toMatch(/circuit boards/)
      expect(text).toMatch(/meshes and scenes/)
    })

    it('tells the model to infer the kind from the tools and treat any kind as normal', () => {
      expect(text).toMatch(/Don't assume what kind of model is open/)
      expect(text).toMatch(/any kind is normal here/)
    })

    it('describes the spatial tool as a hierarchy for every format, not only sites and storeys', () => {
      expect(text).toMatch(/assembly or scene tree for other formats/)
      expect(text).not.toMatch(/web viewer for building and CAD models/)
      expect(text).not.toMatch(/lists sites, buildings and storeys\./)
    })
  })

  // #1673: a mention is a `ref:` link the client turns into a chip. The model
  // must not write a permalink itself, nor show a bare ref as prose.
  it('has the model link named elements as ref: links, never URLs or bare refs', () => {
    const text = shareAssistInstructions()
    expect(text).toMatch(/\[Wall 3\]\(ref:e123\)/)
    expect(text).toMatch(/Link only refs from tool results/)
    expect(text).toMatch(/never write any other URL for an element/)
    expect(text).toMatch(/a ref appears only inside a link, never as bare text/)
  })

  // #2498: the new shell's composer writes a dragged selection chip as the
  // same `ref:` link. The model must read it as the element meant and pass
  // its ref on, not refuse it for not coming from a tool.
  it('has the model take the user\'s own ref: links as the elements they mean', () => {
    const text = shareAssistInstructions()
    expect(text).toMatch(/The user may name an element the same way/)
    expect(text).toMatch(/Pass it to the tools exactly as written/)
    expect(text).toMatch(/Link only refs from tool results or the user's message/)
  })

  // Owner testing on the #2268 preview: with linking phrased as one rule beside
  // "don't show refs unless they ask", the model linked only when asked. Linking
  // is the default, and nothing may read as an opt-in.
  it('makes linking the default in every answer, not something the user has to ask for', () => {
    const text = shareAssistInstructions()
    expect(text).toMatch(/Every time your answer names an element/)
    expect(text).toMatch(/in every answer without being asked/)
    expect(text).toMatch(/link the first few and the element that contains them/)
    expect(text).not.toMatch(/unless they ask/)
  })

  // Owner testing on SEESTRASSE: two refs in one link target,
  // [Küchenzeile](ref:e546633, ref:e546662), is not a Markdown link at all (a
  // destination can't hold a space), so it rendered as text with the raw refs.
  it('asks for one ref per link, with a same-name example', () => {
    const text = shareAssistInstructions()
    expect(text).toMatch(/One ref per link/)
    expect(text).toMatch(/\[Kitchen\]\(ref:e1\) and \[Kitchen\]\(ref:e2\)/)
  })

  // Owner testing on SEESTRASSE: "select all the kitchen sinks" searched
  // IfcSink, Spüle and Kitchen, found nothing, and asked, though the storey
  // held Küchenzeile units with the sinks in them.
  it('has the model look at what is there and act on the best match when a search finds nothing', () => {
    const text = shareAssistInstructions()
    expect(text).toMatch(/often another language, a product or trade name, or an assembly/)
    expect(text).toMatch(/list what is actually there/)
    expect(text).toMatch(/act on the best match, saying what you chose and why/)
    expect(text).toMatch(/Ask only when no candidate fits/)
  })

  it('imports nothing, so the relay can load it under plain Node ESM', () => {
    const source = fs.readFileSync(path.join(__dirname, 'assistInstructions.js'), 'utf8')
    expect(source).not.toMatch(/^\s*import\s/m)
  })
})
