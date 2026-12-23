/**
 * Draws the cover, the wide picture at the top of the plugin's page in Orca's directory:
 *
 *   node tools/cover.mjs            draws tools/cover/c.html into assets/cover.webp
 *   node tools/cover.mjs a a.png    draws another one, into a PNG
 *
 * Orca takes a cover of 1600 by 1000 px and at most 1024 KB. As a PNG, the engraving is larger than that.
 *
 * tools/cover/ holds the sources. valley.webp is the art of ntasks.notice.cx (assets/NOTICE.md says where
 * it is from). The two panel-*.png are the panel at twice its size, drawn by Orca's own code from the
 * invented tasks in src/testing/sample.ts: the scenario `started-together`, and "Done when" in `task`.
 * Redraw them when the panel looks different.
 *
 * It needs Google Chrome, and the fonts that `npm install` brings. On another system, set CHROME to its program.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const LIMIT = 1024 * 1024
const [name = 'c', file = fileURLToPath(new URL('../assets/cover.webp', import.meta.url))] = process.argv.slice(2)

const work = mkdtempSync(join(tmpdir(), 'cover-'))
const chrome = (url, ...options) =>
  execFileSync(
    CHROME,
    [
      '--headless=new',
      '--no-first-run',
      `--user-data-dir=${join(work, 'profile')}`,
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--window-size=1600,1000',
      '--virtual-time-budget=10000',
      // Lets a page here load the art and a script beside it.
      '--allow-file-access-from-files',
      ...options,
      url.href
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
  )

try {
  const png = file.endsWith('.png') ? resolve(file) : join(work, 'cover.png')
  chrome(new URL(`cover/${name}.html`, import.meta.url), `--screenshot=${png}`)
  if (png !== resolve(file)) {
    // Chrome prints the page once it has loaded, the picture in it included, and the page then holds the
    // WebP as text. A script that awaits the picture itself can come too late.
    writeFileSync(
      join(work, 'encode.html'),
      `<!doctype html><body><img src="data:image/png;base64,${readFileSync(png, 'base64')}"><script>
addEventListener('load', () => {
  const [image] = document.images
  const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight })
  canvas.getContext('2d').drawImage(image, 0, 0)
  document.body.textContent = canvas.toDataURL('image/webp', 0.94)
})
</script>`
    )
    const [, data] = chrome(pathToFileURL(join(work, 'encode.html')), '--dump-dom').match(/data:image\/webp;base64,([\w+/=]+)/u) ?? []
    if (!data) throw new Error('Chrome did not encode the cover.')
    const cover = Buffer.from(data, 'base64')
    if (cover.length > LIMIT) throw new Error(`${cover.length} bytes are more than Orca takes for a cover.`)
    writeFileSync(file, cover)
    console.log(`${file}: ${Math.round(cover.length / 1024)} KB`)
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
