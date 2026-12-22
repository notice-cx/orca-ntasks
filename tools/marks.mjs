/**
 * Draws the small symbols the panel shows into assets/marks/: `node tools/marks.mjs`.
 *
 * Orca's panels take images from the plugin's folder and no drawings, so each symbol is a PNG, four
 * times the size it is shown at. The states, kinds and priorities look as they do in Ntasks.
 *
 * Orca loads 64 different images for an open panel and draws an empty frame for any further one.
 * So a symbol has one file for light and dark, and there are at most 64.
 *
 * It needs Google Chrome, and nothing from npm. On another system, set CHROME to its program.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const FOLDER = fileURLToPath(new URL('../assets/marks/', import.meta.url))
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'

/** Each reads on light and on dark: at least 3 to 1 against both. */
const c = {
  quiet: '#7C7E8A',
  accent: '#5470F2',
  wait: '#C07A08',
  block: '#E0444F',
  done: '#27995A',
  top: '#A441B3'
}
/** The tag for high priority is pale, so it has a file for each theme. */
const HIGH = { light: ['#FCE9FE', '#9429A5'], dark: ['#47234C', '#E7A9F1'] }
/** The tile of an Area: its prefix's first letter, white on one of these, with its name beside it. */
const HUES = ['#5C6B00', '#0A776E', '#0B7391', '#2A67B0', '#B03D76', '#A2552C']

/** Lucide icons, https://lucide.dev, under the ISC licence. */
const ICONS = {
  task: '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
  bug: '<path d="M12 20v-9"/><path d="M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z"/><path d="M14.12 3.88 16 2"/><path d="M21 21a4 4 0 0 0-3.81-4"/><path d="M21 5a4 4 0 0 1-3.55 3.97"/><path d="M22 13h-4"/><path d="M3 21a4 4 0 0 1 3.81-4"/><path d="M3 5a4 4 0 0 0 3.55 3.97"/><path d="M6 13H2"/><path d="m8 2 1.88 1.88"/><path d="M9 7.13V6a3 3 0 1 1 6 0v1.13"/>',
  feature:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  epic: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  decision:
    '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/>',
  approval:
    '<path d="M14 13V8.5C14 7 15 7 15 5a3 3 0 0 0-6 0c0 2 1 2 1 3.5V13"/><path d="M20 15.5a2.5 2.5 0 0 0-2.5-2.5h-11A2.5 2.5 0 0 0 4 15.5V17a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1z"/><path d="M5 22h14"/>',
  steps:
    '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  chore:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"/>',
  other:
    '<path d="M5 3a2 2 0 0 0-2 2"/><path d="M19 3a2 2 0 0 1 2 2"/><path d="M21 19a2 2 0 0 1-2 2"/><path d="M5 21a2 2 0 0 1-2-2"/><path d="M9 3h1"/><path d="M9 21h1"/><path d="M14 3h1"/><path d="M14 21h1"/><path d="M3 9v1"/><path d="M21 9v1"/><path d="M3 14v1"/><path d="M21 14v1"/>',
  agent:
    '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  person: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>'
}
/** Simple Icons, CC0. */
const CLAUDE =
  'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z'
/** OpenAI's Blossom, for Codex. */
const BLOSSOM =
  'M508.749 317.399C516.777 287.314 508.991 253.884 485.389 230.282C461.788 206.681 428.36 198.895 398.273 206.923C376.231 184.928 343.39 174.956 311.148 183.596C278.906 192.234 255.45 217.292 247.36 247.361C217.291 255.451 192.233 278.91 183.595 311.149C174.957 343.391 184.927 376.232 206.924 398.274C198.896 428.359 206.683 461.789 230.284 485.391C253.885 508.992 287.313 516.779 317.401 508.75C339.442 530.745 372.286 540.717 404.525 532.079C436.767 523.441 460.223 498.384 468.313 468.315C498.383 460.224 523.44 436.766 532.078 404.526C540.716 372.285 530.747 339.443 508.749 317.402V317.399ZM470.899 244.776C486.892 260.77 493.488 282.601 490.687 303.412L415.577 260.046C412.411 258.218 408.509 258.218 405.345 260.046L317.401 310.82V277.526C317.401 275.191 318.652 273.005 320.676 271.837L387.644 233.174C414.178 218.353 448.346 222.223 470.901 244.776H470.899ZM357.837 311.144L398.275 334.491V381.185L357.837 404.532L317.398 381.185V334.491L357.837 311.144ZM264.776 269.693C265.207 239.305 285.644 211.649 316.453 203.393C338.3 197.54 360.505 202.744 377.127 215.573L302.014 258.937C298.848 260.764 296.898 264.144 296.898 267.798V369.346L268.065 352.699C266.043 351.531 264.776 349.353 264.776 347.017V269.691V269.693ZM203.391 316.454C209.244 294.608 224.854 277.978 244.276 269.999V356.73C244.276 360.384 246.226 363.763 249.392 365.591L337.337 416.365L308.503 433.013C306.481 434.181 303.961 434.188 301.939 433.02L234.971 394.357C208.868 378.789 195.138 347.261 203.391 316.454ZM244.775 470.9C228.781 454.906 222.186 433.075 224.986 412.264L300.096 455.63C303.263 457.457 307.164 457.457 310.328 455.63L398.273 404.856V438.149C398.273 440.485 397.022 442.671 394.997 443.839L328.029 482.502C301.495 497.322 267.327 493.452 244.772 470.9H244.775ZM450.897 445.982C450.466 476.371 430.029 504.027 399.22 512.283C377.373 518.136 355.168 512.932 338.547 500.102L413.659 456.738C416.826 454.911 418.775 451.532 418.775 447.877V346.329L447.609 362.977C449.631 364.145 450.897 366.323 450.897 368.659V445.985V445.982ZM512.282 399.221C506.429 421.068 490.819 437.697 471.397 445.676V358.946C471.397 355.292 469.448 351.912 466.281 350.085L378.336 299.311L407.17 282.663C409.192 281.495 411.712 281.487 413.734 282.655L480.702 321.318C506.805 336.887 520.536 368.415 512.282 399.221Z'

const svg = (width, height, box, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width * 4}" height="${height * 4}" viewBox="${box}">${body}</svg>`
const icon = (name, colour) =>
  svg(
    16,
    16,
    '0 0 24 24',
    `<g fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`
  )
const ring = (colour, more = '') =>
  `<circle cx="7" cy="7" r="5.25" fill="none" stroke="${colour}" stroke-width="1.5" ${more}/>`
const letters = (text, x, y, size, colour) =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-family='${FONT}' font-weight="650" font-size="${size}" fill="${colour}">${text}</text>`

const marks = {}
const states = {
  open: ring(c.quiet),
  'in-progress': `${ring(c.accent)}<path d="M7 3.75a3.25 3.25 0 0 1 0 6.5z" fill="${c.accent}"/>`,
  waiting: `${ring(c.wait)}<circle cx="7" cy="7" r="2.4" fill="${c.wait}"/>`,
  blocked: `<circle cx="7" cy="7" r="6" fill="${c.block}"/><rect x="3.6" y="6.15" width="6.8" height="1.7" rx=".85" fill="#fff"/>`,
  parked: ring(c.quiet, 'stroke-dasharray="2.4 1.72"'),
  done: `<circle cx="7" cy="7" r="6" fill="${c.done}"/><path d="M4.3 7.2l1.8 1.8 3.6-3.8" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
}
for (const [name, body] of Object.entries(states)) marks[`state-${name}`] = svg(14, 14, '0 0 14 14', body)
for (const kind of ['task', 'bug', 'feature', 'epic', 'decision', 'approval', 'steps', 'chore', 'other'])
  marks[`kind-${kind}`] = icon(kind, c.quiet)
// Amber is the colour of what waits for the person, here as in Ntasks.
for (const kind of ['decision', 'approval', 'steps']) marks[`ask-${kind}`] = icon(kind, c.wait)
const box = (body) => svg(16, 16, '0 0 16 16', body)
const filled = `<rect x="1" y="1" width="14" height="14" rx="4" fill="${c.accent}"/>`
const stroke = `fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"`
marks['box-empty'] = box(
  `<rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3.5" fill="none" stroke="${c.quiet}" stroke-width="1.3"/>`
)
marks['box-some'] = box(`${filled}<path d="M5 8h6" ${stroke}/>`)
marks['box-all'] = box(`${filled}<path d="M4.6 8.2l2.3 2.3 4.5-4.8" ${stroke}/>`)
const tag = (figure, fill, ink) =>
  svg(22, 16, '0 0 22 16', `<rect width="22" height="16" rx="4" fill="${fill}"/>${letters(figure, 11, 12, 11, ink)}`)
marks['priority-0'] = tag('P0', c.top, '#fff')
for (const [theme, [fill, ink]] of Object.entries(HIGH)) marks[`priority-1-${theme}`] = tag('P1', fill, ink)
marks['who-codex'] = svg(16, 16, '176 176 364 364', `<path fill="${c.quiet}" d="${BLOSSOM}"/>`)
marks['who-agent'] = icon('agent', c.quiet)
marks['who-person'] = svg(
  16,
  16,
  '0 0 24 24',
  `<circle cx="12" cy="12" r="12" fill="${c.quiet}"/><g transform="translate(5.4 4.4) scale(.55)" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round">${ICONS.person}</g>`
)
/** How much is done, in eighths. */
for (let eighth = 0; eighth <= 8; eighth++) {
  const around = 2 * Math.PI * 5.5
  marks[`progress-${eighth}`] = svg(
    16,
    16,
    '0 0 16 16',
    `<g fill="none" stroke-width="3"><circle cx="8" cy="8" r="5.5" stroke="#8A8D98" stroke-opacity=".32"/>${
      eighth === 0
        ? ''
        : `<circle cx="8" cy="8" r="5.5" stroke="#2BA25F" stroke-dasharray="${(around * eighth) / 8} ${around}" transform="rotate(-90 8 8)"/>`
    }</g>`
  )
}
marks['who-claude'] = svg(16, 16, '0 0 24 24', `<path fill="#D97757" d="${CLAUDE}"/>`)
marks.logo = svg(
  40,
  40,
  '0 0 20 20',
  '<rect width="20" height="20" rx="5.5" fill="#2745D4"/><path d="M6.5 14V6l7 8V6" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
)
for (const [index, letter] of [...'abcdefghijklmnopqrstuvwxyz'].entries())
  marks[`area-${letter}`] = svg(
    18,
    18,
    '0 0 18 18',
    `<rect width="18" height="18" rx="5" fill="${HUES[index % HUES.length]}"/>${letters(letter.toUpperCase(), 9, 12.9, 11, '#fff')}`
  )

/** Chrome draws every symbol on a canvas and prints the page, which then holds the PNGs as text. */
const page = `<!doctype html><meta charset="utf-8"><body><script type="module">
for (const [name, source] of Object.entries(${JSON.stringify(marks).replaceAll('</', '<\\/')})) {
  const image = new Image()
  image.src = 'data:image/svg+xml,' + encodeURIComponent(source)
  await image.decode()
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
  canvas.getContext('2d').drawImage(image, 0, 0)
  const line = document.createElement('p')
  line.textContent = name + ' ' + canvas.toDataURL('image/png')
  document.body.append(line)
}
</script>`

const work = mkdtempSync(join(tmpdir(), 'marks-'))
try {
  writeFileSync(join(work, 'marks.html'), page)
  const printed = execFileSync(
    CHROME,
    [
      '--headless=new',
      '--no-first-run',
      `--user-data-dir=${join(work, 'profile')}`,
      '--virtual-time-budget=20000',
      '--dump-dom',
      pathToFileURL(join(work, 'marks.html')).href
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
  )
  const drawn = [...printed.matchAll(/<p>([\w-]+) data:image\/png;base64,([^<]+)<\/p>/gu)]
  const wanted = Object.keys(marks).length
  if (wanted > 64) throw new Error(`${wanted} symbols are more than Orca loads.`)
  if (drawn.length !== wanted) throw new Error(`Chrome drew ${drawn.length} of ${wanted} symbols.`)
  rmSync(FOLDER, { recursive: true, force: true })
  mkdirSync(FOLDER, { recursive: true })
  for (const [, name, data] of drawn) writeFileSync(join(FOLDER, `${name}.png`), Buffer.from(data, 'base64'))
  console.log(`${wanted} symbols in assets/marks/`)
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
