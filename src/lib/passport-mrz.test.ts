import { expect, it } from 'vitest'
import { readTD3 } from './passport-mrz'

const sample = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10'
const now = new Date('2011-02-02Z')
it('reads the ICAO TD3 example without retaining optional identifiers',()=>{
  expect(readTD3(sample,now)).toEqual({family:'ERIKSSON',given:'ANNA MARIA',number:'L898902C3',birth:'1974-08-12',gender:'female',expiry:'2012-04-15'})
  expect(readTD3(sample.replaceAll('UTO','TWN'),now)).toMatchObject({issuer:'TW',nationality:'TW'})
})
it('rejects invalid checks, truncated names and non-passport input',()=>{
  for(const pos of [0,9,13,19,23,27,28,42,43]){
    const i=45+pos
    expect(readTD3(sample.slice(0,i)+(sample[i]==='2'?'3':'2')+sample.slice(i+1),now)).toBeUndefined()
  }
  expect(readTD3(sample.replace('<\n','A\n'),now)).toBeUndefined()
  expect(readTD3(sample.slice(1),now)).toBeUndefined()
  expect(readTD3('')).toBeUndefined()
})

it('defers a mononym or ambiguous TD3 name to manual entry without truncating it', () => {
  for (const line of ['P<UTOSOLO', 'P<UTOSOLO<NAME', 'P<UTODE<<LA<<CRUZ']) {
    const text = line.padEnd(44, '<') + sample.slice(44)
    expect(readTD3(text, now)).toBeUndefined()
  }
})
