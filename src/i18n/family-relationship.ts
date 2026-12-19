import type { FamilyRelationship } from '@hallelujahhomechurch/account-client'

type Standard = Exclude<FamilyRelationship, `other:${string}`>
type Terms = Record<Standard, string> & {
  field: string; other: string; custom: string; unset: string; save: string
  invited: string; visible: string; invalid: string
}

export const relationshipMessages = {
  'zh-Hant': {
    field:'對方是我的', other:'其他', custom:'自訂稱謂', unset:'未設定', save:'儲存稱謂',
    invited:'對方稱你為', visible:'對方接受邀請前會看到這個稱謂。', invalid:'請輸入 1 至 32 個可顯示的字元。',
    father:'父親', mother:'母親', spouse:'配偶', son:'兒子', daughter:'女兒',
    olderBrother:'哥哥', olderSister:'姊姊', youngerBrother:'弟弟', youngerSister:'妹妹',
    grandfather:'祖父', grandmother:'祖母', maternalGrandfather:'外祖父', maternalGrandmother:'外祖母',
    grandson:'孫子', granddaughter:'孫女', daughtersSon:'外孫', daughtersDaughter:'外孫女',
  },
  'zh-Hans': {
    field:'对方是我的', other:'其他', custom:'自定义称谓', unset:'未设置', save:'保存称谓',
    invited:'对方称你为', visible:'对方接受邀请前会看到这个称谓。', invalid:'请输入 1 至 32 个可显示的字符。',
    father:'父亲', mother:'母亲', spouse:'配偶', son:'儿子', daughter:'女儿',
    olderBrother:'哥哥', olderSister:'姐姐', youngerBrother:'弟弟', youngerSister:'妹妹',
    grandfather:'祖父', grandmother:'祖母', maternalGrandfather:'外祖父', maternalGrandmother:'外祖母',
    grandson:'孙子', granddaughter:'孙女', daughtersSon:'外孙', daughtersDaughter:'外孙女',
  },
  en: {
    field:'They are my', other:'Other', custom:'Custom relationship', unset:'Not set', save:'Save relationship',
    invited:'They listed you as their', visible:'They will see this relationship before accepting.', invalid:'Enter 1 to 32 printable characters.',
    father:'Father', mother:'Mother', spouse:'Spouse', son:'Son', daughter:'Daughter',
    olderBrother:'Older brother', olderSister:'Older sister', youngerBrother:'Younger brother', youngerSister:'Younger sister',
    grandfather:'Paternal grandfather', grandmother:'Paternal grandmother', maternalGrandfather:'Maternal grandfather', maternalGrandmother:'Maternal grandmother',
    grandson:'Son’s son', granddaughter:'Son’s daughter', daughtersSon:'Daughter’s son', daughtersDaughter:'Daughter’s daughter',
  },
  ja: {
    field:'私から見た続柄', other:'その他', custom:'続柄を入力', unset:'未設定', save:'続柄を保存',
    invited:'相手から見たあなたの続柄', visible:'承認前に相手にこの続柄が表示されます。', invalid:'表示可能な文字を1〜32文字で入力してください。',
    father:'父', mother:'母', spouse:'配偶者', son:'息子', daughter:'娘',
    olderBrother:'兄', olderSister:'姉', youngerBrother:'弟', youngerSister:'妹',
    grandfather:'父方の祖父', grandmother:'父方の祖母', maternalGrandfather:'母方の祖父', maternalGrandmother:'母方の祖母',
    grandson:'息子の息子', granddaughter:'息子の娘', daughtersSon:'娘の息子', daughtersDaughter:'娘の娘',
  },
  ko: {
    field:'나와의 관계', other:'기타', custom:'관계 직접 입력', unset:'미설정', save:'관계 저장',
    invited:'상대방이 설정한 나의 관계', visible:'상대방은 초대를 수락하기 전에 이 관계를 볼 수 있습니다.', invalid:'표시 가능한 문자를 1~32자 입력하세요.',
    father:'아버지', mother:'어머니', spouse:'배우자', son:'아들', daughter:'딸',
    olderBrother:'형 / 오빠', olderSister:'누나 / 언니', youngerBrother:'남동생', youngerSister:'여동생',
    grandfather:'친할아버지', grandmother:'친할머니', maternalGrandfather:'외할아버지', maternalGrandmother:'외할머니',
    grandson:'손자', granddaughter:'손녀', daughtersSon:'외손자', daughtersDaughter:'외손녀',
  },
} satisfies Record<string, Terms>

export function relationshipLabel(locale: keyof typeof relationshipMessages, term?: FamilyRelationship) {
  if (!term) return ''
  return term.startsWith('other:') ? term.slice(6) : relationshipMessages[locale][term as Standard]
}

// Show plausible choices first. Only a spouse has one unambiguous reciprocal term.
export function reciprocalTerms(term?: FamilyRelationship): Standard[] {
  switch (term) {
    case 'spouse': return ['spouse']
    case 'father': case 'mother': return ['son','daughter']
    case 'son': case 'daughter': return ['father','mother']
    case 'olderBrother': case 'olderSister': return ['youngerBrother','youngerSister']
    case 'youngerBrother': case 'youngerSister': return ['olderBrother','olderSister']
    case 'grandfather': case 'grandmother': return ['grandson','granddaughter']
    case 'maternalGrandfather': case 'maternalGrandmother': return ['daughtersSon','daughtersDaughter']
    case 'grandson': case 'granddaughter': return ['grandfather','grandmother']
    case 'daughtersSon': case 'daughtersDaughter': return ['maternalGrandfather','maternalGrandmother']
    default: return []
  }
}
