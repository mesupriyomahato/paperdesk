import {navigation,start,percent,stop} from './motion.js'
import icons from './icons.js'
const $=id=>document.getElementById(id)
const modes={
 edit:['grid-dashboard-02','Organize PDF','Drag to reorder. Rotate, delete, duplicate or copy a page as PNG.'],
 compress:['minus-square','Compress PDF','Reduce file size while keeping images at their original resolution.'],
 lock:['lock-close','Lock PDF','Set an opening password with AES-256 encryption.'],
 unlock:['lock-open','Unlock PDF','Save a copy without the opening password.'],
 png:['photo-image','PDF to PNG','Get one image per page. Multiple pages download as a ZIP.'],
//  slides:['layout-grid-stack-down','PDF to PPTX','Create editable text boxes and separate pictures. Each page needs selectable text.'],
//  word:['file-02','To Word','Convert PDF or PPTX into editable paragraphs and pictures. Each page or slide needs text.']
}
let mode,file,doc,engine,images=[],pages=[],url,dragged,subset=false
function toast(text, error=false){
  const item=document.createElement('div')
  if(!error)item.innerHTML=icons['check-tick-circle']
  item.append(text)
  $('stack').append(item)
  if($('stack').children.length>3) $('stack').firstChild.remove()
  setTimeout(()=>item.remove(),3200)
}
function clear(){
  if(url) URL.revokeObjectURL(url)
  $('save').hidden=true
  $('run').hidden=false
  $('error').textContent=''
}
function reset(){
  clear()
  doc?.destroy()
  doc=file=null
  images.forEach(URL.revokeObjectURL)
  images=[]
  pages=[]
  $('grid').replaceChildren()
  for(const id of ['key','confirm','pass','picker']) $(id).value=''
  for(const id of ['edit','panel','current','new','options']) $(id).hidden=true
  $('drop').hidden=false
}
for(const [key,[icon,label,note]] of Object.entries(modes)){
  const button=document.createElement('button')
  button.className='swiper-slide'
  button.innerHTML=icons[icon]+label
  $('tools').append(button)
  button.onclick=()=>{
    if(key===mode)return
    reset()
    mode=key
    for(const b of $('tools').children)b.setAttribute('aria-pressed',String(b===button))
    $('title').textContent=label
    $('note').textContent=note
    $('picker').accept=key==='word'?'.pdf,.pptx':'.pdf'
    $('drag').textContent=key==='word'?'Drop a PDF or PPTX here':'Drop a PDF here'
  }
}
$('tools').firstChild.click()
navigation()
$('pick').insertAdjacentHTML('afterbegin',icons['upload-up'])
$('drop').onclick=$('change').onclick=()=>$('picker').click()
$('picker').onchange=()=>select($('picker').files[0])
document.ondragover=e=>{
  e.preventDefault()
  if(e.dataTransfer.types.includes('Files')) $('drop').classList.add('over')
}
document.ondragleave=()=> $('drop').classList.remove('over')
document.ondrop=e=>{
  e.preventDefault()
  $('drop').classList.remove('over')
  if(e.dataTransfer.files.length)select(e.dataTransfer.files[0])
}
$('wait').oncancel=e=>e.preventDefault()
async function progress(text){
  const match=text.match(/(\d+) of (\d+)/)
  percent(match?5+85*Number(match[1])/Number(match[2]):text.startsWith('Building')?93:5)
  await new Promise(resolve=>setTimeout(resolve,18))
}
async function task(action){
  if($('wait').open)return
  clear()
  $('wait').showModal()
  start()
  try{
    await progress('Preparing document…')
    await action()
    percent(100)
    await new Promise(resolve=>setTimeout(resolve,350))
  }catch(e){
    console.error(e)
    $('error').textContent=e.message
    if($('panel').hidden)toast(e.message, true)
  }finally{stop();$('wait').close()}
}
function select(next){
  if(!next || $('wait').open)return
  const deck=mode==='word'&&/\.pptx$/i.test(next.name)
  if(!deck&&!/\.pdf$/i.test(next.name))return toast('Choose '+$('picker').accept,true)
  reset()
  task(async()=>{
    if(!deck){
      engine ||= (await import('./mupdf.js')).default
      doc=new engine.PDFDocument(new Uint8Array(await next.arrayBuffer()))
      if(!doc.needsPassword()&&!doc.countPages())throw Error('This PDF has no pages.')
    }
    file=next
    $('name').textContent=file.name
    $('panel').hidden=false
    $('drop').hidden=true
    $('current').hidden=!doc?.needsPassword()
    $('new').hidden=mode!=='lock'
    $('options').hidden=mode!=='compress'
    $('run').textContent={edit:'Preview pages',word:'Create Word document',slides:'Create PowerPoint',png:'Export PNG'}[mode]||modes[mode][1]
    if(mode==='edit'&&$('current').hidden)await preview()
  })
}
function raster(index,width){
  const page=doc.loadPage(index)
  const [x,y,r,b]=page.getBounds()
  const scale=Math.min(width?width/(r-x):2,4096/Math.max(r-x,b-y))
  const pix=page.toPixmap(engine.Matrix.scale(scale,scale),engine.ColorSpace.DeviceRGB)
  const blob=new Blob([pix.asPNG()],{type:'image/png'})
  pix.destroy()
  page.destroy()
  return blob
}
async function preview(){
  for(let i=images.length;i<doc.countPages();i++){
    await progress('Opening page '+(i+1)+' of '+doc.countPages())
    images.push(URL.createObjectURL(raster(i,260)))
  }
  $('edit').hidden=false
  $('run').textContent='Save PDF'
  $('reset').click()
}
$('reset').onclick=()=>{
  pages=images.map((src,index)=>({index,angle:0}))
  draw()
}
$('all').onclick=()=>{
  pages.forEach(p=>p.angle=(p.angle+90)%360)
  draw()
}
async function copyPage(p){
  const bitmap=await createImageBitmap(raster(p.index))
  const canvas=document.createElement('canvas')
  canvas.width=p.angle%180?bitmap.height:bitmap.width
  canvas.height=p.angle%180?bitmap.width:bitmap.height
  const ctx=canvas.getContext('2d')
  ctx.translate(canvas.width/2,canvas.height/2)
  ctx.rotate(p.angle*Math.PI/180)
  ctx.drawImage(bitmap,-bitmap.width/2,-bitmap.height/2)
  bitmap.close()
  return new Promise(resolve=>canvas.toBlob(resolve))
}
function draw(){
  clear()
  $('grid').replaceChildren()
  pages.forEach((p,i)=>{
    const card=document.createElement('article')
    card.draggable=true
    card.ondragstart=e=>{dragged=i;e.dataTransfer.setData('text/plain',String(i))}
    card.ondragend=()=>dragged=undefined
    function move(to){
      pages.splice(to,0,pages.splice(i,1)[0])
      draw()
    }
    card.ondrop=e=>{
      if(dragged===undefined)return
      e.preventDefault()
      pages.splice(i,0,pages.splice(dragged,1)[0])
      dragged=undefined
      draw()
    }
    const img=new Image()
    img.src=images[p.index]
    img.draggable=false
    img.style.transform='rotate('+p.angle+'deg)'
    const bar=document.createElement('div')
    const number=document.createElement('span')
    number.className='numeric'
    number.textContent='Page '+(i+1)
    card.append(number,img,bar)
    function control(icon,label,fn,disabled=false){
      const button=document.createElement('button')
      button.title=label
      button.setAttribute('aria-label',label)
      button.innerHTML=icons[icon]
      button.disabled=disabled
      button.onclick=fn
      bar.append(button)
    }
    control('arrow-left','Move earlier',()=>move(i-1),i===0)
    control('refresh','Rotate',()=>{p.angle=(p.angle+90)%360;draw()})
    control('arrow-right','Move later',()=>move(i+1),i===pages.length-1)
    control('delete-dustbin-01','Delete',()=>{pages.splice(i,1);draw();toast('Page removed')},pages.length===1)
    control('plus-square','Duplicate',()=>{pages.splice(i+1,0,{...p});draw();toast('Page duplicated')})
    control('copy','Copy PNG',async()=>{
      try{
        await navigator.clipboard.write([new ClipboardItem({'image/png':copyPage(p)})])
        toast('Page copied as PNG')
      }catch{toast('Allow clipboard access and try again.',true)}
    })
    bar.lastChild.append('Copy')
    $('grid').append(card)
  })
}
for(const [i,button] of Array.from($('options').querySelectorAll('button')).entries()){
  button.onclick=()=>{
    subset=i===1
    $('choice').textContent=button.textContent
    $('options').open=false
    clear()
  }
}
$('panel').oninput=clear
function pdfOutput(){
  const out=new engine.PDFDocument(doc.saveToBuffer('encrypt=none'))
  try{
    let options='garbage=4,compress,encrypt=none'
    if(mode==='lock'){
      const key=$('key').value
      if(!key||key!==$('confirm').value)throw Error('Enter matching passwords.')
      if(/[,\x00-\x1f]/.test(key)||new TextEncoder().encode(key).length>100)throw Error('Use up to 100 bytes without commas or control characters.')
      options='encrypt=aes-256,user-password='+key+',owner-password='+key
    }
    if(mode==='edit'){
      const used=new Set()
      const order=pages.map(({index})=>{
        if(used.has(index)){
          const next=out.countPages()
          out.graftPage(-1,doc,index)
          return next
        }
        used.add(index)
        return index
      })
      out.rearrangePages(order)
      pages.forEach((p,i)=>{
        const obj=out.loadPage(i).getObject()
        obj.put('Rotate',(obj.getInheritable('Rotate').asNumber()+p.angle)%360)
      })
    }
    if(mode==='compress'&&subset)out.subsetFonts()
    const bytes=out.saveToBuffer(options).asUint8Array().slice()
    if(mode==='lock'){
      const check=new engine.PDFDocument(bytes)
      if(!check.needsPassword()||!check.authenticatePassword($('key').value))throw Error('Try a different password.')
      check.destroy()
    }
    if(mode==='compress'&&bytes.length>=file.size)throw Error('This setting produced no savings. Keep the original or try the other setting.')
    return new Blob([bytes],{type:'application/pdf'})
  }finally{out.destroy()}
}
$('run').onclick=()=>task(async()=>{
  if(!$('current').hidden){
    if(!doc.authenticatePassword($('pass').value))throw Error('Check your PDF password.')
    $('current').hidden=true
    $('pass').value=''
  }
  if(mode==='edit'&&!pages.length)return preview()
  let blob,ext='pdf'
  if(['slides','word'].includes(mode)){
    const {office}=await import('./office.js')
    blob=await office(doc,file,mode,progress)
    ext=mode==='word'?'docx':'pptx'
  }else if(mode==='png'){
    if(doc.countPages()===1){
      ext='png'
      blob=raster(0)
    }else{
      ext='zip'
      const {JSZip}=await import('./office.js')
      const archive=new JSZip()
      for(let i=0;i<doc.countPages();i++){
        await progress('Rendering '+(i+1)+' of '+doc.countPages())
        archive.file('page-'+(i+1)+'.png',raster(i))
      }
      blob=await archive.generateAsync({type:'blob'})
    }
  }else blob=pdfOutput()
  url=URL.createObjectURL(blob)
  $('save').href=url
  $('save').download=file.name.replace(/\.[^.]+$/,'')+'-'+mode+'.'+ext
  $('save').textContent='Download '+ext.toUpperCase()+' · '+Math.ceil(blob.size/1024)+' KB'
  $('run').hidden=true
  $('save').hidden=false
  toast('Your file is ready')
})
