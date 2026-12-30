import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'vite'
import tailwind from '@tailwindcss/vite'
import { mountPip, waitForPip } from '../tests/pip/context/mount.mjs'

// Use the desktop Tailwind build. An esbuild-only mount omits utility colors.
test('Goal removal stays visible and requires confirmation in both themes', async () => {
  const { chromium } = await import(process.env.PIP_DRIVER + '/index.mjs')
  const result = await build({
    root: import.meta.dirname, configFile: false, logLevel: 'error',
    plugins: [tailwind()],
    build: { write: false, rollupOptions: { input: import.meta.dirname + '/src/index.css' } }
  })
  const css = result.output.find(asset => asset.fileName.endsWith('.css')).source
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM })
  try {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
      const goals = ['Inorganic Chemistry', 'Physics'].map((title, i) => ({
        id: 'g' + i, title, category: 'weekly', current: 0, target: 1, unit: 'milestones',
        deadline: '2027-02-01', milestones: [{ id: 'm' + i, label: 'Revise', completed: false }]
      }))
      await mountPip(page, {
        goals, subjects: [], tasks: [], notes: [], sessions: [], decks: [], flashcards: [],
        exams: [], quizzes: [], focusHistory: [], preferences: { name: 'Synthetic' }
      }, { extraImports: "import { GoalsView } from './components/views/GoalsView'", extraUi: '<GoalsView/>' })
      await page.addStyleTag({ content: css })
      await page.evaluate(mode => {
        document.documentElement.dataset.theme = mode
        document.documentElement.classList.toggle('dark', mode === 'dark')
      }, theme)
      const open = page.getByRole('button', { name: 'Delete goal Inorganic Chemistry' })
      const modal = page.getByRole('dialog', { name: 'Delete goal' })
      const confirm = modal.getByRole('button', { name: 'Delete goal', exact: true })
      const cancel = modal.getByRole('button', { name: 'Cancel' })
      await open.click()
      assert.ok(await cancel.evaluate(el => el === document.activeElement))
      for (const state of ['normal', 'hover']) {
        if (state === 'hover') await confirm.hover()
        const contrast = await confirm.evaluate(async el => {
          await Promise.all(el.getAnimations().map(animation => animation.finished))
          const ctx = document.createElement('canvas').getContext('2d')
          function luminance(color) {
            ctx.fillStyle = color
            ctx.fillRect(0, 0, 1, 1)
            const [r,g,b] = ctx.getImageData(0,0,1,1).data
            const linear = v => v <= 10 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4
            return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b)
          }
          const style = getComputedStyle(el)
          luminance(getComputedStyle(el.closest('dialog')).backgroundColor)
          const bg = luminance(style.backgroundColor)
          const fg = luminance(style.color)
          return (Math.max(bg, fg) + .05) / (Math.min(bg, fg) + .05)
        })
        console.log(theme, state, 'contrast', contrast.toFixed(2))
        assert.ok(contrast >= 4.5, `${theme} ${state} contrast ${contrast.toFixed(2)}:1`)
      }
      await cancel.click()
      await open.click()
      await page.keyboard.press('Escape')
      await open.click()
      await confirm.click()
      await page.waitForFunction(() => window.app.goals.length === 1)
      await page.evaluate(() => window.app.saveWorkspace())
      await page.reload()
      await waitForPip(page)
      assert.deepEqual(await page.evaluate(() => window.app.goals.map(goal => goal.id)), ['g1'])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
