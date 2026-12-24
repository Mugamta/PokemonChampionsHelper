// composables/useLiveRecog.ts
// 실시간 인식 (싱글): 공유한 화면(아이폰 미러링 창·캡처보드 등)을 계속 읽어 필드 포켓몬·메가진화·HP 를 배틀 상태에 맞춘다.
// 연출 중의 값을 쓰지 않도록 두 프레임 연속 같은 값일 때만 반영 (utils/screenRecog.ts liveRead·isSettled·hpChanged).
// 기술·랭크·상태이상·날씨는 읽지 않는다 → 턴 입력을 대신하지 않고, 화면에 보이는 값만 맞춘다.

import type { useBattle } from '~/composables/useBattle'
import { restAwake } from '~/composables/useMiniWindow'
import { useRecogApply } from '~/composables/useRecogApply'
import { useScreenRecog, type PlateCache } from '~/composables/useScreenRecog'
import type { BattleSide } from '~/utils/battleState'
import { hpChanged, isSettled, liveRead, type LiveRead } from '~/utils/screenRecog'

/** 프레임 간격 (ms, 인식 시간 포함) */
const INTERVAL = 700
const MIN_REST = 150

export type LiveSideStatus = 'waiting' | 'unsure' | 'ok'

export function useLiveRecog(b: ReturnType<typeof useBattle>) {
  const sr = useScreenRecog()
  const { inputs, idxOf, diffOf, applyDiffs } = useRecogApply(b)
  const running = ref(false)
  /** 마지막으로 확정한 값 (화면 표시용) */
  const seen = reactive<Record<BattleSide, LiveRead | null>>({ opp: null, mine: null })
  const status = reactive<Record<BattleSide, LiveSideStatus>>({ opp: 'waiting', mine: 'waiting' })
  let prev: Record<BattleSide, LiveRead | null> = { opp: null, mine: null }
  // 이 배틀에서 그 진영을 한 번이라도 화면과 맞췄는지: 첫 번째는 선두 맞추기, 그 뒤 바뀌면 교체
  let synced: Record<BattleSide, boolean> = { opp: false, mine: false }
  let session = 0

  const ready = () => !!b.state.value && !b.staleReason.value

  const settle = (side: BattleSide, cur: LiveRead | null) => {
    const ok = isSettled(prev[side], cur)
    prev[side] = cur
    if (!ok) return
    seen[side] = cur
    const idx = idxOf(side, cur.id)
    const d = diffOf(side, cur.id, cur.hp)
    if (!d || idx == null) return
    const full = side === 'opp' ? 100 : b.maxHp('mine', idx)
    if (d.hp != null && !hpChanged(cur, d.curHp, full)) d.hp = null
    const switched = d.switchFrom !== undefined
    if (switched || d.mega || d.hp != null) {
      // HP 만 바뀐 것은 되돌리기 기록을 남기지 않는다 (자주 바뀌어 턴 기록을 밀어냄, 되돌려도 다시 화면 값이 됨)
      if (switched && synced[side] && d.switchFrom !== null) b.checkpoint(true)
      else if (switched || d.mega) b.checkpoint()
      applyDiffs({ opp: null, mine: null, [side]: d })
    }
    synced[side] = true
  }

  const loop = async (id: number) => {
    const cache: PlateCache = {}
    while (running.value && id === session) {
      const t0 = performance.now()
      if (!sr.capturing.value) break // 브라우저의 "공유 중지"
      const frame = ready() ? await sr.liveFrame() : null
      if (frame) {
        const r = await sr.recognizeBattle(frame, inputs(), cache)
        frame.close()
        if (!running.value || id !== session || !ready()) continue
        for (const side of ['opp', 'mine'] as const) {
          const p = typeof r === 'string' ? null : r[side]
          const cur = p ? liveRead(p) : null
          status[side] = cur ? 'ok' : p ? 'unsure' : 'waiting'
          settle(side, cur)
        }
      }
      await restAwake(Math.max(MIN_REST, INTERVAL - (performance.now() - t0)))
    }
    if (id === session) stop()
  }

  const start = async () => {
    if (running.value || !(await sr.startCapture())) return
    prev = { opp: null, mine: null }
    // 이미 진행 중인 배틀이면(2턴부터) 처음부터 교체로 다룬다
    const going = (b.state.value?.turn ?? 1) > 1
    synced = { opp: going, mine: going }
    for (const side of ['opp', 'mine'] as const) {
      seen[side] = null
      status[side] = 'waiting'
    }
    running.value = true
    void loop(++session)
  }
  /** 인식만 멈춤 (화면 공유는 남겨 두어 다시 켤 때 묻지 않음) */
  const stop = () => {
    running.value = false
    session++
    sr.releaseLive()
  }
  const stopSharing = () => {
    stop()
    sr.stopCapture()
  }
  onScopeDispose(stop)
  // 배틀을 초기화하면 다시 선두 맞추기부터
  watch(
    () => b.state.value,
    (s) => {
      if (s && s.turn === 1 && !s.history.length && s.sides.opp.active[0] == null)
        synced = { opp: false, mine: false }
    },
  )

  return { canCapture: sr.canCapture, running, seen, status, start, stop, stopSharing }
}
