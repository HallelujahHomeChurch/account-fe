import { expect, it } from 'vitest'
import { locateBand } from './passport-band'

it.each([-8,0,6])('locates two rows above the old bottom crop at %i degrees', degrees => {
  const width = 640
  const height = 620
  const pixels = new Uint8Array(width * height).fill(255)
  const angle = degrees * Math.PI / 180
  for (let i=0; i<44; i++) {
    for (const row of [220,252]) {
      for (const offset of [0,6]) {
        const x = 36 + i*13 + offset
        const y = row + Math.round((x - width/2) * Math.tan(angle))
        for (let dy=-7; dy<=7; dy++) pixels.fill(0,(y+dy)*width+x,(y+dy)*width+x+3)
      }
    }
  }
  const found = locateBand(pixels,width,height)
  expect(found).toBeDefined()
  expect(Math.abs(found!.center-236)).toBeLessThan(10)
  expect(Math.abs(found!.angle-angle)).toBeLessThan(0.022)
})

it('does not invent a band on a blank page', () => {
  expect(locateBand(new Uint8Array(640*480),640,480)).toBeUndefined()
})
