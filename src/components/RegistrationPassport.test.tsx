import { officeTicket, passportPending } from '../lib/annual-ticket'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { RegistrationPassport } from './RegistrationPassport'

const { read, patch } = vi.hoisted(() => ({read:vi.fn(),patch:vi.fn()}))
vi.mock('../lib/member-details', () => ({MemberSectionClient:class { reconcile=async()=>({}); read=read; patch=patch; binding='session' }}))
const props = { onSaving:vi.fn(), owner:'me', subject:'self', session:'session', send:vi.fn(), trial:false, onReady:vi.fn() }
const values = {passportFamilyName:'TEST',passportGivenName:'EXAMPLE',passportNumber:'T000000',passportExpiry:'2030-03-04'}
beforeEach(() => { vi.clearAllMocks(); read.mockResolvedValue({values,etag:'"v"'}) })

it('only matches the office option for the annual form', () => {
 const id = '3d487a41-0ad0-4264-84cc-634274037b16'
 const key = '0:0b362ae9-b152-4a93-ba38-569d04ce0dd6'
 const office = 'b1d58d80-b1d7-4066-83e5-1f7d2d4d5500'
 expect(officeTicket(id,{[key]:[office]})).toBe(true)
 expect(officeTicket(id,{[key]:['6559dfe3-5a43-4388-8f73-c40530c110af']})).toBe(false)
 const pending = {'0:e86794ff-e38f-48db-8991-bfc3909b4ff7':['fce53fa8-e222-4c59-801f-fca601f4aaa4']}
 expect(passportPending(id,{[key]:[office],...pending})).toBe(true)
 expect(passportPending(id,{[key]:[office]})).toBe(false)
 expect(passportPending(id,pending)).toBe(false)
 expect(officeTicket('other',{[key]:[office]})).toBe(false)
})

it('reads only after consent and updates only explicitly changed fields',async()=>{
 render(<RegistrationPassport {...props}/>)
 expect(read).not.toHaveBeenCalled()
 fireEvent.click(screen.getAllByRole('button')[0])
 const number = await screen.findByLabelText('Passport number')
 expect(number).toHaveValue('T000000')
 expect(read).toHaveBeenCalledWith(Object.keys(values),expect.any(AbortSignal),null)
 fireEvent.change(number,{target:{value:'T000001'}})
 expect(patch).not.toHaveBeenCalled()
 fireEvent.click(screen.getAllByRole('button')[0])
 await waitFor(()=>expect(patch).toHaveBeenCalledWith({passportNumber:'T000001'},'"v"',expect.any(AbortSignal),null))
 await waitFor(()=>expect(props.onReady).toHaveBeenCalledWith(true))
})

it('keeps trial entry in memory and never reads or writes the profile',async()=>{
 render(<RegistrationPassport {...props} trial/>)
 const button=screen.getAllByRole('button')[0]
 expect(button).toBeDisabled()
 for(const [index,value] of Object.values(values).entries()) fireEvent.change(document.querySelectorAll('input')[index],{target:{value}})
 fireEvent.click(button)
 expect(props.onReady).toHaveBeenCalledWith(true)
 expect(read).not.toHaveBeenCalled()
 expect(patch).not.toHaveBeenCalled()
})

it('blocks back while saving and supports receipt reconciliation', async () => {
 let reject!: () => void
 patch.mockImplementationOnce(function(this:{hasPendingWrite:boolean}) {
   this.hasPendingWrite=true
   return new Promise((_resolve,fail)=>{reject=()=>fail(new Error())})
 })
 render(<RegistrationPassport {...props}/>)
 fireEvent.click(screen.getAllByRole('button')[0])
 fireEvent.change(await screen.findByLabelText('Passport number'),{target:{value:'T000001'}})
 fireEvent.click(screen.getAllByRole('button')[0])
 expect(screen.getAllByRole('button')[1]).toBeDisabled()
 expect(props.onSaving).toHaveBeenLastCalledWith(true)
 reject()
 fireEvent.click(await screen.findByRole('button',{name:'Check the last save'}))
 await waitFor(()=>expect(props.onReady).toHaveBeenCalledWith(true))
 expect(patch).toHaveBeenCalledOnce()
 expect(props.onSaving).toHaveBeenLastCalledWith(false)
})
