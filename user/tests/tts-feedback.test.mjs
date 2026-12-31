// Run with node --experimental-strip-types --test tests/*.mjs (Node 22.15+).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// The application bundler accepts extensionless relative imports; Node ESM needs .ts.
const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === './koreanSpeech' ? specifier + '.ts' : specifier, context)
  },
})
const { tts } = await import('../lib/tts.ts')
hook.deregister()

function browser(t) {
  const queue = [], said = []
  globalThis.window = {
    setTimeout(fn) { queue.push(fn) },
    speechSynthesis: {
      cancel() {}, resume() {}, getVoices: () => [],
      speak(u) { said.push(u) },
    },
  }
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  t.after(() => { tts.reset(); delete globalThis.window; delete globalThis.SpeechSynthesisUtterance })
  return () => { queue.shift()(); return said.at(-1) }
}

test('중단·실패·중복 종료·다시 듣기로 최초 발화 완료 기록이 늘지 않는다', t => {
  const play = browser(t)
  const completed = []
  const say = text => tts.speak(text, undefined, () => completed.push(text))
  say('중단'); const first = play()
  tts.stop(); first.onend()
  say('오류'); const second = play()
  second.onerror(); second.onend()
  assert.equal(tts.snapshot().failed, true)
  assert.equal(tts.lastText(), '오류')
  say('교체'); const stale = play()
  say('완료'); stale.onend()
  const done = play()
  done.onend(); done.onend()
  tts.replay(); play().onend()
  assert.deepEqual(completed, ['완료'])
})

test('초기화는 음성을 유지하고 기기 변경은 음성, 발화 문장과 대기 중인 작업을 지운다', t => {
  const play = browser(t)
  tts.configure({ speechVolume: 0.5 })
  tts.speak('첫 문장'); tts.forget()
  assert.equal(tts.snapshot().canReplay, false)
  assert.equal(play(), undefined)
  tts.speak('두 번째 문장')
  const old = play()
  assert.equal(old.volume, 0.5)
  tts.reset(); old.onend()
  assert.equal(tts.lastText(), '')
  assert.equal(tts.snapshot().canReplay, false)
  tts.speak('새 사용자')
  assert.equal(play().volume, 1)
})

test('기기 교체 전의 발화는 새 기기에 전달하지 않고 관계없는 저장 이벤트는 무시한다', async t => {
  const { currentPairing, storage, watchPairing } = await import('../lib/storage.ts')
  const values = new Map()
  globalThis.window = new EventTarget()
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  t.after(() => { delete globalThis.localStorage; delete globalThis.window })
  storage.setDeviceToken('a')
  storage.setAacUserId(22)
  let count = 0
  const stop = watchPairing(() => { count++ })
  const matches = currentPairing()
  window.dispatchEvent(new Event('storage'))
  assert.equal(count, 0)
  storage.setDeviceToken('b')
  assert.equal(matches(), false)
  assert.equal(count, 1)
  const sameToken = currentPairing()
  storage.setAacUserId(23)
  assert.equal(sameToken(), false)
  assert.equal(count, 2)
  stop()
  storage.clearDevice()
  assert.equal(count, 2)
})
