// composables/useAutoSet.ts
// 상대 포켓몬 자동 배치 (선출 화면). 현재 레귤레이션의 사용률 통계(public/data/usage/)가 있으면 그것을 우선,
// 없으면 utils/autoSet.ts 의 규칙. 여기서는 게임 데이터로 입력을 만들고 슬롯에 넣는다.
// kind: 싱글 / 더블 통계 (선출 화면은 배틀 모드, 생략하면 사용자가 고른 종류 — useUsageKind)
// 파티 화면 "통계로 파티 채우기"도 여기 (suggest, 고르는 규칙은 utils/teamSuggest.ts)
// "추천 파티 만들기"는 고르는 규칙이 utils/teamRecommend.ts, 슬롯 만들기는 여기 (slotsFor)

import { toValue, type MaybeRefOrGetter } from 'vue'
import { useUsageKind } from '~/composables/useUsageKind'
import { useUsageLabel, useUsageSource } from '~/composables/useUsageSource'
import {
  autoSet,
  compareUsage,
  exclusiveMoves,
  usageSet,
  type UsageKind,
  type UsageSource,
} from '~/utils/autoSet'
import { slotSpecies, suggestTeam } from '~/utils/teamSuggest'
import { emptySlot, type Move, type TeamSlot } from '~/utils/types'

export function useAutoSet(kind?: MaybeRefOrGetter<UsageKind | undefined>) {
  const pref = useUsageKind()
  const usageKind = computed(() => toValue(kind) ?? pref.value)
  const gd = useGameData()
  const calc = useTeamCalc()
  const reg = useRegulation()
  const usageSource = useUsageSource()
  const label = useUsageLabel()
  // 전용기 (종 → 그 종만 배우는 기술). 데이터가 바뀔 때만 다시 계산
  const exclusive = computed(() =>
    gd.data.value ? exclusiveMoves(gd.data.value.pokemon) : new Map<string, Set<string>>(),
  )

  // 현재 레귤레이션의 사용률 통계 표 (아직 받는 중이면 undefined → 받으면 다시 계산)
  const table = computed(() => gd.usageTable(usageKind.value, reg.active.value?.id))
  // 표를 다 받을 때까지 기다림 (통계가 없으면 바로). 자동 배치 전에 — 받기 전에 배치하면 규칙 배치가 들어감
  const ready = () => gd.loadUsage(usageKind.value, reg.active.value?.id).then(() => undefined)
  // 통계 출처·시점 (포챔스 랭크배틀 / Smogon 월별 통계). month = 화면용 자료 시점 (Smogon 'YYYY-MM', 포챔스 'M9 시즌 12/07').
  // 통계가 없으면 null
  const source = computed(() => {
    const t = reg.active.value ? gd.usageMeta(usageKind.value)[reg.active.value.id] : undefined
    const src: UsageSource = usageSource.value
    return t
      ? {
          kind: usageKind.value,
          source: src,
          format: t.format,
          month: label.basis(t),
          battles: t.battles,
          url:
            src === 'champions'
              ? 'https://championsbattledata.com/'
              : `https://www.smogon.com/stats/${t.month}/`,
        }
      : null
  })
  // 통계 정보 (원종·메가 폼 중 많이 쓴 쪽). amount = '사용 N회'(Smogon) / 'N위'(포챔스). 통계가 없으면 null
  const usageInfo = (speciesId: string) => {
    const base = gd.pokemon(speciesId)
    const t = table.value
    if (!base || !t) return null
    const forms = [base.id, ...(base.megas ?? [])].map((id) => t.pokemon[id]).filter((u) => !!u)
    if (!forms.length) return null
    const count = Math.max(0, ...forms.map((u) => u.count ?? 0))
    const rank = Math.min(...forms.map((u) => u.rank ?? Infinity))
    const amount = label.amount(
      count ? { count } : { rank: Number.isFinite(rank) ? rank : undefined },
    )
    return { amount, month: label.basis(t) }
  }

  // 포켓몬 하나의 자동 배치 결과 (데이터가 없으면 null). taken: 같은 파티의 다른 포켓몬 도구
  // usageOnly: 통계가 없으면 null (규칙 배치를 쓰지 않음). form: 통계에서 이 폼의 배치를 씀 (메가 폼 등)
  const build = (
    speciesId: string,
    taken: readonly string[] = [],
    usageOnly = false,
    form?: string,
  ) => {
    const base = gd.pokemon(speciesId)
    const data = gd.data.value
    if (!base || !data) return null
    // 규칙 배치: 메가진화가 있으면 메가스톤 (여러 개면 첫 번째)
    const megaId = base.megas?.find((id) => gd.pokemon(id)?.mega?.item)
    const item = (megaId && gd.pokemon(megaId)?.mega?.item) || ''
    const r = calc.resolve({ ...emptySlot(), species: speciesId, item }, true)
    if (!r) return null
    const moves = gd
      .learnset(speciesId)
      .map((id) => gd.move(id))
      .filter((m): m is Move => !!m)
    const rules = autoSet({
      base,
      form: r.species,
      atkForm: calc.attackForm(r).species,
      item,
      moves,
      natures: data.natures,
      exclusive: exclusive.value.get(base.base || base.id),
    })
    // 사용률 통계가 있으면 우선
    const fromUsage = usageSet(base, table.value, data.pokemon, rules, taken, form)
    if (usageOnly) return fromUsage
    return fromUsage ?? { ...rules, source: 'rules' }
  }

  // 슬롯에 적용 (포켓몬은 그대로, 특성·도구·성격·능력 포인트·기술을 덮어씀)
  const apply = (
    slot: TeamSlot,
    taken: readonly string[] = [],
    usageOnly = false,
    form?: string,
  ) => {
    const s = slot.species ? build(slot.species, taken, usageOnly, form) : null
    if (!s) return
    slot.ability = s.ability
    slot.item = s.item
    slot.nature = s.nature
    slot.sp = { ...s.sp }
    slot.moves = [...s.moves]
  }

  // 빈 슬롯에 넣을 포켓몬 (슬롯 → 통계 배치를 넣은 새 슬롯). 통계가 없으면 빈 Map.
  // 이미 있는 포켓몬은 메가스톤을 지니면 메가 폼, 그 폼이 통계에 없으면 원종·메가 폼 중 많이 쓴 폼 기준
  const suggest = (slots: readonly TeamSlot[]) => {
    const out = new Map<number, TeamSlot>()
    const t = table.value
    const data = gd.data.value
    if (!t || !data) return out
    const members = formsOf(slots)
    const empty = slots.flatMap((s, i) => (s.species ? [] : [i]))
    const forms = suggestTeam({
      table: t,
      pokemon: data.pokemon,
      members,
      allowed: reg.isAllowed,
      count: empty.length,
    })
    // 도구 중복 금지: 이미 있는 도구 + 앞에서 채운 슬롯의 도구는 피함
    slotsFor(forms, slots.map((s) => s.item).filter(Boolean)).forEach((slot, k) =>
      out.set(empty[k]!, slot),
    )
    return out
  }

  // 파티 슬롯 → 통계에서 볼 폼 id (포켓몬이 있는 슬롯만). 메가스톤을 지니면 메가 폼,
  // 그 폼이 통계에 없으면 원종·메가 폼 중 많이 쓴 폼 (통계가 없으면 원종/메가 폼 그대로)
  const formsOf = (slots: readonly TeamSlot[]) => {
    const t = table.value
    return slots
      .filter((s) => s.species)
      .map((s) => {
        const form = gd.megaFor(s.species, s.item) ?? s.species
        if (!t || t.pokemon[form]) return form
        const forms = [s.species, ...(gd.pokemon(s.species)?.megas ?? [])]
        return (
          forms
            .filter((id) => t.pokemon[id])
            .sort((a, b) => compareUsage(t.pokemon[a]!, t.pokemon[b]!))[0] ?? form
        )
      })
  }

  // 폼 id 목록 → 통계 배치를 넣은 새 슬롯 (순서대로, 앞 슬롯·taken 의 도구와 겹치지 않게)
  const slotsFor = (forms: readonly string[], taken: string[] = []) => {
    const data = gd.data.value
    if (!data) return []
    return forms.map((form) => {
      const slot = { ...emptySlot(), species: slotSpecies(data.pokemon, form) }
      apply(slot, taken, false, form)
      if (slot.item) taken.push(slot.item)
      return slot
    })
  }

  return { build, apply, ready, usageInfo, source, table, suggest, slotsFor, formsOf }
}
