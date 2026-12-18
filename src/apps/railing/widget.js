/**
 * The Railing app's page script (public/widgets/railing.html), built to
 * docs/widgets/railing.js by tools/esbuild/build.js. It runs in the Apps
 * drawer's iframe: measurements in, the solved curve out, and the piece
 * handed to the host viewer as an OBJ over the Apps message port
 * (Components/Apps/AppsMessagesHandler.js, `openModel`).
 *
 * All the geometry is in wreathGeometry.js; this file only reads the form
 * and draws.
 */
import {
  blockSize,
  gentlestAlong,
  invalidReason,
  railProfile,
  solveWreath,
  stations,
  sweepMesh,
  toObj,
} from './wreathGeometry'


// The turn this app was first made for, as measured on site.
const DEFAULTS = {across: 6.5, along: 6, up: 9, rise: 7.75, run: 9.75, width: 3.5, depth: 2, spacing: 2}
const OBJ_NAME = 'railing-wreath.obj'
const SIXTEENTHS = 16
const PX_PER_INCH = 10
const PAD = 24
const DRAW_SAMPLES = 120
const ONE_DECIMAL = 1

const form = document.getElementById('inputs')
const problem = document.getElementById('problem')
const results = document.getElementById('results')
const status = document.getElementById('status')
let port = null


/**
 * @param {number} inches
 * @return {string} as a tape reads, to the nearest 1/16
 */
function frac(inches) {
  const total = Math.round(Math.abs(inches) * SIXTEENTHS)
  const whole = Math.floor(total / SIXTEENTHS)
  let num = total % SIXTEENTHS
  let den = SIXTEENTHS
  while (num && num % 2 === 0) {
    num /= 2
    den /= 2
  }
  const sign = inches < 0 && total ? '-' : ''
  if (!num) {
    return `${sign}${whole}"`
  }
  return whole ? `${sign}${whole}-${num}/${den}"` : `${sign}${num}/${den}"`
}


/** @return {object} the form's values as numbers */
function readInput() {
  const input = {}
  for (const name of Object.keys(DEFAULTS)) {
    input[name] = form.elements[name].valueAsNumber
  }
  return input
}


/**
 * @param {object} input
 * @return {string|null} why nothing can be drawn
 */
function reasonFor(input) {
  const reason = invalidReason(input)
  if (reason) {
    return reason
  }
  if (!(input.width > 0) || !(input.depth > 0) || !(input.spacing > 0)) {
    return 'Rail width, rail depth and station spacing must be more than zero.'
  }
  if (input.width >= input.across) {
    return 'The rail is as wide as the turn: across must be more than the rail width.'
  }
  return null
}


/**
 * @param {string} tag
 * @param {string} [text]
 * @return {HTMLElement}
 */
function el(tag, text) {
  const node = document.createElement(tag)
  if (text !== undefined) {
    node.textContent = text
  }
  return node
}


/**
 * @param {object} input
 * @param {object} solved
 * @param {object} mesh
 */
function drawSummary(input, solved, mesh) {
  const size = blockSize(mesh)
  const gentlest = gentlestAlong(input)
  const rows = [
    ['Stair pitch', `${solved.pitchDeg.toFixed(ONE_DECIMAL)}°`],
    ['Steepest pitch in the piece', `${solved.peakPitchDeg.toFixed(ONE_DECIMAL)}°`],
    ['Gentlest along', frac(gentlest)],
    ['Centreline length in plan', frac(solved.length)],
    ['Inside radius of the turn', frac((input.across - input.width) / 2)],
    ['Block that contains it', `${frac(size.x)} x ${frac(size.y)} x ${frac(size.z)} high`],
  ]
  const list = document.getElementById('summary')
  list.replaceChildren()
  for (const [term, value] of rows) {
    list.append(el('dt', term), el('dd', value))
  }
}


/**
 * @param {object} solved
 * @param {number} spacing
 */
function drawStations(solved, spacing) {
  const table = document.getElementById('stations')
  table.replaceChildren()
  const head = el('tr')
  for (const title of ['#', 'Along', 'x', 'y', 'Rail top', 'Pitch', 'Heading']) {
    head.append(el('th', title))
  }
  table.append(head)
  stations(solved, spacing).forEach((mark, index) => {
    const row = el('tr')
    const cells = [
      String(index), frac(mark.along), frac(mark.x), frac(mark.y), frac(mark.z),
      `${mark.pitchDeg.toFixed(ONE_DECIMAL)}°`, `${mark.headingDeg.toFixed(0)}°`,
    ]
    for (const cell of cells) {
      row.append(el('td', cell))
    }
    table.append(row)
  })
}


/**
 * Plan on the left, the unrolled falling line on the right, to one scale.
 *
 * @param {object} input
 * @param {object} solved
 */
function drawDrawing(input, solved) {
  const points = []
  for (let i = 0; i <= DRAW_SAMPLES; i++) {
    const s = solved.length * i / DRAW_SAMPLES
    points.push({s, ...solved.at(s)})
  }
  const planWidth = (input.along + (input.across / 2)) * PX_PER_INCH
  const planHeight = input.across * PX_PER_INCH
  const fallWidth = solved.length * PX_PER_INCH
  const fallHeight = input.up * PX_PER_INCH
  const fallLeft = planWidth + (PAD * 2)
  const width = fallLeft + fallWidth + PAD
  const height = Math.max(planHeight, fallHeight) + (PAD * 2)
  const base = height - PAD
  const plan = points.map((p) => `${PAD + (p.x * PX_PER_INCH)},${base - (p.y * PX_PER_INCH)}`).join(' ')
  const fall = points.map((p) => `${fallLeft + (p.s * PX_PER_INCH)},${base - (p.z * PX_PER_INCH)}`).join(' ')
  const turnAt = fallLeft + (input.along * PX_PER_INCH)
  // Built as a string: every value above is a number this script computed.
  document.getElementById('drawing').innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Plan and falling line of the curved piece">
      <g fill="none" stroke="#b5651d" stroke-width="3">
        <polyline points="${plan}"/>
        <polyline points="${fall}"/>
      </g>
      <g stroke="#888" stroke-dasharray="4 3">
        <line x1="${fallLeft}" y1="${base}" x2="${fallLeft + fallWidth}" y2="${base}"/>
        <line x1="${turnAt}" y1="${base}" x2="${turnAt}" y2="${PAD}"/>
      </g>
      <g font-size="11" fill="currentColor">
        <text x="${PAD}" y="14">Plan</text>
        <text x="${fallLeft}" y="14">Falling line</text>
        <text x="${turnAt + 3}" y="${PAD + 10}">turn starts</text>
      </g>
    </svg>`
}


/** @return {object|null} `{input, solved, mesh}` when the form solves */
function solveForm() {
  const input = readInput()
  const reason = reasonFor(input)
  problem.hidden = !reason
  problem.textContent = reason || ''
  results.hidden = Boolean(reason)
  if (reason) {
    return null
  }
  const solved = solveWreath(input)
  if (solved.dips) {
    problem.hidden = false
    problem.textContent = 'The rail dips below level before it rises. Shorten along.'
  }
  return {input, solved, mesh: sweepMesh(solved, railProfile(input.width, input.depth))}
}


/** Redraw everything from the form. */
function render() {
  status.textContent = ''
  const result = solveForm()
  if (!result) {
    return
  }
  drawSummary(result.input, result.solved, result.mesh)
  drawDrawing(result.input, result.solved)
  drawStations(result.solved, result.input.spacing)
}


for (const [name, value] of Object.entries(DEFAULTS)) {
  form.elements[name].value = value
}
form.addEventListener('input', render)
form.addEventListener('submit', (event) => event.preventDefault())

document.getElementById('gentlest').addEventListener('click', () => {
  const input = readInput()
  if (!invalidReason({...input, along: 0})) {
    const TENTHS = 100
    form.elements.along.value = Math.ceil(gentlestAlong(input) * TENTHS) / TENTHS
    render()
  }
})

document.getElementById('show').addEventListener('click', () => {
  const result = solveForm()
  if (!result) {
    return
  }
  if (!port) {
    status.textContent = 'Open this app inside Bldrs Share to show the piece in the viewer.'
    return
  }
  status.textContent = 'Opening in the viewer…'
  port.postMessage({action: 'openModel', name: OBJ_NAME, type: 'obj', text: toObj(result.mesh)})
})

document.getElementById('download').addEventListener('click', () => {
  const result = solveForm()
  if (!result) {
    return
  }
  const link = el('a')
  link.href = URL.createObjectURL(new Blob([toObj(result.mesh)], {type: 'text/plain'}))
  link.download = OBJ_NAME
  link.click()
  URL.revokeObjectURL(link.href)
})

// The host hands over one end of a MessageChannel once the frame has loaded
// (AppIFrame.jsx). Only a same-origin parent is taken as the host.
window.addEventListener('message', (event) => {
  if (event.data !== 'init' || event.origin !== window.location.origin || !event.ports[0]) {
    return
  }
  port = event.ports[0]
  port.onmessage = ({data}) => {
    if (data?.action === 'openModel') {
      status.textContent = data.response?.ok ? 'Shown in the viewer.' : `Could not open it: ${data.response?.error || 'unknown error'}`
    }
  }
})

render()
