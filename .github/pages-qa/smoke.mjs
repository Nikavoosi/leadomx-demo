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
  const jump=page.locator('#jump')
  assert.deepEqual(await jump.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),routes)
  for(const name of routes){
    await page.goto(root+'#'+name)
    await page.waitForFunction(k=>document.querySelector('#jump').value===k,name)
    assert.equal(await jump.inputValue(),name)
    assert.ok((await page.locator('main h1').innerText()).trim(),name)
    assert.equal(await page.locator('main').innerText().then(s=>/\bundefined\b|\bNaN\b|\[object Object\]/.test(s)),false,name)
    const images=await page.locator('img[src]').evaluateAll(els=>els.map(e=>e.getAttribute('src')))
    for(const src of images)assert.ok(src.startsWith('data:image/')||files.has(src),name+' missing image '+src)
  }
  await page.waitForLoadState('networkidle',{timeout:15000})
  assert.deepEqual(errors,[])
  console.log('Compiled Pages smoke test passed for '+routes.length+' routes and '+files.size+' files.')
} finally {
  await browser.close()
}
