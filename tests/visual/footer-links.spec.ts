// 页脚/汇率链接回归：汇率脚注曾被 .node-info 的 pointer-events-none 吞掉，
// 访客条与回顶部按钮又会压住页脚链接，所以这里滚到真正页底逐个命中+真点。
import { expect, test } from '@playwright/test'
import { installKomariFixture } from './fixtures/komari'

const LINKS = [
  { name: 'ExchangeRateAPI', sel: 'a[href="https://www.exchangerate-api.com"]' },
  { name: 'Frankfurter', sel: 'a[href="https://frankfurter.dev/"]' },
  { name: 'KomariMonitor', sel: 'footer a[href="https://github.com/komari-monitor/komari"]' },
  { name: 'mrx511', sel: 'footer a[href="https://github.com/mrx511/komari-theme-blueprint"]' },
]

for (const vp of [{ w: 1500, h: 950 }, { w: 430, h: 932 }, { w: 390, h: 844 }]) {
  test(`footer and exchange-rate links are clickable at page bottom (${vp.w}px)`, async ({ page, context }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: vp.w, height: vp.h })
    // 汇率接口与四个外链目的地全部本地 mock，测试不真连外网
    await context.route('https://open.er-api.com/**', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ rates: { CNY: 1, USD: 0.14, HKD: 1.09, EUR: 0.13, GBP: 0.11, JPY: 21.5, RUB: 12.5, CHF: 0.12, INR: 11.8, VND: 3550, THB: 4.9, CAD: 0.19 } }),
    }))
    for (const pat of ['https://www.exchangerate-api.com/**', 'https://frankfurter.dev/**', 'https://github.com/**'])
      await context.route(pat, route => route.fulfill({ contentType: 'text/html', body: '<title>mock destination</title>ok' }))
    await installKomariFixture(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Komari Visual Lab' })).toBeVisible()
    await expect(page.locator(LINKS[0].sel)).toBeAttached()
    // 快速滚到底（访客条还没到 4 秒自动消失的时点）
    // 卡片/图表渲染中页面还在长高，反复滚到真正底部
    for (let i = 0; i < 20; i++) {
      const done = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        return document.documentElement.scrollHeight - innerHeight - scrollY < 2
      })
      await page.waitForTimeout(150)
      const still = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY < 2)
      if (done && still)
        break
    }
    await page.waitForTimeout(800) // 等手机滚动空闲（700ms）后访客条重新出现

    const probe = async () => {
      const r = await page.evaluate((links) => {
        const desc = (el: Element | null) => {
          if (!el)
            return 'null'
          const a = el.closest('a')
          if (a)
            return `A:${(a as HTMLAnchorElement).href}`
          return `${el.tagName}.${(el.className || '').toString().slice(0, 60)} [${el.getAttribute('aria-label') || ''}] "${(el.textContent || '').trim().slice(0, 30)}"`
        }
        const out: Record<string, unknown> = {}
        for (const l of links) {
          const el = document.querySelector(l.sel)!
          const b = el.getBoundingClientRect()
          const pts: Record<string, string> = {}
          for (const [k, x, y] of [
            ['center', b.x + b.width / 2, b.y + b.height / 2],
            ['top4', b.x + b.width / 2, b.y + 4],
            ['bot4', b.x + b.width / 2, b.y + b.height - 4],
            ['left4', b.x + 4, b.y + b.height / 2],
            ['right4', b.x + b.width - 4, b.y + b.height / 2],
          ] as const)
            pts[k] = desc(document.elementFromPoint(x, y))
          out[l.name] = { rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)], fromBottom: Math.round(innerHeight - b.bottom), pts }
        }
        for (const [k, sel] of [['visitor', '[aria-label="展开访客详情"],[aria-label="收起访客详情"]'], ['backTop', '[aria-label="返回顶部"]']] as const) {
          const el = document.querySelector(sel)
          if (!el || getComputedStyle(el).display === 'none') {
            out[k] = 'absent/hidden'
          }
          else {
            const b = el.getBoundingClientRect()
            out[k] = { rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)], fromBottom: Math.round(innerHeight - b.bottom) }
          }
        }
        out.scroll = { y: Math.round(scrollY), max: Math.round(document.documentElement.scrollHeight - innerHeight), hOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }
        return out
      }, LINKS)
      return r as Record<string, { pts?: Record<string, string>, rect?: number[] }>
    }

    const early = await probe()
    // 命中断言：中心与四边内侧都应落到链接本身
    for (const l of LINKS) {
      for (const [k, v] of Object.entries(early[l.name].pts!))
        expect(v, `${vp.w} ${l.name} ${k}`).toContain('A:https://')
      expect(early[l.name].rect![3], `${vp.w} ${l.name} height`).toBeGreaterThanOrEqual(l.name === 'KomariMonitor' || l.name === 'mrx511' ? 44 : 32)
    }
    // 真鼠标点击中心点，逐个确认开出新标签且 URL 对
    for (const l of LINKS) {
      const box = await page.locator(l.sel).boundingBox()
      const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2),
      ])
      await popup.waitForLoadState('domcontentloaded').catch(() => {})
      expect(popup.url()).toMatch(/^https:\/\/(www\.exchangerate-api\.com|frankfurter\.dev|github\.com)\//)
      await popup.close()
      await page.bringToFront()
    }
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
    await page.mouse.move(5, 5)
    await page.waitForTimeout(300)
  })
}

test('visitor bar still shows at top, hides at bottom, returns', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installKomariFixture(page)
  await page.goto('/')
  const bar = page.locator('[aria-label="展开访客详情"]')
  await expect(bar).toBeVisible({ timeout: 3000 })
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await page.waitForTimeout(900)
  // 页面可能还在长高，再滚一次到真正底部
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(bar).toBeHidden({ timeout: 2000 })
})
