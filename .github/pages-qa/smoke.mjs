// Check the compiled entry document in an isolated browser. No external traffic.
import {chromium} from '@playwright/test'
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {join, sep} from 'node:path'

const files=new Map(readdirSync('public',{recursive:true,withFileTypes:true})
  .filter(e=>e.isFile()).map(e=>{
    const file=join(e.parentPath,e.name)
    return [file.slice(7).split(sep).join('/'),file]
  }))
const routes=JSON.parse(readFileSync('public/content.js','utf8')
  .replace(/^\s*const content\s*=\s*/,'').replace(/;\s*$/,'')).keys
assert.ok(routes.length>=31 && new Set(routes).size===routes.length)
for(const name of ['index','plans','billing','privacy','contact','demo','security','setup'])
  assert.ok(routes.includes(name),'Missing route '+name)
for(const file of ['common-1','common-2','ui-2'])
  assert.equal(readFileSync('public/fonts/'+file+'.woff2').toString('ascii',0,4),'wOF2')
for(const width of [320,460,640])
  assert.equal(readFileSync('public/images/bag-'+width+'.webp').toString('ascii',8,12),'WEBP')

const release=JSON.parse(readFileSync('.github/pages-build/studio.json','utf8'))
const version=release.prefix+'/'
for(const file of ['common-1','common-2','ui-2'])
  assert.equal(readFileSync('public/'+version+'fonts/'+file+'.woff2').toString('ascii',0,4),'wOF2')
for(const width of [320,460,640])
  assert.equal(readFileSync('public/'+version+'images/bag-'+width+'.webp').toString('ascii',8,12),'WEBP')
assert.deepEqual(readFileSync('public/index.html'),readFileSync('public/'+version+'index.html'))
const browser=await chromium.launch({channel:process.env.LEADOMX_CHROME_CHANNEL || 'chrome'})
try {
  const page=await browser.newPage({serviceWorkers:'block'})
  const root='https://leadomx.invalid/leadomx-demo/'
  const errors=[]
  page.setDefaultTimeout(6000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',async route=>{
    const url=route.request().url().split(/[?#]/)[0]
    const path=url.startsWith(root) && files.get(decodeURIComponent(url.slice(root.length))||'index.html')
    if(path)return route.fulfill({path})
    errors.push('Unexpected or missing resource: '+url)
    return route.abort()
  })
  await page.goto(root)
  await page.locator('#sitebar').waitFor()
  const titles=new Set()
  for(const name of routes){
    await page.goto(root+'#'+name)
    await page.waitForFunction(({name,previous})=>
      location.hash==='#'+name && document.title!==previous &&
      document.querySelector('main h1')?.textContent.trim() && document.querySelector('main').innerText.length>70,
      {name,previous:[...titles].at(-1)},{timeout:8000})
    assert.equal(new URL(page.url()).hash,'#'+name)
    const title=await page.title()
    assert.ok(title.includes('لیدومیکس')&&!titles.has(title),'Missing or repeated title for '+name)
    titles.add(title)
    assert.ok((await page.locator('main h1').first().innerText()).trim(),name)
    assert.doesNotMatch(await page.locator('main').innerText(),/\bundefined\b|\bNaN\b|\[object Object\]|موردنظر پیدا نشد/,name)
    assert.ok(await page.locator('footer').count(),name)
    const images=await page.locator('img[src]').evaluateAll(els=>els.map(e=>e.src))
    for(const src of images)assert.ok(src.startsWith('data:image/')||
      (src.startsWith(root+version)&&files.has(src.slice(root.length))),name+' missing image '+src)
    if(name==='demo')await page.locator('[data-run-demo]').waitFor()
    if(name==='plans')await page.locator('#recommend').waitFor()
    if(name==='index')await page.locator('#time-calculator').waitFor()
  }
  assert.equal(titles.size,routes.length)
  await page.waitForLoadState('networkidle',{timeout:15000})
  assert.deepEqual(errors,[])
  console.log('Compiled Pages smoke test passed for '+routes.length+' routes and '+files.size+' files.')
} finally {
  await browser.close()
}
