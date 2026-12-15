<!-- 성격 선택: 이름 | 올라가는 능력치 | 내려가는 능력치 (| 사용률) 를 칸으로 나눠 목록에서 줄이 맞게 -->
<template>
  <UiLazyField
    v-if="!live"
    kind="select"
    :dirty="!!current"
    class="nature-picker"
    @activate="activate"
  >
    <template v-if="current" #selection>
      <span class="nat">
        <span class="nat-name">{{ current.title }}</span>
        <span v-if="current.plus" class="nat-up">{{ current.plus }}↑</span>
        <span v-if="current.minus" class="nat-down">{{ current.minus }}↓</span>
      </span>
    </template>
  </UiLazyField>
  <v-select
    v-else
    ref="real"
    v-model="model"
    v-model:menu="menu"
    :items="items"
    item-title="title"
    item-value="value"
    density="compact"
    variant="solo-filled"
    flat
    hide-details
    :menu-props="menuProps"
    class="nature-picker"
  >
    <template #selection="{ item }">
      <span class="nat">
        <span class="nat-name">{{ (item as NatureItem).title }}</span>
        <span v-if="(item as NatureItem).plus" class="nat-up"
          >{{ (item as NatureItem).plus }}↑</span
        >
        <span v-if="(item as NatureItem).minus" class="nat-down"
          >{{ (item as NatureItem).minus }}↓</span
        >
      </span>
    </template>
    <template #item="{ props: p, item }">
      <v-list-item v-bind="p" :title="undefined">
        <div class="opt" :class="{ 'with-share': usage }">
          <span class="opt-name">{{ (item as NatureItem).title }}</span>
          <span class="opt-up">{{
            (item as NatureItem).plus ? (item as NatureItem).plus + '↑' : ''
          }}</span>
          <span class="opt-down">{{
            (item as NatureItem).minus ? (item as NatureItem).minus + '↓' : ''
          }}</span>
          <span v-if="usage" class="opt-share num">{{
            (item as NatureItem).share != null ? (item as NatureItem).share + '%' : ''
          }}</span>
        </div>
      </v-list-item>
    </template>
  </v-select>
</template>

<script setup lang="ts">
import type { BoostKey } from '~/utils/types'

interface NatureItem {
  value: string
  title: string
  plus: string // 'A' 등 짧은 능력치 이름 (무보정이면 '')
  minus: string
  share: number | null // 사용률 (%, usage 를 줄 때만)
}

const model = defineModel<string>({ default: 'serious' })
// usage: 통계의 성격 상위 [성격 id, 비율 0~1]. 주면 비율을 붙이고 통계에 있는 성격을 많이 쓴 순으로 맨 위에
const props = defineProps<{ usage?: [string, number][] | null }>()
const { t } = useI18n()
const gd = useGameData()

const ORDER: BoostKey[] = ['atk', 'def', 'spa', 'spd', 'spe']
// 무보정 1개 + 올라가는 능력치(A→S) 순, 같은 그룹은 내려가는 능력치 순
const items = computed<NatureItem[]>(() => {
  const boosted = Object.values(gd.data.value?.natures || {})
    .filter((n) => n.plus && n.minus)
    .sort(
      (a, b) =>
        ORDER.indexOf(a.plus!) * 10 +
        ORDER.indexOf(a.minus!) -
        (ORDER.indexOf(b.plus!) * 10 + ORDER.indexOf(b.minus!)),
    )
    .map((n) => ({
      value: n.id,
      title: gd.name('natures', n.id),
      plus: t('stat.short.' + n.plus),
      minus: t('stat.short.' + n.minus),
      share: null as number | null,
    }))
  const list = [
    { value: 'serious', title: t('common.neutralNature'), plus: '', minus: '', share: null },
    ...boosted,
  ]
  if (!props.usage?.length) return list
  // 무보정 성격(노력·온순 등)은 '무보정' 한 줄로 합침
  const all = gd.data.value?.natures || {}
  const use: Record<string, number> = {}
  for (const [id, v] of props.usage) {
    const key = all[id]?.plus ? id : 'serious'
    use[key] = (use[key] ?? 0) + v
  }
  return list
    .map((n) => ({
      ...n,
      share: use[n.value] == null ? null : Number((use[n.value]! * 100).toFixed(1)),
    }))
    .sort((a, b) => (b.share ?? -1) - (a.share ?? -1))
})
const current = computed(() => items.value.find((n) => n.value === model.value) ?? null)

// 처음엔 가벼운 자리표시, 누르거나 포커스하면 진짜 입력칸 (화면 전환 속도, composables/useLazyField.ts)
const { live, menu, real, activate, menuProps } = useLazyField(420)
</script>

<style scoped>
.nat {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.nat-name {
  font-weight: 600;
}
.nat-up,
.opt-up {
  color: var(--nature-up);
  font-weight: 700;
  font-size: 12px;
}
.nat-down,
.opt-down {
  color: var(--nature-down);
  font-weight: 700;
  font-size: 12px;
}
/* 목록: 이름 | ↑ | ↓ 고정 폭 칸 */
.opt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 30px 30px;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.opt.with-share {
  grid-template-columns: minmax(0, 1fr) 30px 30px 44px;
}
.opt-share {
  font-size: 11px;
  color: var(--text-3);
  text-align: right;
}
.opt-up,
.opt-down {
  text-align: left;
}
</style>
