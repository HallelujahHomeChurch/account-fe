// Locate two dense, parallel rows of strokes. Work on a small grayscale
// projection, then sample the original image only at the winning angle.
export function locateBand(gray: Uint8Array, width: number, height: number) {
  const edges: number[] = []
  for (let y = 1; y < height - 1; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x
      if (Math.abs(gray[i - 1] - gray[i + 1]) > 38) edges.push(i)
    }
  }
  if (!edges.length || edges.length > gray.length / 3) return
  const pad = Math.ceil(width * 0.14)
  let best = 0
  let band: {angle:number; center:number} | undefined
  for (let half = -24; half <= 24; half++) {
    const angle = half * Math.PI / 360
    const slope = Math.tan(angle)
    const counts = new Uint16Array(height + pad * 2)
    const shifts = Int16Array.from({length:width},(_,x)=>pad - Math.round((x-width/2)*slope))
    for (const i of edges) counts[Math.floor(i/width) + shifts[i%width]]++
    const rows = new Float32Array(counts.length)
    for (let y=2; y<counts.length-2; y++) {
      rows[y]=(counts[y-2]+counts[y-1]+counts[y]+counts[y+1]+counts[y+2])/5
    }
    for (let y=pad; y<height+pad; y++) {
      if (rows[y] < width * 0.065) continue
      for (let gap=Math.round(width*0.024); gap<=width*0.072 && y+gap<height+pad; gap++) {
        const low = Math.min(rows[y],rows[y+gap])
        const valley = rows[y+Math.round(gap/2)]
        const score = (low - valley*0.8) * (1 + (y-pad)/height*0.25)
        if (score > best && low > width*0.065) {
          best = score
          band = {angle,center:y+gap/2-pad}
        }
      }
    }
  }
  return band
}

export function drawBand(image: ImageBitmap, ctx: CanvasRenderingContext2D) {
  const {canvas} = ctx
  canvas.width = Math.min(640, image.width)
  const scale = canvas.width / image.width
  canvas.height = Math.min(1000, Math.round(image.height * scale))
  if (!canvas.height || canvas.width < 240) return false
  ctx.drawImage(image,0,canvas.height-image.height*scale,canvas.width,image.height*scale)
  const {data} = ctx.getImageData(0,0,canvas.width,canvas.height)
  const gray = new Uint8Array(data.length/4)
  for (let i=0; i<gray.length; i++) gray[i]=(data[i*4]+2*data[i*4+1]+data[i*4+2])/4
  const band = locateBand(gray,canvas.width,canvas.height)
  if (!band) return false
  const center = image.height - (canvas.height-band.center)/scale
  canvas.width = Math.min(1800,image.width*2)
  canvas.height = Math.round(canvas.width*0.16)
  ctx.fillStyle='white'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.save()
  ctx.translate(canvas.width/2,canvas.height/2)
  ctx.scale(canvas.width/image.width,canvas.width/image.width)
  ctx.rotate(-band.angle)
  ctx.filter='grayscale(1) contrast(160%)'
  ctx.drawImage(image,-image.width/2,-center)
  ctx.restore()
  return true
}
