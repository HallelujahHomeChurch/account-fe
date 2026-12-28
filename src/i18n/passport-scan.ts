export const scanCopy = {
  'zh-Hant': ['選擇照片後會自動上傳並取代舊照。請拍正本人護照資料頁，保留下方兩行。','正在辨識護照…','未能辨識，請手動填寫。','辨識完成，僅自動填入空白欄位。請核對姓名、證號與日期，再分區儲存。','辨識完成，正在等候表單載入。'],
  'zh-Hans': ['选择照片后会自动上传并替换旧照片。请拍正本人护照资料页，保留下方两行。','正在识别护照…','未能识别，请手动填写。','识别完成，仅自动填入空白字段。请核对姓名、证号与日期，再分区保存。','识别完成，正在等待表单加载。'],
  en: ['Choosing a photo uploads it immediately and replaces your previous photo. Keep your passport data page straight with both bottom lines visible.','Reading passport…','Unable to read. Please enter details manually.','Scan complete. Only empty fields were filled. Check the name, number and dates before saving each section.','Scan complete. Waiting for the form.'],
  ja: ['写真を選ぶと自動でアップロードし、以前の写真を置き換えます。ご本人のパスポートの顔写真ページを下の2行まで入れて正面から撮影してください。','読み取り中…','読み取れませんでした。手入力してください。','読み取りが完了し、空欄のみ自動入力しました。氏名、番号、日付を確認し、各欄を保存してください。','読み取り完了。フォームの準備を待っています。'],
  ko: ['사진을 선택하면 자동으로 업로드되어 기존 사진을 대체합니다. 본인 여권의 인적 사항 페이지 아래 두 줄이 보이도록 정면에서 촬영하세요.','여권 인식 중…','인식하지 못했습니다. 직접 입력하세요.','인식이 완료되어 빈칸만 자동 입력했습니다. 이름, 번호와 날짜를 확인하고 각 항목을 저장하세요.','인식 완료. 양식이 준비될 때까지 기다리는 중입니다.'],
}

export const scanReviewCopy = {
  'zh-Hant': ['請依護照印刷內容核對辨識建議，特別是拼字和連字號。', '採用辨識建議', '略過辨識建議'],
  'zh-Hans': ['请按护照印刷内容核对识别建议，特别是拼写和连字符。', '采用识别建议', '跳过识别建议'],
  en: ['Check the suggestions against the printed passport, especially the spelling and hyphens.', 'Use suggested values', 'Skip suggestions'],
  ja: ['読み取り結果を旅券の表記と照合し、綴りとハイフンを確認してください。', '読み取り結果を使用', '読み取り結果を使わない'],
  ko: ['철자와 하이픈을 포함해 인식 결과를 여권에 인쇄된 내용과 대조하세요.', '인식 결과 사용', '인식 결과 건너뛰기'],
}

export const lightingCopy = {
  'zh-Hant': {glare: '可能有反光，可換角度重拍或手動填寫。', shadow: '可能有陰影，可移到亮處重拍或手動填寫。'},
  'zh-Hans': {glare: '可能有反光，可换角度重拍或手动填写。', shadow: '可能有阴影，可移到亮处重拍或手动填写。'},
  en: {glare: 'Possible glare. Try another angle or enter details manually.', shadow: 'Possible shadow. Try even lighting or enter details manually.'},
  ja: {glare: '反射の可能性があります。角度を変えて撮り直すか、手入力してください。', shadow: '影の可能性があります。明るい場所で撮り直すか、手入力してください。'},
  ko: {glare: '빛이 반사된 것 같아요. 각도를 바꿔 다시 찍거나 직접 입력하세요.', shadow: '그림자가 진 것 같아요. 밝은 곳에서 다시 찍거나 직접 입력하세요.'},
}
