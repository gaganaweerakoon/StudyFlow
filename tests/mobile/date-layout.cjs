// Run with Node and Playwright. Set PIP_DRIVER and PIP_CHROMIUM for external installs.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const css = ['phone', 'dashboard', 'mobile-polish', 'workspace-ui', 'planner', 'analytics', 'touch-targets']
  .map(name => readFileSync('src/mobile/standalone/' + name + '.css', 'utf8')).join('\n');
const week = 'Mon Tue Wed Thu Fri Sat Sun'.split(' ');
const buttons = week.map((day,i) => `<button data-slot="button"><small>${day}</small><strong>${i+1}</strong></button>`).join('');
function fixture(count) {
  const bars = Array.from({length:count}, (_,i) =>
    `<button aria-pressed="${i===5}"><i style="height:70%"></i></button>`).join('');
  const labels = Array.from({length:count}, (_,i) => i % Math.ceil(count/7) ? '' :
    `<small data-index="${i}" style="left:${100*(i+.5)/count}%">${count===7?week[i]:i+1}</small>`).join('');
  return `<div class="phone">
    <main data-page="Analytics"><div class="content"><div class="sf analytics">
      <div class="an-controls"><div class="an-range"><button>‹</button><label><svg></svg>Dec 26 – Jan 1<input type="date"></label><button>›</button></div><button class="sf-picker">All subjects</button></div>
      <div data-slot="card"><div class="an-chart"><div class="an-axis"><span>16h</span><span>8h</span><span>0</span></div><div class="an-bars">${bars}${labels}</div></div></div>
    </div></div></main>
    <main data-page="Today"><div class="content"><div class="sf"><div class="sf-schedule" data-slot="card">
      <div class="sf-week"><button data-slot="button">‹</button>${week.map((day,i)=>`<button>${day}<b>${i+1}</b></button>`).join('')}<button data-slot="button">›</button></div>
    </div></div></div></main>
    <main data-page="Plan"><div class="pl sf"><div data-slot="tabs"><div class="pl-calendar" data-slot="card">
      <div class="pl-dates pl-Week">${buttons}</div>
      <div class="pl-dates pl-Month">${week.map(day=>`<small>${day}</small>`).join('')}<button data-slot="button" style="grid-column-start:5">1</button></div>
    </div></div></div></main>
  </div>`;
}
(async () => {
  const browser = await chromium.launch({executablePath: process.env.PIP_CHROMIUM});
  try {
    const page = await browser.newPage();
    for (const count of [7,14,30,11]) {
      await page.setContent(`<style>*{box-sizing:border-box;margin:0}button{font:inherit;border:0}</style><style>${css}</style>${fixture(count)}`);
      for (const width of [320,360,375,390,412,440,600,768]) {
        await page.setViewportSize({width,height:900});
        for (const scale of [1,1.3]) {
          const errors = await page.evaluate(scale => {
            const phone = document.querySelector('.phone');
            phone.style.fontSize = scale+'rem';
            phone.dataset.large = String(scale>=1.3);
            const errors = [];
            const rect = el => el.getBoundingClientRect();
            const center = el => rect(el).x + rect(el).width/2;
            for (const el of document.querySelectorAll('main,.sf-week,.pl-dates,.an-bars,.an-controls')) {
              if (el.scrollWidth > el.clientWidth+1) errors.push('overflow '+(el.className || el.dataset.page));
            }
            for (const selector of ['.sf-week','.pl-Week','.an-bars']) {
              const items = [...document.querySelectorAll(selector+' button')];
              if (items.some(el => Math.abs(rect(el).y+rect(el).height/2-rect(items[1]).y-rect(items[1]).height/2)>1)) errors.push(selector+' wrapped');
            }
            const bars = document.querySelectorAll('.an-bars button');
            for (const label of document.querySelectorAll('.an-bars small')) {
              if (Math.abs(center(label)-center(bars[label.dataset.index]))>1) errors.push('misaligned bar');
            }
            const friday = document.querySelector('.pl-Month small:nth-child(5)');
            if (Math.abs(center(friday)-center(document.querySelector('.pl-Month button')))>1) errors.push('month offset');
            if (rect(document.querySelector('.an-range label')).height>49) errors.push('range wrapped');
            return errors;
          },scale);
          assert.deepEqual(errors,[],JSON.stringify({width,scale,count,errors}));
        }
      }
    }
    console.log('64 mobile layout cases passed');
  } finally { await browser.close(); }
})();
