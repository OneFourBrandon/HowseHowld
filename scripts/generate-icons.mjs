import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const svg = await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8')
const browser = await chromium.launch()
const page = await browser.newPage()

await page.setContent(`
  <style>
    * { box-sizing: border-box }
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden }
    svg { display: block; width: 100%; height: 100% }
  </style>
  ${svg}
`)

for (const [size, name] of [
  [192, 'icon-192.png'],
  [512, 'icon-512.png'],
  [180, 'apple-touch-icon.png'],
]) {
  await page.setViewportSize({ width: size, height: size })
  await page.screenshot({
    path: fileURLToPath(new URL(`../public/${name}`, import.meta.url)),
    omitBackground: false,
  })
}

// Android draws a notification's small icon from its transparency alone, in one colour,
// so it needs the house by itself. The full logo would show as a solid square.
const badge = await readFile(new URL('./assets/notification-badge.svg', import.meta.url), 'utf8')
await page.setContent(`<style>body { margin: 0 } svg { display: block; width: 96px; height: 96px }</style>${badge}`)
await page.setViewportSize({ width: 96, height: 96 })
await page.screenshot({
  path: fileURLToPath(new URL('../public/notification-badge.png', import.meta.url)),
  omitBackground: true,
})

await browser.close()
