import React from 'react'
import {createRoot} from 'react-dom/client'
import {DistortionWave} from 'distortion-waves'
import Swiper from 'swiper'
import {Mousewheel} from 'swiper/modules'

export function navigation(){
  const mobile=matchMedia('(max-width:820px)')
  let slider
  function update(){
    if(slider)slider.destroy(true,true)
    slider=null
    if(!mobile.matches)return
    slider=new Swiper('nav',{modules:[Mousewheel],mousewheel:{releaseOnEdges:true},slidesPerView:'auto',spaceBetween:8,watchOverflow:true})
    slider.slideTo([...slider.slides].findIndex(b=>b.ariaPressed==='true'),0)
  }
  update()
  mobile.addEventListener('change',update)
  document.querySelector('nav').addEventListener('focusin',e=>{
    if(slider)slider.slideTo(slider.slides.indexOf(e.target))
  })
}
const root=createRoot(document.querySelector('#wave'))
let target=0,value=0,frame
function count(){
  value+=Math.sign(target-value)*Math.ceil(Math.abs(target-value)*.18)
  const number=document.querySelector('#percentage')
  if(number){
    number.textContent=value+'%'
    number.setAttribute('aria-valuenow',value)
  }
  if(value!==target||!number)frame=requestAnimationFrame(count)
}
export function percent(n){
  target=Math.round(n)
  cancelAnimationFrame(frame)
  count()
}
export function start(){
  value=0
  function Scene(){
    const [show,setShow]=React.useState(false)
    const source=React.useRef(null)
    React.useEffect(()=>{
      const timer=setTimeout(()=>setShow(true),60)
      return ()=>clearTimeout(timer)
    },[])
    return <DistortionWave source={source} revealed={show} style={{width:'100%',height:'100%'}}
      overlay={<div ref={source} id="percentage" role="progressbar" aria-label="Processing" aria-valuemin="0" aria-valuemax="100">0%</div>}
      revealedContent={<div className="surface after"/>}><div className="surface"/></DistortionWave>
  }
  root.render(<Scene/>)
  percent(0)
}
export function stop(){
  cancelAnimationFrame(frame)
  root.render(null)
}
