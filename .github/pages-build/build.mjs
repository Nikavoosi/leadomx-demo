import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import subset from 'subset-font'
import {minify_sync} from 'terser'
const widths = [320,460,640]
for(const width of widths) {
  await sharp('images/bag.webp').resize({width,withoutEnlargement:true}).webp({lossless:true,effort:6}).toFile('images/bag-'+width+'.webp')
}
const read = file => readFileSync(file,'utf8')
const dataURL=file=>'data:image/webp;base64,'+readFileSync(file).toString('base64')
function characters(read) {
  return [...new Set([...['index.html','site.css','app.js','content.js'].map(read).join('')])].sort()
}
const text=characters(read).join('')
for(const n of [1,2]){
  const font=readFileSync('fonts/'+n+'.woff2')
  writeFileSync('fonts/common-'+n+'.woff2',await subset(font,text,{targetFormat:'woff2'}))
}
const latin=' !().0123456789@L_abdegmoprstuvx«»'
const original=readFileSync('fonts/2.woff2')
writeFileSync('fonts/ui-2.woff2',await subset(original,latin,{targetFormat:'woff2'}))
let html = read('index.html')
function replace(tag, value) {
  if (html.split(tag).length !== 2) throw Error('Unexpected page template: '+tag)
  html = html.replace(tag, () => value)
}
const originalCss=read('site.css')
const used=characters(read).map(ch=>ch.codePointAt(0))
const common=[1,2].map(n=>{
  const rule=originalCss.match(/@font-face\{[^}]+\}/g)[n-1]
  const coverage=used.filter(c=>n===2 ? c>=32 && c<=255 : c>=1536 && c<=1791 || c>=8192 && c<=8303)
  return rule.replace('fonts/'+n+'.woff2','fonts/common-'+n+'.woff2').replace(/unicode-range:[^;}]+/,'unicode-range:'+coverage.map(c=>'U+'+c.toString(16)).join(','))
})
common.push(common[1].replace('common-2.woff2','ui-2.woff2').replace(/unicode-range:[^;}]+/,'unicode-range:' + [...latin].map(ch=>'U+'+ch.codePointAt(0).toString(16)).join(',')))
const css=originalCss.replace('images/flourish.webp',dataURL('images/flourish.webp'))+'\n'+common.join('\n')
if (/<\/style/i.test(css)) throw Error('Unsafe style boundary')
const set = widths.map(w=>'images/bag-'+w+'.webp '+w+'w').concat('images/bag.webp 920w').join(', ')
const sizes = '(max-width:565px) 46vw, (max-width:780px) 205px, (max-width:1140px) 22.4vw, min(21vw, 288px)'
const hints = [
  '<link rel="preload" href="fonts/common-1.woff2" as="font" type="font/woff2" crossorigin>',
  '<link rel="preload" href="fonts/ui-2.woff2" as="font" type="font/woff2" crossorigin>',
  '<link rel="preload" href="images/brand.webp" as="image">',
  '<script>',
  'if(!location.hash || location.hash==="#index"){',
  'const panel=document.createElement("link");panel.rel="preload";panel.as="image";panel.href="views/rule-current.jpg";panel.fetchPriority="high";document.head.append(panel);',
  'const hero=document.createElement("link");hero.rel="preload";hero.as="image";hero.imageSrcset="'+set+'";hero.imageSizes="'+sizes+'";document.head.append(hero);',
  'for(const file of ["orbit","ig"]){const p=document.createElement("link");p.rel="preload";p.as="image";p.href="images/"+file+".webp";document.head.append(p)}',
  '}</script>'
]
replace('<link rel="stylesheet" href="site.css">', hints.join('\n')+'\n<style>'+css+'</style>')
for (const name of ['content.js','app.js']) {
  let source = read(name)
  if(name==='app.js'){
    const original='src="images/bag.webp"'
    if(!source.includes(original)) throw Error('Missing product image')
    source=source.replaceAll(original,original+' srcset="'+set+'" sizes="'+sizes+'"')
    for(const icon of ["ava","spark","zap"]){
      const file='images/'+icon+'.webp'
      source=source.replace('src="'+file+'"','src="'+dataURL(file)+'"')
    }
  }
  source=minify_sync(source,{compress:false,mangle:true,format:{inline_script:true}}).code
  if (/<\/script|<!--/i.test(source)) throw Error('Unsafe script boundary in '+name)
  replace('<script src="'+name+'"></script>', '<script>'+source+'</script>')
}

// Keep the previous generated assets for browsers that still have the earlier page.
// The active entry and all versioned files must match the reviewed Studio export
// byte-for-byte, allowing only the Pages deployment prefix in text assets.
const {prefix,files,origin}=JSON.parse(read(new URL('./studio.json',import.meta.url)))
assert.match(prefix,/^studio-[a-f0-9]{8}$/)
assert.equal(prefix,'studio-'+origin['index.html'].slice(0,8))
assert.deepEqual(Object.keys(files).sort(),Object.keys(origin).sort())
assert.ok(Object.keys(files).length>=31)
const sha=b=>createHash('sha256').update(b).digest('hex')
for(const [name,expected] of Object.entries(files)){
  assert.match(name,/^(?:index\.html|(?:images|fonts|views|assets)\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+)$/)
  const data=readFileSync(prefix+'/'+name)
  assert.equal(sha(data),expected,name)
  const raw=/\.(?:js|css|html)$/.test(name)
    ? data.toString('utf8').replaceAll('/leadomx-demo/'+prefix+'/', '/') : data
  assert.equal(sha(raw),origin[name],'Unexpected changes to '+name)
}
const entry=read(prefix+'/index.html')
assert.ok(entry.includes('id="root"') && entry.includes('/leadomx-demo/'+prefix+'/assets/'))
writeFileSync('index.html',entry)
