import assert from 'node:assert/strict'
import test from 'node:test'
import { speakKorean, stopKorean } from '../src/lib/koreanSpeech.ts'
import { witalkIndex } from '../src/lib/witalk.ts'

test('그림 라벨은 공백과 유니코드 조합만 정규화하고 다른 뜻의 문장에는 쓰지 않는다', () => {
  assert.equal(witalkIndex('물'), 0)
  assert.equal(witalkIndex('물 주세요'.normalize('NFD')), 0)
  assert.notEqual(witalkIndex('네'), witalkIndex('아니요'))
  assert.equal(witalkIndex('물은 싫어요'), undefined)
  assert.equal(witalkIndex('눈물'), undefined)
})

test('연속 재생·정지·이전 음성 종료 이벤트와 로컬 한국어 음성 우선 선택', t => {
  const spoken = [], callbacks = [], scheduled = []
  const local = { lang: 'ko-KR', name: '한국어', localService: true }
  globalThis.window = {
    setTimeout: fn => scheduled.push(fn),
    speechSynthesis: {
      cancel() {}, resume() {},
      getVoices: () => [{ lang: 'ko-KR', name: 'Online Natural', localService: false }, local],
      speak: u => spoken.push(u),
    },
  }
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  t.after(() => { stopKorean(); delete globalThis.window; delete globalThis.SpeechSynthesisUtterance })
  const say = text => speakKorean(text, 'ADULT_FEMALE', 1, 0.4, ok => callbacks.push([text, ok]))
  say('취소')
  stopKorean()
  scheduled.shift()()
  assert.equal(spoken.length, 0)
  say('첫 문장')
  scheduled.shift()()
  say('다음 문장')
  spoken[0].onerror()
  scheduled.shift()()
  assert.equal(spoken[1].voice, local)
  assert.equal(spoken[1].volume, 0.4)
  assert.equal(spoken[1].lang, 'ko-KR')
  spoken[1].onend()
  spoken[1].onerror()
  assert.deepEqual(callbacks, [['다음 문장', true]])
})
