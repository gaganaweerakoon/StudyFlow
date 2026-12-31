import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const bundle = await build({
  bundle:true, write:false, jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {ProgressPanel} from './src/companion/ProgressPanel';
    function Demo(){
      const [pins,setPins]=useState([]);
      return <ProgressPanel source="Phone" xp={2285} streak={11} pins={pins} onPin={setPins}
        awards={[{id:'a',title:'Early bird'},{id:'b',title:'Steady progress'}]}/>;
    }
    createRoot(document.querySelector('main')).render(<Demo/>);
  `},
});
const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
try {
  const page = await browser.newPage();
  await page.setContent('<main class="ac ac-page"></main>');
  await page.addStyleTag({content:'*{box-sizing:border-box}'+
    readFileSync('.studyflow-preview/src/components/shell/achievementGallery.css','utf8')+
    readFileSync('src/companion/ProgressPanel.css','utf8')});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.getByText('Level 5').waitFor();
  await page.getByText('215 XP to level 6').waitFor();
  await page.locator('summary').press('Enter');
  const [first,second]=await page.getByRole('button').all();
  await first.press('Space');
  await second.click();
  assert.equal(await first.getAttribute('aria-pressed'),'false');
  assert.equal(await second.getAttribute('aria-pressed'),'true');
  for(const width of [320,600,1280]){
    await page.setViewportSize({width,height:640});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await second.click();
  assert.equal(await second.getAttribute('aria-pressed'),'false');
} finally {
  await browser.close();
}
