import JSZip from 'jszip'
import Slides from 'pptxgenjs'
import {Document,Paragraph,TextRun,ImageRun,Packer} from 'docx'
export {JSZip}
const nodes=(el,key)=>Array.from(el.getElementsByTagNameNS('*',key))
async function readDeck(file){
  const archive=await JSZip.loadAsync(file)
  const xml=async path=>new DOMParser().parseFromString(await archive.file(path).async('string'),'application/xml')
  const rels=async path=>Object.fromEntries(nodes(await xml(path),'Relationship').map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]))
  const links=await rels('ppt/_rels/presentation.xml.rels')
  const pages=[]
  for(const item of nodes(await xml('ppt/presentation.xml'),'sldId')){
    const path=new URL(links[item.getAttribute('r:id')],'https://local/ppt/').pathname.slice(1)
    const slide=await xml(path)
    const parts=await rels(path.replace(/([^/]+)$/, '_rels/$1.rels'))
    const blocks=[]
    for(const element of nodes(slide,'*')){
      if(element.localName==='p'){
        const text=nodes(element,'t').map(run=>run.textContent).join('')
        if(text.trim()) blocks.push({text})
      }
      if(element.localName==='blip'){
        const ref=parts[element.getAttribute('r:embed')]
        if(!ref) continue
        const asset=archive.file(new URL(ref,'https://local/'+path).pathname.slice(1))
        if(!asset) continue
        const bitmap=await createImageBitmap(await asset.async('blob'))
        const canvas=document.createElement('canvas')
        canvas.width=bitmap.width
        canvas.height=bitmap.height
        canvas.getContext('2d').drawImage(bitmap,0,0)
        bitmap.close()
        const blob=await new Promise(resolve=>canvas.toBlob(resolve))
        blocks.push({data:new Uint8Array(await blob.arrayBuffer()),w:canvas.width,h:canvas.height})
      }
    }
    pages.push({blocks})
  }
  return pages
}
function extract(page){
  const [x,y,right,bottom]=page.getBounds()
  const blocks=[]
  let line
  const structured=page.toStructuredText('preserve-images')
  structured.walk({
    beginLine(box){
      line={text:'',x:box[0]-x,y:box[1]-y,w:box[2]-box[0],h:box[3]-box[1]}
    },
    onChar(c,origin,font,size){
      line.text+=c
      line.size ||= size
      line.bold ||= font.isBold()
    },
    endLine(){
      if(line.text.trim()) blocks.push(line)
    },
    onImageBlock(box,transform,image){
      const pix=image.toPixmap()
      blocks.push({data:pix.asPNG().slice(),x:box[0]-x,y:box[1]-y,w:box[2]-box[0],h:box[3]-box[1]})
      pix.destroy()
    }
  })
  structured.destroy()
  return {blocks,w:right-x,h:bottom-y}
}
function picture(block){
  const scale=Math.min(570/block.w,730/block.h,1.33)
  return new ImageRun({type:'png',data:block.data,transformation:{width:block.w*scale,height:block.h*scale}})
}
export async function office(doc,file,mode,progress){
  const pages=doc?[]:await readDeck(file)
  if(doc){
    for(let i=0;i<doc.countPages();i++){
      await progress('Reading page '+(i+1)+' of '+doc.countPages())
      const page=doc.loadPage(i)
      pages.push(extract(page))
      page.destroy()
    }
  }
  if(!pages.length) throw Error('This document is empty.')
  pages.forEach(({blocks},i)=>{
    if(!blocks.some(b=>b.text && /[\p{L}\p{N}]/u.test(b.text))){
      throw Error('No editable text on '+(doc?'page ':'slide ')+(i+1)+'. Run OCR or remove it before converting.')
    }
  })
  await progress('Building editable layers…')
  if(mode==='word'){
    const children=[]
    pages.forEach(({blocks},i)=>blocks.forEach((b,j)=>{
      children.push(new Paragraph({pageBreakBefore:i>0&&j===0,children:[b.data?picture(b):new TextRun({text:b.text,bold:b.bold,size:Math.round(Math.min(32,b.size||12)*2)})]}))
    }))
    return Packer.toBlob(new Document({sections:[{children}]}))
  }
  const deck=new Slides()
  const width=10, height=Math.max(1,Math.min(40,10*pages[0].h/pages[0].w))
  deck.defineLayout({name:'Paper',width,height})
  deck.layout='Paper'
  for(const page of pages){
    const slide=deck.addSlide()
    const scale=Math.min(width/page.w,height/page.h)
    for(const b of page.blocks.filter(b=>b.data)){
      const data=await new Promise(resolve=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result)
        reader.readAsDataURL(new Blob([b.data],{type:'image/png'}))
      })
      slide.addImage({data,x:b.x*scale,y:b.y*scale,w:b.w*scale,h:b.h*scale})
    }
    for(const b of page.blocks.filter(b=>b.text)){
      slide.addText(b.text,{x:b.x*scale,y:b.y*scale,w:Math.max(.1,b.w*scale+.08),h:b.h*scale,
        fontSize:b.size*scale*72,bold:b.bold,margin:0,wrap:false,fit:'shrink',color:'151515'})
    }
  }
  return deck.write({outputType:'blob'})
}
